// ROADMAP-#6 viewer data contract: one fixed InstancedMesh of hex prisms,
// per-tick matrices/colours only. The instances are checked against the
// independently built and gated column mesh (src/object/hex-columns.ts), not
// against themselves.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { inspectMesh } from '../src/mesh/manifold.js';
import { evidenceDrift } from '../src/mesh/evidence.js';
import { buildColumnMesh, hexagonArea } from '../src/object/hex-columns.js';
import {
  COLOR_STRIDE, MATRIX_STRIDE, colorOf, createInstanceLayout, prismTemplate, transformPoint,
  writeInstanceColors, writeInstanceMatrices,
} from '../src/object/instances.js';
import {
  INSTANCE_EVIDENCE_PATH, buildInstanceEvidence, instanceFrameHash, instanceVolume, referenceTickInit,
} from '../src/object/instance-evidence.js';
import { TickEngine } from '../src/worker/tick-engine.js';

function xorshift(seed: number): () => number {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    return x / 2 ** 32;
  };
}

function matrices(heights: Float64Array, width: number, height: number, edgeLength = 1): Float32Array {
  const layout = createInstanceLayout({ width, height, depth: 1 }, edgeLength);
  return writeInstanceMatrices(heights, layout, new Float32Array(width * height * MATRIX_STRIDE));
}

test('the shared prism template is a closed, outward-oriented hexagonal prism of volume 3 sqrt(3)/2', () => {
  const t = prismTemplate();
  const report = inspectMesh(t.positions, t.triangles);
  assert.equal(report.closedManifold, true, JSON.stringify(report));
  assert.equal(report.consistentlyOriented, true);
  assert.equal(report.vertices, 12);
  assert.equal(report.triangles, 20);
  assert.equal(report.zeroAreaTriangles + report.degenerateTriangles + report.duplicateTriangles, 0);
  assert.ok(Math.abs(report.signedVolume - hexagonArea(1)) <= 4 * Number.EPSILON * hexagonArea(1), String(report.signedVolume));
  for (const v of t.positions) assert.ok(!Object.is(v, -0), 'no negative zero in the template');
  // +Y up: the base at y = 0, the top at y = 1, circumradius 1 in x-z.
  for (let i = 0; i < 12; i += 1) {
    assert.equal(t.positions[i * 3 + 1], i < 6 ? 1 : 0);
    const r = Math.hypot(t.positions[i * 3]!, t.positions[i * 3 + 2]!);
    assert.ok(Math.abs(r - 1) < 4 * Number.EPSILON, String(r));
  }
});

test('matrices are column-major: scale (a, h, a), translation in the last column, +Y up', () => {
  const heights = Float64Array.from([0, 2.5, 3, 1]);
  const m = matrices(heights, 2, 2, 1.5);
  const cell = 3; // q = 1, r = 1
  const o = cell * MATRIX_STRIDE;
  assert.deepEqual([...m.subarray(o, o + 16)].map((v, j) => (j === 12 || j === 14 ? 'T' : v)), [
    1.5, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1.5, 0, 'T', 0, 'T', 1,
  ]);
  // Translation = axial centre (sqrt3 * (q + r/2), 1.5 r) * a, rotated (x, y) -> (x, -y) in x-z.
  assert.equal(m[o + 12], Math.fround(1.5 * Math.sqrt(3) * 1.5));
  assert.equal(m[o + 14], Math.fround(-(1.5 * 1.5)));
  // Zero height: the linear part collapses completely (nothing rasterised), translation kept.
  assert.deepEqual([...m.subarray(0, 12)], new Array(12).fill(0));
  assert.equal(m[15], 1);
});

test('every instance corner lies on the independently built column mesh, and volumes agree', () => {
  const template = prismTemplate();
  const templateVolume = inspectMesh(template.positions, template.triangles).signedVolume;
  for (let trial = 0; trial < 60; trial += 1) {
    const random = xorshift(0x51ed + trial);
    const width = 1 + Math.floor(random() * 7);
    const height = 1 + Math.floor(random() * 7);
    const edgeLength = trial % 3 === 0 ? 1 : 0.25 + 2 * random();
    const heights = new Float64Array(width * height);
    for (let i = 0; i < heights.length; i += 1) {
      const pick = random();
      heights[i] = pick < 0.25 ? 0 : trial % 2 === 0 ? Math.floor(1 + random() * 6) : 0.1 + 5 * random();
    }
    if (heights.every((h) => h === 0)) heights[0] = 1;
    const shape = { width, height, depth: 1 } as const;
    const columns = buildColumnMesh(heights, shape, { edgeLength });
    const m = matrices(heights, width, height, edgeLength);
    // Column-mesh vertices in the instance frame (+Y up), on a float32-sized grid.
    const scale = edgeLength * (width + height) * 2 + 8;
    const tolerance = scale * 2 ** -21;
    const key = (x: number, y: number, z: number): string =>
      [x, y, z].map((v) => Math.round(v / tolerance)).join(',');
    const known = new Set<string>();
    for (let v = 0; v < columns.positions.length / 3; v += 1) {
      const [x, y, z] = [columns.positions[v * 3]!, columns.positions[v * 3 + 1]!, columns.positions[v * 3 + 2]!];
      // Register the neighbouring buckets too: rounding may straddle a bucket edge.
      for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) for (const dz of [-1, 0, 1]) {
        known.add(key(x + dx * tolerance, z + dy * tolerance, -y + dz * tolerance));
      }
    }
    for (let cell = 0; cell < heights.length; cell += 1) {
      if (heights[cell] === 0) continue;
      for (let c = 0; c < 12; c += 1) {
        const p = transformPoint(m, cell, template.positions[c * 3]!, template.positions[c * 3 + 1]!, template.positions[c * 3 + 2]!);
        assert.ok(known.has(key(p[0], p[1], p[2])), `trial ${trial} cell ${cell} corner ${c}: ${p}`);
      }
    }
    const columnVolume = inspectMesh(columns.positions, columns.triangles).signedVolume;
    const volume = instanceVolume(m, templateVolume);
    assert.ok(Math.abs(volume - columnVolume) <= 1e-6 * columnVolume, `trial ${trial}: ${volume} vs ${columnVolume}`);
  }
});

test('matrix writer fails closed on bad heights, buffers and shapes', () => {
  const layout = createInstanceLayout({ width: 2, height: 1, depth: 1 }, 1);
  const out = new Float32Array(2 * MATRIX_STRIDE);
  for (const bad of [[-1, 0], [Number.NaN, 0], [Infinity, 0], [1e39, 0]]) {
    assert.throws(() => writeInstanceMatrices(Float64Array.from(bad), layout, out), RangeError, String(bad));
  }
  assert.throws(() => writeInstanceMatrices(new Float64Array(3), layout, out), RangeError);
  assert.throws(() => writeInstanceMatrices(new Float64Array(2), layout, new Float32Array(31)), RangeError);
  assert.throws(() => createInstanceLayout({ width: 2, height: 2, depth: 2 }, 1), RangeError);
  assert.throws(() => createInstanceLayout({ width: 2, height: 2, depth: 1 }, 0), RangeError);
  assert.throws(() => createInstanceLayout({ width: 2, height: 2, depth: 1 }, 1e-50), RangeError);
  assert.throws(() => createInstanceLayout({ width: 1 << 10, height: 1 << 9, depth: 1 }, 1), RangeError);
});

test('colours: fixed domain, clamped, linear-sRGB viridis stops at the ends, green monotone', () => {
  const domain = { min: 0, max: 4 };
  assert.deepEqual(colorOf(0, domain), [0.057805, 0.000304, 0.088656]);
  assert.deepEqual(colorOf(4, domain), [0.982251, 0.799103, 0.0185]);
  assert.deepEqual(colorOf(-3, domain), colorOf(0, domain));
  assert.deepEqual(colorOf(99, domain), colorOf(4, domain));
  let previous = -1;
  for (let v = 0; v <= 4; v += 1 / 64) {
    const [r, g, b] = colorOf(v, domain);
    for (const channel of [r, g, b]) assert.ok(channel >= 0 && channel <= 1);
    assert.ok(g >= previous, `green must not decrease at ${v}`);
    previous = g;
  }
  const out = new Float32Array(2 * COLOR_STRIDE);
  assert.throws(() => writeInstanceColors(Float64Array.from([0, 1]), { min: 1, max: 1 }, out), RangeError);
  assert.throws(() => writeInstanceColors(Float64Array.from([0, 1]), { min: 0, max: Infinity }, out), RangeError);
  assert.throws(() => writeInstanceColors(Float64Array.from([0, Number.NaN]), domain, out), RangeError);
  assert.throws(() => writeInstanceColors(Float64Array.from([0]), domain, out), RangeError);
});

test('R1 anchor: the tick-0 frame of the reference number field is pinned', () => {
  const frame = new TickEngine(referenceTickInit()).frame();
  assert.equal(instanceFrameHash(frame, 144), 'ed39eeaf0c01f146b67e6660d0b668d6c74408b93d029f227bf81752457d24a4');
  // Positive control for the hash: one changed colour bit changes it.
  frame.colors[7] = Math.fround(frame.colors[7]! + 2 ** -20);
  assert.notEqual(instanceFrameHash(frame, 144), 'ed39eeaf0c01f146b67e6660d0b668d6c74408b93d029f227bf81752457d24a4');
});

test('committed instance evidence is reproduced bit for bit', () => {
  const committed = JSON.parse(readFileSync(resolve(INSTANCE_EVIDENCE_PATH), 'utf8'));
  const fresh = buildInstanceEvidence();
  assert.deepEqual(evidenceDrift(committed, fresh, 0), []);
  assert.deepEqual(JSON.parse(JSON.stringify(fresh)), committed);
  const checkpoints = committed.checkpoints as { mass: { relativeDrift: number } }[];
  for (const c of checkpoints) assert.ok(c.mass.relativeDrift <= 1e-15, JSON.stringify(c.mass));
});

test('P1: a layout whose prism extent overflows float32 is refused (no silent Infinity in matrices)', () => {
  assert.throws(() => createInstanceLayout({ width: 4, height: 4, depth: 1 }, 1e38), /float32/);
  // Largest edge length that still fits for a 4x4 grid is accepted and yields finite matrices.
  const layout = createInstanceLayout({ width: 4, height: 4, depth: 1 }, 1e37);
  const m = writeInstanceMatrices(new Float64Array(16).fill(1), layout, new Float32Array(16 * MATRIX_STRIDE));
  assert.ok(m.every(Number.isFinite));
});

test('Issue #39 F3: a height > 0 that rounds to 0 in float32 collapses like an exact 0', () => {
  const layout = createInstanceLayout({ width: 2, height: 1, depth: 1 }, 1);
  const out = new Float32Array(2 * MATRIX_STRIDE);
  writeInstanceMatrices(Float64Array.from([1e-46, 0]), layout, out);
  assert.equal(Math.fround(1e-46), 0, 'premise: 1e-46 is below the smallest float32 subnormal');
  for (let i = 0; i < 2; i += 1) {
    const o = i * MATRIX_STRIDE;
    assert.deepEqual([out[o], out[o + 5], out[o + 10]], [0, 0, 0], `instance ${i}: zero linear part`);
    assert.equal(out[o + 15], 1);
  }
  // The smallest positive float32 height still renders: scale a, height 2^-149.
  writeInstanceMatrices(Float64Array.from([2 ** -149, 0]), layout, out);
  assert.deepEqual([out[0], out[5], out[10]], [1, 2 ** -149, 1]);
});
