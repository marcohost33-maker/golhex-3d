// L1 "Feld -> Objekt": height field -> closed hex-column mesh. Every property is
// re-derived by the independent gate (src/mesh/manifold.ts) and by a footprint
// count written here from scratch, not by the builder.
import assert from 'node:assert/strict';
import test from 'node:test';
import { checkedBake } from '../src/mesh/checked-bake.js';
import { inspectMesh } from '../src/mesh/manifold.js';
import { meshHash } from '../src/mesh/surface-nets.js';
import { numberFieldValuations } from '../src/fields/number-field.js';
import { MAX_COLUMN_CELLS, buildColumnMesh, hexagonArea } from '../src/object/hex-columns.js';
import { OBJECT_EVIDENCE_PATH, OBJECT_GLB_PATH, buildNumberFieldObjectEvidence } from '../src/object/evidence.js';
import { evidenceDrift } from '../src/mesh/evidence.js';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';

const unit = { edgeLength: 1 } as const;

function layer(width: number, height: number, values: readonly number[]): [Float64Array, { width: number; height: number; depth: 1 }] {
  assert.equal(values.length, width * height);
  return [Float64Array.from(values), { width, height, depth: 1 }];
}

/** Footprint of the occupied cells: components (6-adjacency) and Euler characteristic V - E + F. */
function footprint(heights: Float64Array, width: number, height: number): { components: number; euler: number } {
  const occupied = (q: number, r: number): boolean => q >= 0 && q < width && r >= 0 && r < height && heights[r * width + q]! > 0;
  const steps = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]] as const;
  const parent = Array.from({ length: width * height }, (_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  const corners = new Set<string>();
  const edges = new Set<string>();
  let faces = 0;
  for (let r = 0; r < height; r += 1) {
    for (let q = 0; q < width; q += 1) {
      if (!occupied(q, r)) continue;
      faces += 1;
      // Corners as the centroid of three mutually adjacent cells, in thirds.
      for (let k = 0; k < 6; k += 1) {
        const [aq, ar] = steps[k]!;
        const [bq, br] = steps[(k + 1) % 6]!;
        corners.add(`${3 * q + aq + bq},${3 * r + ar + br}`);
        const [nq, nr] = [q + aq, r + ar];
        if (occupied(nq, nr)) parent[find(r * width + q)] = find(nr * width + nq);
        edges.add([`${q},${r}`, `${nq},${nr}`].sort().join('|'));
      }
    }
  }
  const roots = new Set<number>();
  for (let r = 0; r < height; r += 1) for (let q = 0; q < width; q += 1) if (occupied(q, r)) roots.add(find(r * width + q));
  return { components: roots.size, euler: corners.size - edges.size + faces };
}

function assertClosedSolid(heights: Float64Array, shape: { width: number; height: number; depth: 1 }, label: string): void {
  const mesh = buildColumnMesh(heights, shape, unit);
  const report = inspectMesh(mesh.positions, mesh.triangles);
  assert.equal(report.closedManifold, true, `${label}: ${JSON.stringify(report)}`);
  assert.equal(report.consistentlyOriented, true, label);
  assert.equal(report.boundaryEdges + report.nonManifoldEdges + report.nonManifoldVertices, 0, label);
  assert.equal(report.zeroAreaTriangles + report.degenerateTriangles + report.duplicateTriangles, 0, label);
  assert.equal(report.unreferencedVertices, 0, label);
  const volume = hexagonArea(1) * heights.reduce((sum, h) => sum + h, 0);
  assert.ok(Math.abs(report.signedVolume - volume) <= 1e-9 * Math.max(1, volume), `${label}: volume ${report.signedVolume} vs ${volume}`);
  // The solid retracts onto its footprint: one surface per component, genus = holes.
  const { components, euler } = footprint(heights, shape.width, shape.height);
  assert.equal(report.components, components, `${label}: components`);
  assert.equal(report.genus, components - euler, `${label}: genus`);
  assert.equal(mesh.columns, heights.filter((h) => h > 0).length, label);
}

test('one cell is a hexagonal prism: 12 vertices, 20 triangles, exact volume', () => {
  const [heights, shape] = layer(1, 1, [2.5]);
  const mesh = buildColumnMesh(heights, shape, unit);
  const report = inspectMesh(mesh.positions, mesh.triangles);
  assert.equal(report.vertices, 12);
  assert.equal(report.triangles, 20);
  assert.deepEqual(report.componentEuler, [2]);
  assert.ok(Math.abs(report.signedVolume - 2.5 * 1.5 * Math.sqrt(3)) < 1e-12);
  // Every vertex lies at distance edgeLength from the centre: corners, not centres.
  for (let i = 0; i < report.vertices; i += 1) {
    assert.ok(Math.abs(Math.hypot(mesh.positions[3 * i]!, mesh.positions[3 * i + 1]!) - 1) < 1e-12);
  }
  assertClosedSolid(heights, shape, 'single');
});

test('staircase at one corner (heights 3, 2, 1) needs the T-junction vertices', () => {
  // Cells (0,0), (1,0), (0,1) are mutually adjacent and share one corner.
  const [heights, shape] = layer(2, 2, [3, 2, 1, 0]);
  assertClosedSolid(heights, shape, 'staircase');
});

test('equal neighbours merge (no inner wall), ring of six is a torus (genus 1)', () => {
  const [flat, flatShape] = layer(3, 1, [1, 1, 1]);
  const flatMesh = buildColumnMesh(flat, flatShape, unit);
  // 3 tops + 3 bottoms (4 triangles each) + 14 outer wall quads (2 each) = 52.
  assert.equal(flatMesh.triangles.length / 3, 52);
  assertClosedSolid(flat, flatShape, 'flat');
  // The six neighbours of (1,1) in a 3x3 axial patch, centre empty.
  const ring = [0, 1, 1, 1, 0, 1, 1, 1, 0];
  const [ringHeights, ringShape] = layer(3, 3, ring);
  assertClosedSolid(ringHeights, ringShape, 'ring');
  assert.equal(inspectMesh(...meshArgs(ringHeights, ringShape)).genus, 1);
});

function meshArgs(heights: Float64Array, shape: { width: number; height: number; depth: 1 }): [Float64Array, Uint32Array] {
  const mesh = buildColumnMesh(heights, shape, unit);
  return [mesh.positions, mesh.triangles];
}

test('fuzz: random integer and real height fields are closed oriented solids with exact topology', () => {
  let seed = 20261030;
  const next = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  for (let trial = 0; trial < 120; trial += 1) {
    const width = 1 + Math.floor(next() * 7);
    const height = 1 + Math.floor(next() * 7);
    const real = trial % 3 === 0;
    const values = Array.from({ length: width * height }, () => {
      if (next() < 0.3) return 0;
      return real ? 0.25 + next() * 3 : 1 + Math.floor(next() * 4);
    });
    const [heights, shape] = layer(width, height, values);
    if (values.every((v) => v === 0)) {
      assert.equal(buildColumnMesh(heights, shape, unit).triangles.length, 0);
      continue;
    }
    assertClosedSolid(heights, shape, `trial ${trial} ${width}x${height} ${values.join(',')}`);
  }
});

test('number field object: v2(3n+1) heights, pinned mesh hash, float32 bake passes', () => {
  const shape = { width: 8, height: 8, depth: 1 } as const;
  const heights = Float64Array.from(numberFieldValuations(shape));
  const mesh = buildColumnMesh(heights, shape, { edgeLength: 1 });
  assertClosedSolid(heights, shape, 'number field 8x8');
  const hash = meshHash(mesh);
  // R1 anchor: same input -> same bytes. Changing the builder must change this deliberately.
  assert.equal(hash, meshHash(buildColumnMesh(heights.slice(), shape, { edgeLength: 1 })));
  assert.equal(hash, NUMBER_FIELD_8X8_HASH);
  const baked = checkedBake(mesh);
  assert.equal(baked.ok, true, JSON.stringify(baked.ok ? '' : baked));
  if (baked.ok) {
    const view = new DataView(baked.glb.buffer, baked.glb.byteOffset, baked.glb.byteLength);
    assert.equal(view.getUint32(0, true), 0x46546c67); // "glTF"
    assert.equal(view.getUint32(8, true), baked.glb.byteLength);
  }
});

// meshHash of the 8x8 odd number field (n = 1, 3, ..., 127), edgeLength 1.
const NUMBER_FIELD_8X8_HASH = '92852568d298412ed173ff43f1db1228a924bfb0c3877bc85a3c7e863f97c500';

test('invalid inputs fail closed', () => {
  const shape = { width: 2, height: 1, depth: 1 } as const;
  for (const bad of [[1, -1], [1, NaN], [1, Infinity]]) {
    assert.throws(() => buildColumnMesh(Float64Array.from(bad), shape, unit), RangeError, String(bad));
  }
  assert.throws(() => buildColumnMesh(new Float64Array(3), shape, unit), TypeError);
  assert.throws(() => buildColumnMesh([1, 1] as unknown as Float64Array, shape, unit), TypeError);
  assert.throws(() => buildColumnMesh(new Float64Array(4), { width: 2, height: 1, depth: 2 }, unit), /depth 1/);
  for (const edgeLength of [0, -1, NaN, Infinity]) {
    assert.throws(() => buildColumnMesh(new Float64Array(2), shape, { edgeLength }), RangeError);
  }
  assert.throws(() => buildColumnMesh(new Float64Array(1), { width: 1 << 10, height: 1 << 9, depth: 1 }, unit), /limited to/);
  assert.equal(MAX_COLUMN_CELLS, 1 << 18);
  // -0 is an empty cell, exactly like 0.
  const negZero = buildColumnMesh(Float64Array.from([-0, 1]), shape, unit);
  assert.equal(negZero.columns, 1);
  assert.deepEqual(negZero, buildColumnMesh(Float64Array.from([0, 1]), shape, unit));
});

test('committed L1 object evidence (JSON + GLB bytes) reproduces from the code', () => {
  const fresh = buildNumberFieldObjectEvidence();
  const committed = JSON.parse(readFileSync(resolve(process.cwd(), OBJECT_EVIDENCE_PATH), 'utf8')) as {
    glb: { sha256: string };
  };
  assert.deepEqual(evidenceDrift(committed, JSON.parse(JSON.stringify(fresh.json))), []);
  const glb = readFileSync(resolve(process.cwd(), OBJECT_GLB_PATH));
  assert.equal(createHash('sha256').update(glb).digest('hex'), committed.glb.sha256);
  assert.equal(Buffer.compare(glb, Buffer.from(fresh.glb)), 0);
  // The drift check bites on a tampered manifest.
  const tampered = JSON.parse(JSON.stringify(committed)) as { mesh: { genus: number } };
  tampered.mesh.genus += 1;
  assert.deepEqual(evidenceDrift(tampered, JSON.parse(JSON.stringify(fresh.json))), ['$.mesh.genus']);
});
