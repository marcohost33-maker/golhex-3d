// Exact geometric self-intersection gate (todo P2): positive and negative
// controls for every case of the analysis in src/mesh/self-intersection.ts,
// then the gate applied to the column mesh and to the export preflight.
import assert from 'node:assert/strict';
import test from 'node:test';
import { checkedBake } from '../src/mesh/checked-bake.js';
import { findSelfIntersections, MAX_SELF_INTERSECTION_TRIANGLES } from '../src/mesh/self-intersection.js';
import { buildColumnMesh } from '../src/object/hex-columns.js';
import { numberFieldValuations } from '../src/fields/number-field.js';

const mesh = (points: readonly (readonly [number, number, number])[], tris: readonly number[]): [Float64Array, Uint32Array] =>
  [Float64Array.from(points.flat()), Uint32Array.from(tris)];
const pairs = (points: readonly (readonly [number, number, number])[], tris: readonly number[]): number =>
  findSelfIntersections(...mesh(points, tris)).intersectingPairs;

test('disjoint pairs: crossing, piercing, touching and coplanar overlap are found; separation is not', () => {
  // Two triangles crossing like a cross.
  assert.equal(pairs([[0, 0, 0], [2, 0, 0], [0, 2, 0], [0.5, 0.5, -1], [0.5, 0.5, 1], [3, 3, 0.2]], [0, 1, 2, 3, 4, 5]), 1);
  // A triangle whose edge pierces the other's interior.
  assert.equal(pairs([[0, 0, 0], [4, 0, 0], [0, 4, 0], [1, 1, -1], [1, 1, 1], [1, 2, 1]], [0, 1, 2, 3, 4, 5]), 1);
  // Touching at a single point (a vertex of one on the face of the other) counts: closed sets.
  assert.equal(pairs([[0, 0, 0], [4, 0, 0], [0, 4, 0], [1, 1, 0], [1, 1, 1], [2, 1, 1]], [0, 1, 2, 3, 4, 5]), 1);
  // Coplanar: one triangle strictly inside the other (no edge crossing).
  assert.equal(pairs([[0, 0, 0], [10, 0, 0], [0, 10, 0], [1, 1, 0], [2, 1, 0], [1, 2, 0]], [0, 1, 2, 3, 4, 5]), 1);
  // Coplanar but apart, and parallel planes 1e-300 apart: no intersection (exact, no epsilon).
  assert.equal(pairs([[0, 0, 0], [1, 0, 0], [0, 1, 0], [2, 2, 0], [3, 2, 0], [2, 3, 0]], [0, 1, 2, 3, 4, 5]), 0);
  assert.equal(pairs([[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1e-300], [1, 0, 1e-300], [0, 1, 1e-300]], [0, 1, 2, 3, 4, 5]), 0);
  // Same planes, the second shifted by exactly 0 along z: overlapping -> found.
  assert.equal(pairs([[0, 0, 0], [1, 0, 0], [0, 1, 0], [0.25, 0.25, 0], [1.25, 0.25, 0], [0.25, 1.25, 0]], [0, 1, 2, 3, 4, 5]), 1);
});

test('shared edge: only a coplanar fold overlaps', () => {
  const quad: [number, number, number][] = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]];
  assert.equal(pairs(quad, [0, 1, 2, 0, 2, 3]), 0); // flat quad, opposite sides
  assert.equal(pairs([...quad, [1, 1, 1]], [0, 1, 2, 0, 4, 2]), 0); // bent along the edge
  assert.equal(pairs([...quad, [2, 0.5, 0]], [0, 1, 2, 0, 4, 2]), 1); // folded back onto itself
});

test('shared vertex: contact beyond the vertex is found, a fan is not', () => {
  // Fan of two triangles around a vertex: legal.
  assert.equal(pairs([[0, 0, 0], [1, 0, 0], [0, 1, 0], [-1, 0, 0]], [0, 1, 2, 0, 2, 3]), 0);
  // Coplanar wedges overlapping beyond the shared vertex.
  assert.equal(pairs([[0, 0, 0], [2, 0, 0], [0, 2, 0], [2, 1, 0], [1, 2, 0]], [0, 1, 2, 0, 3, 4]), 1);
  // Non-coplanar: the second triangle passes through the first away from the vertex.
  assert.equal(pairs([[0, 0, 0], [2, 0, 0], [0, 2, 0], [1, 1, -1], [0.5, 0.5, 1]], [0, 1, 2, 0, 3, 4]), 1);
  // Non-coplanar, meeting only at the shared vertex.
  assert.equal(pairs([[0, 0, 0], [2, 0, 0], [0, 2, 0], [1, 1, 1], [0, 1, 2]], [0, 1, 2, 0, 3, 4]), 0);
});

test('closed solids: tetrahedron and column meshes are intersection-free; coincident vertices are reported', () => {
  const tet: [number, number, number][] = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const tetFaces = [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3];
  const clean = findSelfIntersections(...mesh(tet, tetFaces));
  assert.equal(clean.intersectingPairs, 0);
  assert.equal(clean.coincidentVertices, 0);
  // Two tetrahedra glued at one point through DISTINCT vertex indices: a pinch.
  const pinch = findSelfIntersections(...mesh([...tet, [1, 0, 0], [2, 0, 0], [1, 1, 0], [1, 0, 1]],
    [...tetFaces, ...tetFaces.map((v) => v + 4)]));
  assert.equal(pinch.coincidentVertices, 1);
  assert.ok(pinch.intersectingPairs > 0);

  let seed = 7;
  const next = (): number => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  for (let trial = 0; trial < 40; trial += 1) {
    const width = 1 + Math.floor(next() * 6);
    const height = 1 + Math.floor(next() * 6);
    const heights = Float64Array.from({ length: width * height }, () => (next() < 0.3 ? 0 : 0.5 + Math.floor(next() * 4)));
    const m = buildColumnMesh(heights, { width, height, depth: 1 }, { edgeLength: 1 });
    const report = findSelfIntersections(m.positions, m.triangles);
    assert.equal(report.intersectingPairs, 0, `trial ${trial}: ${JSON.stringify(report.examples)}`);
    assert.equal(report.coincidentVertices, 0);
  }
});

test('mutation control: a column mesh with one moved corner vertex is caught', () => {
  const shape = { width: 4, height: 4, depth: 1 } as const;
  const m = buildColumnMesh(Float64Array.from(numberFieldValuations(shape)), shape, { edgeLength: 1 });
  assert.equal(findSelfIntersections(m.positions, m.triangles).intersectingPairs, 0);
  // Push one top vertex of a tall column down through the column's own bottom.
  let tallest = 2;
  for (let v = 0; v < m.positions.length / 3; v += 1) {
    if (m.positions[3 * v + 2]! > m.positions[3 * tallest + 2]!) tallest = v;
  }
  const moved = m.positions.slice();
  moved[3 * tallest + 2] = -1;
  assert.ok(findSelfIntersections(moved, m.triangles).intersectingPairs > 0);
  const baked = checkedBake({ positions: moved, triangles: m.triangles });
  assert.equal(baked.ok, false);
  if (!baked.ok) assert.ok(['FLOAT32_SELF_INTERSECTION', 'FLOAT32_TOPOLOGY'].includes(baked.reason), baked.reason);
});

test('checkedBake refuses a closed, oriented but self-intersecting export', () => {
  // Two tetrahedra that interpenetrate: each is a valid closed manifold, the
  // union mesh is combinatorially fine (two components) but not embeddable.
  const tet = (dx: number): [number, number, number][] => [[dx, 0, 0], [dx + 1, 0, 0], [dx, 1, 0], [dx, 0, 1]];
  const faces = [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3];
  const [positions, triangles] = mesh([...tet(0), ...tet(0.25)], [...faces, ...faces.map((v) => v + 4)]);
  const baked = checkedBake({ positions, triangles });
  assert.equal(baked.ok, false);
  if (!baked.ok) assert.equal(baked.reason, 'FLOAT32_SELF_INTERSECTION');
  // Control: the same two tetrahedra far apart bake.
  const [apart, apartTris] = mesh([...tet(0), ...tet(5)], [...faces, ...faces.map((v) => v + 4)]);
  assert.equal(checkedBake({ positions: apart, triangles: apartTris }).ok, true);
});

test('invalid input fails closed', () => {
  assert.throws(() => findSelfIntersections(Float64Array.from([0, 0, NaN]), new Uint32Array(0)), RangeError);
  assert.throws(() => findSelfIntersections(new Float64Array(9), Uint32Array.from([0, 1, 3])), RangeError);
  assert.throws(() => findSelfIntersections([0, 0, 0] as unknown as Float64Array, new Uint32Array(0)), TypeError);
  assert.equal(MAX_SELF_INTERSECTION_TRIANGLES, 200_000);
  // A zero-area triangle is counted and skipped, not mis-tested.
  const degenerate = findSelfIntersections(...mesh([[0, 0, 0], [1, 0, 0], [2, 0, 0]], [0, 1, 2]));
  assert.equal(degenerate.degenerateTriangles, 1);
});
