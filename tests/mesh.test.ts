import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { GridShape } from '../src/hex/grid.js';
import { encodeGlb } from '../src/mesh/glb.js';
import { inspectMesh } from '../src/mesh/manifold.js';
import {
  buildSurfaceNetsEvidence, domainCentre, evidenceDrift, fuzzCorpus, goldenQuadricCase, sampleField,
} from '../src/mesh/evidence.js';
import { extractSurfaceNets, meshHash } from '../src/mesh/surface-nets.js';

const unit = { edgeLength: 1, height: 1 } as const;
let cachedEvidence: ReturnType<typeof buildSurfaceNetsEvidence> | undefined;
const evidence = () => (cachedEvidence ??= buildSurfaceNetsEvidence());

function singleCell(): { shape: GridShape; field: Float64Array } {
  const shape = { width: 3, height: 3, depth: 3 };
  const field = new Float64Array(27).fill(1);
  field[13] = -1;
  return { shape, field };
}

function sphere(shape: GridShape, geometry: { edgeLength: number; height: number }, radius: number) {
  const [cx, cy, cz] = domainCentre(shape, geometry);
  return sampleField(shape, geometry, (x, y, z) => Math.hypot(x - cx, y - cy, z - cz) - radius);
}

test('single inside cell yields the closed dual of one hex prism (6 quads + 2 hexagons)', () => {
  const { shape, field } = singleCell();
  const mesh = extractSurfaceNets(field, shape, unit);
  const report = inspectMesh(mesh.positions, mesh.triangles);
  assert.equal(mesh.polygons, 8);
  assert.equal(report.vertices, 12);
  assert.equal(report.triangles, 6 * 2 + 2 * 4);
  assert.deepEqual(report.componentEuler, [2]);
  assert.ok(report.closedManifold && report.consistentlyOriented);
  assert.ok(report.signedVolume > 0, 'outward orientation');
});

test('empty and fully inside fields: no surface vs. closed hull from the virtual padding', () => {
  const shape = { width: 4, height: 3, depth: 2 };
  const empty = extractSurfaceNets(new Float64Array(24).fill(2), shape, unit);
  assert.equal(empty.triangles.length, 0);
  assert.equal(empty.positions.length, 0);

  const full = extractSurfaceNets(new Float64Array(24).fill(-2), shape, unit);
  const report = inspectMesh(full.positions, full.triangles);
  assert.ok(report.closedManifold && report.consistentlyOriented);
  assert.deepEqual(report.componentEuler, [2]);
  assert.ok(report.signedVolume > 0);
});

test('topology fixtures: sphere genus 0, torus genus 1, two spheres = two components', () => {
  const sphereShape = { width: 14, height: 14, depth: 9 };
  const sphereMesh = extractSurfaceNets(sphere(sphereShape, unit, 3.5), sphereShape, unit);
  const sphereReport = inspectMesh(sphereMesh.positions, sphereMesh.triangles);
  assert.deepEqual(sphereReport.componentEuler, [2]);
  assert.ok(sphereReport.consistentlyOriented);

  const torus = evidence().results.topology.find((entry) => entry.name === 'torus');
  const twins = evidence().results.topology.find((entry) => entry.name === 'two-spheres');
  assert.ok(torus && twins);
  assert.deepEqual(torus.componentEuler, [0]);
  assert.equal(torus.genus, 1);
  assert.equal(twins.components, 2);
  assert.deepEqual(twins.componentEuler, [2, 2]);
  for (const entry of [torus, twins]) assert.ok(entry.closedManifold && entry.consistentlyOriented && entry.signedVolumePositive);
});

test('sphere refinement: vertex distance, volume and area converge at observed order ~2', () => {
  const study = evidence().results.sphereRefinement;
  for (const level of study.levels) {
    assert.ok(level.closedManifold && level.consistentlyOriented, `level ${level.refinement}`);
    assert.deepEqual(level.componentEuler, [2]);
  }
  const finest = study.levels.at(-1);
  assert.ok(finest && finest.vertexDistanceMax < 0.25 * finest.geometry.edgeLength, 'max vertex error below a quarter cell');
  for (const order of study.orders) {
    for (const value of [order.vertexDistanceMax, order.vertexDistanceRms, order.volumeRelError, order.areaRelError]) {
      assert.ok(value > 1.8 && value < 2.3, `observed order ${value} outside [1.8, 2.3]`);
    }
  }
});

test('falsification corpus: per-component mode is always closed, manifold and outward oriented', () => {
  let ambiguous = 0;
  let bridged = 0;
  let classicDefects = 0;
  for (const fieldCase of fuzzCorpus(400, 0x5eed_0001)) {
    const mesh = extractSurfaceNets(fieldCase.field, fieldCase.shape, fieldCase.geometry);
    const report = inspectMesh(mesh.positions, mesh.triangles);
    ambiguous += mesh.ambiguousFaces;
    bridged += mesh.bridgedFaces;
    if (report.triangles > 0) {
      assert.ok(report.consistentlyOriented, `defect in ${JSON.stringify(fieldCase.shape)}: ${JSON.stringify(report)}`);
      assert.ok(report.signedVolume > 0);
      assert.ok(report.componentEuler.every((chi) => chi % 2 === 0 && chi <= 2));
    }
    const classic = extractSurfaceNets(fieldCase.field, fieldCase.shape, fieldCase.geometry, { vertexMode: 'per-cell' });
    if (!inspectMesh(classic.positions, classic.triangles).closedManifold) classicDefects += 1;
  }
  // The corpus must actually exercise the hard paths, and the negative control must bite:
  // classic one-vertex-per-cell Surface Nets is non-manifold on the same inputs.
  assert.ok(ambiguous > 100, `only ${ambiguous} ambiguous faces exercised`);
  assert.ok(bridged > 10, `only ${bridged} bridged faces exercised`);
  assert.ok(classicDefects > 50, `negative control too weak: ${classicDefects}`);
});

test('regression: checkerboard face where both patches touch twice is bridged, not doubled', () => {
  // Minimal counterexample found by fuzzing: inside cells (0,0,0) and (1,0,1) meet
  // diagonally through one ambiguous face; both neighbouring patches span both segments.
  const shape = { width: 2, height: 1, depth: 2 };
  const field = Float64Array.from([-0.3125, 0.1875, 0.8125, -0.9375]);
  const mesh = extractSurfaceNets(field, shape, unit);
  const report = inspectMesh(mesh.positions, mesh.triangles);
  assert.equal(mesh.ambiguousFaces, 1);
  assert.equal(mesh.bridgedFaces, 1);
  assert.ok(report.closedManifold && report.consistentlyOriented, JSON.stringify(report));
  assert.deepEqual(report.componentEuler, [2]);

  const classic = extractSurfaceNets(field, shape, unit, { vertexMode: 'per-cell' });
  assert.ok(!inspectMesh(classic.positions, classic.triangles).closedManifold);
});

test('asymptotic decider: the saddle value decides which diagonal is connected', () => {
  const shape = { width: 2, height: 1, depth: 2 };
  // |inside product| > |outside product| -> inside diagonal connected: one tube.
  const joined = extractSurfaceNets(Float64Array.from([-1, 0.25, 0.25, -1]), shape, unit);
  // |inside product| < |outside product| -> separated: two closed components.
  const split = extractSurfaceNets(Float64Array.from([-0.25, 1, 1, -0.25]), shape, unit);
  assert.equal(inspectMesh(joined.positions, joined.triangles).components, 1);
  assert.equal(inspectMesh(split.positions, split.triangles).components, 2);
});

test('metamorphic: a lattice translation translates the mesh and preserves its measures', () => {
  const base = { width: 9, height: 9, depth: 7 };
  const shifted = { width: 10, height: 9, depth: 8 };
  const [cx, cy, cz] = domainCentre(base, unit);
  const sdf = (x: number, y: number, z: number) => Math.hypot(x - cx, y - cy, z - cz) - 2.6;
  const a = extractSurfaceNets(sampleField(base, unit, sdf), base, unit);
  const b = extractSurfaceNets(sampleField(shifted, unit, (x, y, z) => sdf(x - Math.sqrt(3), y, z - 1)), shifted, unit);
  const ra = inspectMesh(a.positions, a.triangles);
  const rb = inspectMesh(b.positions, b.triangles);
  assert.equal(ra.triangles, rb.triangles);
  assert.deepEqual(ra.componentEuler, rb.componentEuler);
  assert.ok(Math.abs(ra.signedVolume - rb.signedVolume) < 1e-9 * ra.signedVolume);
  assert.ok(Math.abs(ra.surfaceArea - rb.surfaceArea) < 1e-9 * ra.surfaceArea);
});

test('determinism: identical input -> identical mesh hash; golden quadric hash is pinned (R3 in node-ts)', () => {
  const golden = goldenQuadricCase();
  const first = extractSurfaceNets(golden.field, golden.shape, golden.geometry);
  const second = extractSurfaceNets(golden.field.slice(), golden.shape, golden.geometry);
  assert.equal(meshHash(first), meshHash(second));
  assert.equal(meshHash(first), 'c1feaec44717380ff6b68c6a054a9469aea192a0d9209fe3966774176e3bc0ed');
});

test('committed evidence reproduces (R2 tolerance for float metrics, exact otherwise)', () => {
  const path = new URL('../../evidence/mesh/surface-nets-v1.json', import.meta.url);
  const committed = JSON.parse(readFileSync(path, 'utf8')) as { schema: string; results: unknown };
  const fresh = JSON.parse(JSON.stringify(evidence())) as { schema: string; results: unknown };
  assert.equal(committed.schema, fresh.schema);
  assert.deepEqual(evidenceDrift(committed.results, fresh.results), []);
  // Gated, not only recorded: no geometric self-contact and no zero-area triangle
  // anywhere in the evidence (both were non-zero before CROSSING_INSET).
  const results = fresh.results as unknown as {
    fuzz: { selfIntersectingMeshes: number; zeroAreaTriangles: number; perComponentDefects: number };
    sphereRefinement: { levels: { selfIntersectingPairs: number; coincidentVertices: number }[] };
    topology: { selfIntersectingPairs: number; coincidentVertices: number }[];
  };
  assert.equal(results.fuzz.selfIntersectingMeshes, 0);
  assert.equal(results.fuzz.zeroAreaTriangles, 0);
  assert.equal(results.fuzz.perComponentDefects, 0);
  for (const entry of [...results.sphereRefinement.levels, ...results.topology]) {
    assert.equal(entry.selfIntersectingPairs, 0);
    assert.equal(entry.coincidentVertices, 0);
  }
  // The drift check itself must bite on a tampered value.
  const tampered = JSON.parse(JSON.stringify(committed.results)) as { fuzz: { perCellDefects: number } };
  tampered.fuzz.perCellDefects += 1;
  assert.deepEqual(evidenceDrift(tampered, fresh.results), ['$.fuzz.perCellDefects']);
});

test('manifold gate bites on every defect class (mutation controls)', () => {
  const { shape, field } = singleCell();
  const mesh = extractSurfaceNets(field, shape, unit);
  const inspect = (triangles: number[], positions = mesh.positions) =>
    inspectMesh(positions, Uint32Array.from(triangles));
  const base = [...mesh.triangles];

  const holed = inspect(base.slice(3));
  assert.ok(holed.boundaryEdges > 0 && !holed.closedManifold);

  const flipped = [...base];
  [flipped[1], flipped[2]] = [flipped[2] ?? 0, flipped[1] ?? 0];
  const flippedReport = inspect(flipped);
  assert.ok(flippedReport.closedManifold && flippedReport.inconsistentEdges > 0 && !flippedReport.consistentlyOriented);

  const duplicated = inspect([...base, ...base.slice(0, 3)]);
  assert.ok(duplicated.duplicateTriangles === 1 && duplicated.nonManifoldEdges > 0 && !duplicated.closedManifold);

  assert.equal(inspect([...base, 0, 1, 9999]).invalidIndices, 1);
  assert.equal(inspect([...base, 0, 0, 1]).degenerateTriangles, 1);

  // Bow-tie: two closed tetrahedra glued at one vertex -> non-manifold vertex only.
  const positions = Float64Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, -1, 0, 0, 0, -1, 0, 0, 0, -1]);
  const tetra = (a: number, b: number, c: number, d: number) => [a, c, b, a, b, d, a, d, c, b, c, d];
  const bowTie = inspect([...tetra(0, 1, 2, 3), ...tetra(0, 4, 5, 6)], positions);
  assert.equal(bowTie.nonManifoldEdges, 0);
  assert.equal(bowTie.nonManifoldVertices, 1);
  assert.ok(!bowTie.closedManifold);
});

test('input validation fails closed', () => {
  const { shape, field } = singleCell();
  const bad = field.slice();
  bad[0] = Number.NaN;
  assert.throws(() => extractSurfaceNets(bad, shape, unit), /finite/);
  assert.throws(() => extractSurfaceNets(field.subarray(1), shape, unit), /length/);
  assert.throws(() => extractSurfaceNets(field, shape, unit, { iso: 0, outsideValue: -1 }), /outsideValue/);
  assert.throws(() => extractSurfaceNets(field, shape, unit, { iso: Number.POSITIVE_INFINITY }), /iso/);
  assert.throws(() => extractSurfaceNets(field, shape, { edgeLength: 0, height: 1 }), /edgeLength/);
  assert.throws(() => extractSurfaceNets(field, shape, unit, { vertexMode: 'nope' as never }), /vertexMode/);
  const huge = field.slice().fill(Number.MAX_VALUE);
  // R7 (007acc2 ENG-06): the default outsideValue iso+1 rounds back to iso here -> strict refusal.
  assert.throws(() => extractSurfaceNets(huge, shape, unit, { iso: -Number.MAX_VALUE }), /strictly > iso/);
  assert.throws(() => extractSurfaceNets(field, shape, unit, { iso: 0, outsideValue: 0 }), /strictly > iso/);
  assert.throws(() => extractSurfaceNets(huge, shape, unit, { iso: -Number.MAX_VALUE, outsideValue: Number.MAX_VALUE }), /overflow/);
  assert.throws(() => inspectMesh(Float64Array.from([0, 0]), new Uint32Array()), /xyz/);
});

test('GLB export is spec-shaped, Y-up, byte-deterministic and round-trips the mesh', () => {
  const golden = goldenQuadricCase();
  const mesh = extractSurfaceNets(golden.field, golden.shape, golden.geometry);
  const glb = encodeGlb(mesh);
  assert.deepEqual(encodeGlb(mesh), glb);
  const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  assert.equal(view.getUint32(0, true), 0x46546c67);
  assert.equal(view.getUint32(4, true), 2);
  assert.equal(view.getUint32(8, true), glb.byteLength);
  const jsonLength = view.getUint32(12, true);
  assert.equal(jsonLength % 4, 0);
  assert.equal(view.getUint32(16, true), 0x4e4f534a);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLength))) as {
    accessors: { count: number; min: number[]; max: number[] }[];
    bufferViews: { byteOffset: number; byteLength: number }[];
  };
  const binHeader = 20 + jsonLength;
  assert.equal(view.getUint32(binHeader, true) % 4, 0);
  assert.equal(view.getUint32(binHeader + 4, true), 0x004e4942);
  const data = binHeader + 8;
  const vertexCount = mesh.positions.length / 3;
  assert.equal(json.accessors[0]?.count, vertexCount);
  assert.equal(json.accessors[1]?.count, mesh.triangles.length);

  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    const x = mesh.positions[vertex * 3] ?? 0;
    const y = mesh.positions[vertex * 3 + 1] ?? 0;
    const z = mesh.positions[vertex * 3 + 2] ?? 0;
    const stored = [0, 1, 2].map((axis) => view.getFloat32(data + (vertex * 3 + axis) * 4, true));
    assert.deepEqual(stored, [Math.fround(x), Math.fround(z), Math.fround(-y)]);
    stored.forEach((value, axis) => {
      min[axis] = Math.min(min[axis] ?? value, value);
      max[axis] = Math.max(max[axis] ?? value, value);
    });
  }
  assert.deepEqual(json.accessors[0]?.min, min);
  assert.deepEqual(json.accessors[0]?.max, max);
  const indexOffset = data + (json.bufferViews[1]?.byteOffset ?? 0);
  for (let index = 0; index < mesh.triangles.length; index += 1) {
    assert.equal(view.getUint32(indexOffset + index * 4, true), mesh.triangles[index]);
  }
  assert.throws(() => encodeGlb({ positions: new Float64Array(), triangles: new Uint32Array() }), /non-empty/);
});
