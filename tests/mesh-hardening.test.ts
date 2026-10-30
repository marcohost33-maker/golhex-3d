// 007acc2 ENG-06 M3 R6/R7 (GPT-6) integrated into PR #26: exact asymptotic decider,
// strict outside padding, extractor resource budget, finite-vertex guard, float32 preflight.
import assert from 'node:assert/strict';
import test from 'node:test';
import { checkedBake } from '../src/mesh/checked-bake.js';
import { findSelfIntersections } from '../src/mesh/self-intersection.js';
import { sampleField, domainCentre } from '../src/mesh/evidence.js';
import { exactProductGreater, stableCrossingFraction } from '../src/mesh/robust-decider.js';
import { extractSurfaceNets } from '../src/mesh/surface-nets.js';

const unit = { edgeLength: 1, height: 1 } as const;

test('R6: the decider is exact on represented doubles -- naive products under/overflow', () => {
  assert.equal(1e-200 * 1e-200 > 0.5e-200 * 0.5e-200, false, 'control: the naive comparison collapses to 0 > 0');
  assert.equal(exactProductGreater(1e-200, 1e-200, 0.5e-200, 0.5e-200), true);
  assert.equal(1e200 * 1e200 > 0.5e200 * 0.5e200, false, 'control: Infinity > Infinity');
  assert.equal(exactProductGreater(1e200, 1e200, 0.5e200, 0.5e200), true);
  assert.equal(exactProductGreater(3, 2, 6, 1), false, 'equal products keep the tie policy');
  assert.equal(exactProductGreater(Number.MIN_VALUE, 1, 0, 5), true, 'subnormal against zero');
  assert.throws(() => exactProductGreater(-1, 1, 1, 1), RangeError);
});

test('R6: topology is invariant under positive field scaling (2x1x2 bridge case)', () => {
  const shape = { width: 2, height: 1, depth: 2 };
  const base = [-1, 0.25, 0.25, -1];
  const at = (k: number) => extractSurfaceNets(Float64Array.from(base, (v) => v * k), shape, unit, { iso: 0 });
  const ref = at(1);
  assert.ok(ref.bridgedFaces > 0, 'positive control: the unscaled field needs a bridge');
  for (const k of [1e-200, 1e200]) {
    const m = at(k);
    assert.equal(m.triangles.length, ref.triangles.length, `scale ${k}`);
    assert.equal(m.bridgedFaces, ref.bridgedFaces, `scale ${k}`);
  }
});

test('R6: stable crossing fraction where ga - gb overflows', () => {
  assert.equal(stableCrossingFraction(-1, 3), -1 / -4);
  assert.equal(stableCrossingFraction(-Number.MAX_VALUE, Number.MAX_VALUE), 0.5);
  assert.throws(() => stableCrossingFraction(1, 2), RangeError);
});

test('R7: extractor budget and finite-vertex guard fail closed', () => {
  const big = { width: 100, height: 100, depth: 30 };
  assert.throws(() => extractSurfaceNets(new Float64Array(100 * 100 * 30).fill(1), big, unit), /resource budget/);
  const shape = { width: 5, height: 5, depth: 4 };
  const field = new Float64Array(5 * 5 * 4).fill(1);
  field[2 + 5 * 2 + 25 * 1] = -1;
  assert.ok(extractSurfaceNets(field, shape, unit).positions.length > 0, 'positive control: finite geometry extracts');
  assert.throws(() => extractSurfaceNets(field, shape, { edgeLength: 1e308, height: 1 }), /non-finite/);
});

test('R7: checkedBake publishes bytes only for a mesh that passes the float32 preflight', () => {
  const shape = { width: 12, height: 12, depth: 8 };
  const [cx, cy, cz] = domainCentre(shape, unit);
  const ball = (r: number) => extractSurfaceNets(sampleField(shape, unit, (x, y, z) => Math.hypot(x - cx, y - cy, z - cz) - r), shape, unit);
  const mesh = ball(2.5);
  const ok = checkedBake(mesh);
  assert.ok(ok.ok && ok.glb.length > 0, 'positive control: a sphere bakes');
  // r = 3 puts lattice samples exactly on the iso level. The extractor used to put the
  // crossings at t = 1, i.e. on the shared lattice corner, so neighbouring dual cells emitted
  // vertices at the same position (a self-touching surface) and this bake was refused with
  // FLOAT32_COLLISION. With CROSSING_INSET every vertex lies in the open cell interior.
  const tieMesh = ball(3);
  const tie = checkedBake(tieMesh);
  assert.ok(tie.ok, `exact iso tie now bakes: ${tie.ok ? '' : tie.reason}`);
  const contact = findSelfIntersections(tieMesh.positions, tieMesh.triangles);
  assert.equal(contact.coincidentVertices, 0);
  assert.equal(contact.intersectingPairs, 0);
  const positions = Float64Array.from(mesh.positions);
  positions[3] = positions[0]! + 1e-12; positions[4] = positions[1]!; positions[5] = positions[2]!;
  const bad = checkedBake({ positions, triangles: mesh.triangles });
  assert.equal(bad.ok, false);
  assert.ok(!bad.ok && bad.reason === 'FLOAT32_COLLISION');
  assert.equal('glb' in bad, false, 'a refusal carries no bytes');
  assert.equal(checkedBake({ positions: new Float64Array(), triangles: new Uint32Array() }).ok, false);
});
