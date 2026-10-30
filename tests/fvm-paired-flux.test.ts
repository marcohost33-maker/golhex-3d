// ENG06 R35/R36 paired-face reference (src/core/fvm-conservative.ts), adapted
// from the R42 bundle tests to the hardened production CFL bound, plus a
// differential test that uses the reference as an independent oracle for
// diffusionStep().
import assert from 'node:assert/strict';
import test from 'node:test';
import { diffusionStepPairedFlux, maxStableTimeStepPairedFlux } from '../src/core/fvm-conservative.js';
import { diffusionStep, fvmCoefficients, maxStableTimeStep } from '../src/core/fvm.js';
import { coordOf, indexOf, neighbors, type GridShape } from '../src/hex/grid.js';

const shape: GridShape = { width: 3, height: 3, depth: 3 };
const geometry = { edgeLength: 1, height: 1, diffusivity: 1 } as const;

function xorshift(seed: number): () => number {
  let state = seed;
  return () => {
    state ^= state << 13; state ^= state >>> 17; state ^= state << 5;
    return ((state >>> 0) + 0.5) / 4294967296;
  };
}

function exactSumExceedsOne(x: number, z: number): boolean {
  const d = new DataView(new ArrayBuffer(8));
  const units = (v: number): bigint => {
    d.setFloat64(0, v, false);
    const b = d.getBigUint64(0, false);
    const e = (b >> 52n) & 0x7ffn;
    const m = b & ((1n << 52n) - 1n);
    return e === 0n ? m : ((1n << 52n) | m) << (e - 1n);
  };
  return 6n * units(x) + 2n * units(z) > (1n << 1074n);
}

test('paired flux R35: one shared flux per internal face gives a conservative impulse update', () => {
  const field = new Float64Array(27);
  field[indexOf({ q: 1, r: 1, z: 1 }, shape)] = 1;
  const after = diffusionStepPairedFlux(field, shape, { ...geometry, dt: 0.25 });
  assert.ok(after.every((x) => x >= 0 && x <= 1));
  assert.ok(Math.abs(after.reduce((a, b) => a + b, 0) - 1) < 1e-14);
  const conventional = diffusionStep(field, shape, { ...geometry, dt: 0.25 });
  for (let i = 0; i < 27; i += 1) assert.ok(Math.abs(after[i]! - conventional[i]!) < 1e-14);
});

test('paired flux R35: local maximum principle and mass for arbitrary no-flux boundaries', () => {
  const rnd = xorshift(10293);
  for (let trial = 0; trial < 250; trial += 1) {
    const g = { edgeLength: 0.5 + 2 * rnd(), height: 0.4 + 2 * rnd(), diffusivity: 0.4 + 2 * rnd() };
    const dt = maxStableTimeStep(g, g.diffusivity) * (0.01 + 0.98 * rnd());
    const input = Float64Array.from({ length: 27 }, () => rnd() * 3);
    const next = diffusionStepPairedFlux(input, shape, { ...g, dt });
    const before = input.reduce((a, b) => a + b, 0);
    const after = next.reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(before - after) <= 1e-14 * before, `trial ${trial}`);
    for (let i = 0; i < next.length; i += 1) {
      const values = [input[i]!, ...neighbors(coordOf(i, shape), shape).map((n) => input[indexOf(n, shape)]!)];
      assert.ok(next[i]! >= Math.min(...values) && next[i]! <= Math.max(...values), `trial ${trial} cell ${i}`);
    }
  }
});

test('paired flux R35: rejects non-finite, signed and CFL-violating inputs', () => {
  assert.throws(() => diffusionStepPairedFlux(Float64Array.of(...Array(26).fill(0), -1), shape, { ...geometry, dt: 0.1 }), RangeError);
  assert.throws(() => diffusionStepPairedFlux(new Float64Array(27), shape, { ...geometry, dt: 1 }), RangeError);
  assert.throws(() => diffusionStepPairedFlux(Float64Array.of(...Array(26).fill(0), Number.NaN), shape, { ...geometry, dt: 0.1 }), RangeError);
  assert.throws(() => diffusionStepPairedFlux(new Float64Array(27), shape, { ...geometry, dt: Number.NaN }), RangeError);
  // lateral link weight underflows to 0: the reference fails closed
  assert.throws(() => diffusionStepPairedFlux(new Float64Array(27), shape, { edgeLength: 1e150, height: 1, diffusivity: 1, dt: 1e-50 }), RangeError);
});

test('paired flux R36: the reference bound is exactly admissible and never above the production bound', () => {
  const rnd = xorshift(154321);
  for (let n = 0; n < 2000; n += 1) {
    const p = { edgeLength: 0.2 + 3 * rnd(), height: 0.2 + 3 * rnd(), diffusivity: 0.01 + 2 * rnd() };
    const limit = maxStableTimeStepPairedFlux(p, p.diffusivity);
    assert.ok(limit > 0 && limit <= maxStableTimeStep(p, p.diffusivity), `sample ${n}`);
    const c = fvmCoefficients(p);
    assert.ok(!exactSumExceedsOne((limit * p.diffusivity) * c.lateral, (limit * p.diffusivity) * c.vertical), `sample ${n}`);
    const result = diffusionStepPairedFlux(Float64Array.from({ length: 27 }, (_, i) => (i === 13 ? 1 : 0)), shape, { ...p, dt: limit });
    assert.ok(result.every((v) => v >= 0));
  }
  // R36 counterexample geometry: rounded weight sum 1, exact 1 + 2^-54 on main@a83ed7f.
  const r36 = { edgeLength: 0.5, height: 1 };
  assert.equal(maxStableTimeStepPairedFlux(r36, 1), 0.13636363636363635);
  assert.equal(maxStableTimeStepPairedFlux({ edgeLength: 1, height: 1 }, 0), Infinity);
  assert.throws(() => maxStableTimeStepPairedFlux({ edgeLength: 1e160, height: 1 }, 1), RangeError);
});

test('paired flux differential: production diffusionStep agrees with the independent face-flux reference', () => {
  const rnd = xorshift(271828);
  const big: GridShape = { width: 5, height: 4, depth: 3 };
  const cells = big.width * big.height * big.depth;
  let compared = 0;
  for (let trial = 0; trial < 300; trial += 1) {
    const g = { edgeLength: 0.1 + 4 * rnd(), height: 0.1 + 4 * rnd(), diffusivity: 0.05 + 5 * rnd() };
    const dt = maxStableTimeStep(g, g.diffusivity) * (trial % 3 === 0 ? 1 : rnd());
    const input = Float64Array.from({ length: cells }, () => (rnd() < 0.2 ? 0 : 10 * rnd()));
    const scale = Math.max(...input);
    const reference = diffusionStepPairedFlux(input, big, { ...g, dt });
    const production = diffusionStep(input, big, { ...g, dt });
    for (let i = 0; i < cells; i += 1) {
      // Bezugsgroesse: field scale; both are first-order explicit updates of the same stencil.
      assert.ok(Math.abs(production[i]! - reference[i]!) <= 1e-13 * scale, `trial ${trial} cell ${i}: ${production[i]} vs ${reference[i]}`);
      compared += 1;
    }
  }
  assert.ok(compared === 300 * cells);
});
