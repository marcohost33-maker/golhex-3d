// Regression and invariant tests for the explicit FVM step, integrating the
// valid parts of the cross-family line ENG06 R28..R36 (007acc2, GPT-6,
// 2026-10-25). Every case here was red on main@a83ed7f unless noted.
//
// Invariants (fvm.ts):
//  I1 no tolerance on the CFL bound: dt > maxStableTimeStep() is rejected at every scale.
//  I2 consistency: diffusionStep(dt = maxStableTimeStep()) never throws its stability error.
//  I3 local discrete maximum principle: every accepted step keeps each cell inside
//     [min, max] of its input closed neighbourhood (=> non-negative stays non-negative).
//  I4 no silent non-finite output and no silent freeze from intermediate under/overflow.
//  I5 ordinary inputs keep their historical bytes.
import assert from 'node:assert/strict';
import test from 'node:test';
import { indexOf, neighbors, coordOf, type GridShape } from '../src/hex/grid.js';
import { applyLaplacian, diffusionStep, fvmCoefficients, maxStableTimeStep } from '../src/core/fvm.js';

const CUBE: GridShape = { width: 3, height: 3, depth: 3 };
const CENTER = 13;

function impulse(shape: GridShape, at: number): Float64Array {
  const field = new Float64Array(shape.width * shape.height * shape.depth);
  field[at] = 1;
  return field;
}

/** Deterministic PRNG (mulberry32); seeds are fixed per test. */
function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** diffusionStep that turns an unexpected throw into an assertion failure (I2). */
function stepOrFail(field: Float64Array, shape: GridShape, parameters: Parameters<typeof diffusionStep>[2], context: string): Float64Array {
  let result: Float64Array | undefined;
  assert.doesNotThrow(() => { result = diffusionStep(field, shape, parameters); }, `diffusionStep threw (${context})`);
  return result!;
}

/** Index of the first cell outside its input closed-neighbourhood hull, or -1. */
function firstHullViolation(before: Float64Array, after: Float64Array, shape: GridShape): number {
  for (let index = 0; index < before.length; index += 1) {
    const coord = coordOf(index, shape);
    let minimum = before[index]!;
    let maximum = before[index]!;
    for (const neighbour of neighbors(coord, shape)) {
      const value = before[indexOf(neighbour, shape)]!;
      minimum = Math.min(minimum, value);
      maximum = Math.max(maximum, value);
    }
    const value = after[index]!;
    if (!(value >= minimum && value <= maximum)) return index;
  }
  return -1;
}

test('I1 R28: dt above the bound is rejected at microscopic scale (no absolute epsilon)', () => {
  const geometry = { edgeLength: 1e-8, height: 1e-8 };
  const maxDt = maxStableTimeStep(geometry, 1);
  assert.throws(() => diffusionStep(impulse(CUBE, CENTER), CUBE, { ...geometry, diffusivity: 1, dt: 2 * maxDt }), /stability bound/);
  // ~3333x the bound: was accepted and produced a centre of -3332.3.
  assert.throws(
    () => diffusionStep(impulse(CUBE, CENTER), CUBE, { edgeLength: 1e-9, height: 1e-9, diffusivity: 1, dt: 1e-15 }),
    /stability bound/,
  );
});

test('I1 metamorphic: power-of-two rescaling of geometry and D rescales the bound exactly and 1.5x is rejected at every scale', () => {
  const base = { edgeLength: 0.7, height: 1.3 };
  const diffusivity = 0.9;
  const reference = maxStableTimeStep(base, diffusivity);
  for (let k = -60; k <= 60; k += 6) {
    const s = 2 ** k;
    const geometry = { edgeLength: base.edgeLength * s, height: base.height * s };
    const scaled = maxStableTimeStep(geometry, diffusivity);
    assert.equal(scaled, reference * 2 ** (2 * k), `geometry scale 2^${k}`);
    assert.equal(maxStableTimeStep(base, diffusivity * s), reference / s, `D scale 2^${k}`);
    assert.throws(
      () => diffusionStep(impulse(CUBE, CENTER), CUBE, { ...geometry, diffusivity, dt: 1.5 * scaled }),
      /stability bound/,
      `1.5x bound accepted at geometry scale 2^${k}`,
    );
  }
});

/** Test-side exact decode: a finite double >= 0 as an integer multiple of 2^-1074. */
function unitsOf(value: number): bigint {
  const bytes = new DataView(new ArrayBuffer(8));
  bytes.setFloat64(0, value);
  const hi = bytes.getUint32(0);
  const lo = bytes.getUint32(4);
  const exponent = (hi >>> 20) & 0x7ff;
  const fraction = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  return exponent === 0 ? fraction : ((1n << 52n) + fraction) * (1n << BigInt(exponent - 1));
}

test('I1 exact: at the reported bound the stored interior weights 6*w_xy + 2*w_z sum to at most 1 exactly', () => {
  const random = rng(77);
  const cases: Array<readonly [number, number, number]> = [[0.5, 1, 1]]; // R36: rounded sum 1, exact 1 + 2^-54 on main
  for (let sample = 0; sample < 400; sample += 1) {
    cases.push([10 ** (8 * random() - 4), 10 ** (8 * random() - 4), 10 ** (8 * random() - 4)]);
  }
  let exceeded = 0;
  for (const [edgeLength, height, diffusivity] of cases) {
    const geometry = { edgeLength, height };
    const dt = maxStableTimeStep(geometry, diffusivity);
    const c = fvmCoefficients(geometry);
    const lateral = (dt * diffusivity) * c.lateral;
    const vertical = (dt * diffusivity) * c.vertical;
    if (6n * unitsOf(lateral) + 2n * unitsOf(vertical) > 1n << 1074n) exceeded += 1;
  }
  assert.equal(exceeded, 0, `${exceeded}/${cases.length} reported bounds exceed the exact monotonicity limit`);
});

test('I1 boundary: maxStableTimeStep is the acceptance boundary, its next representable value is rejected', () => {
  const random = rng(31337);
  const bytes = new DataView(new ArrayBuffer(8));
  for (let sample = 0; sample < 200; sample += 1) {
    const geometry = { edgeLength: 10 ** (8 * random() - 4), height: 10 ** (8 * random() - 4) };
    const diffusivity = 10 ** (8 * random() - 4);
    const maxDt = maxStableTimeStep(geometry, diffusivity);
    bytes.setFloat64(0, maxDt);
    bytes.setBigUint64(0, bytes.getBigUint64(0) + 1n);
    const above = bytes.getFloat64(0);
    assert.doesNotThrow(() => diffusionStep(impulse(CUBE, CENTER), CUBE, { ...geometry, diffusivity, dt: maxDt }));
    assert.throws(() => diffusionStep(impulse(CUBE, CENTER), CUBE, { ...geometry, diffusivity, dt: above }), /stability bound/, `sample ${sample}`);
  }
});

test('I1 inclusive: stored weights summing to exactly 1 are admissible (a = sqrt(2/9) gives c_xy = 1)', () => {
  const geometry = { edgeLength: Math.sqrt(2 / 9), height: 1 };
  assert.equal(fvmCoefficients(geometry).lateral, 1, 'precondition: lateral coefficient is exactly 1');
  // w_xy = w_z = 1/8 exactly, 6/8 + 2/8 = 1: the bound is inclusive, so it must be 1/8 itself.
  assert.equal(maxStableTimeStep(geometry, 1), 0.125);
  const after = stepOrFail(impulse(CUBE, CENTER), CUBE, { ...geometry, diffusivity: 1, dt: 0.125 }, 'inclusive');
  assert.equal(after[CENTER], 0);
  assert.equal(after[indexOf({ q: 2, r: 1, z: 1 }, CUBE)], 0.125);
});

test('I3 R36: at dt = maxStableTimeStep for a=0.5, h=1, D=1 an impulse stays non-negative', () => {
  const geometry = { edgeLength: 0.5, height: 1 };
  const dt = maxStableTimeStep(geometry, 1);
  const before = impulse(CUBE, CENTER);
  const after = stepOrFail(before, CUBE, { ...geometry, diffusivity: 1, dt }, 'R36');
  assert.ok(Math.min(...after) >= 0, `negative concentration ${Math.min(...after)} at dt=${dt}`);
  assert.equal(firstHullViolation(before, after, CUBE), -1);
});

test('I2+I3 fuzz: extreme exponents, dt = bound and below, accepted steps stay finite, in hull and mass-conserving', () => {
  const random = rng(20261026);
  const cells = CUBE.width * CUBE.height * CUBE.depth;
  let checked = 0;
  let atBound = 0;
  for (let sample = 0; sample < 600; sample += 1) {
    const geometry = {
      edgeLength: 10 ** (300 * random() - 150),
      height: 10 ** (300 * random() - 150),
    };
    const diffusivity = 10 ** (300 * random() - 150);
    const maxDt = maxStableTimeStep(geometry, diffusivity);
    assert.ok(maxDt >= 0, `bound must be >= 0 or +Infinity, got ${maxDt}`);
    const field = Float64Array.from({ length: cells }, () => (random() < 0.3 ? 0 : random()));
    const candidates = Number.isFinite(maxDt) ? [maxDt, maxDt * random()] : [Number.MAX_VALUE];
    for (const dt of candidates) {
      const after = stepOrFail(field, CUBE, { ...geometry, diffusivity, dt }, `sample ${sample}`);
      assert.ok(after.every(Number.isFinite), `non-finite output at sample ${sample}`);
      const violation = firstHullViolation(field, after, CUBE);
      assert.equal(violation, -1, `hull violated at cell ${violation}, sample ${sample}, dt=${dt}`);
      let massBefore = 0;
      let massAfter = 0;
      for (let index = 0; index < cells; index += 1) {
        massBefore += field[index]!;
        massAfter += after[index]!;
      }
      // Reference magnitude: the total mass itself (all values >= 0 here).
      assert.ok(Math.abs(massAfter - massBefore) <= 1e-12 * massBefore, `mass drift sample ${sample}`);
      checked += 1;
      if (dt === maxDt) atBound += 1;
    }
  }
  assert.ok(checked >= 1000 && atBound >= 400, `coverage too small: ${checked} steps, ${atBound} at the bound`);
});

test('I4 R29-A: dt*D underflow does not freeze transport', () => {
  const geometry = { edgeLength: 1e-150, height: 1e-150 };
  const after = stepOrFail(impulse(CUBE, CENTER), CUBE, { ...geometry, diffusivity: 1e-300, dt: 1e-25 }, 'R29-A');
  const lateralNeighbour = after[indexOf({ q: 2, r: 1, z: 1 }, CUBE)]!;
  const expected = 1e-25 * (1e-300 * fvmCoefficients(geometry).lateral);
  assert.ok(expected > 0);
  assert.ok(Math.abs(lateralNeighbour - expected) <= 1e-12 * expected, `${lateralNeighbour} vs ${expected}`);
});

test('I2 R29-B/R32: bound matches the closed form 3a^2/(10D) where intermediate sums or rates overflow', () => {
  // a = h: dt_max = 1 / (D (12/(9a^2) + 2/a^2)) = 3a^2 / (10 D), evaluated here in a safe order.
  for (const [edgeLength, diffusivity] of [[1e-154, 1e-308], [1e-154, 100], [1, 5e-309], [1e-100, 1e100]] as const) {
    const reference = ((0.3 * edgeLength) / diffusivity) * edgeLength;
    const bound = maxStableTimeStep({ edgeLength, height: edgeLength }, diffusivity);
    // Relative to the reference, with a floor of 64 subnormal units for subnormal answers.
    assert.ok(Math.abs(bound - reference) <= 1e-12 * reference + 64 * Number.MIN_VALUE, `a=${edgeLength} D=${diffusivity}: ${bound} vs ${reference}`);
    const after = stepOrFail(impulse(CUBE, CENTER), CUBE, { edgeLength, height: edgeLength, diffusivity, dt: bound }, `a=${edgeLength} D=${diffusivity}`);
    assert.ok(after.every((value) => Number.isFinite(value) && value >= 0));
  }
});

test('I4 R32-02: a sub-bound step where D*c overflows yields a finite field', () => {
  const after = stepOrFail(impulse(CUBE, CENTER), CUBE, { edgeLength: 1e-154, height: 1e-154, diffusivity: 100, dt: 1e-312 }, 'R32-02');
  assert.ok(after.every(Number.isFinite), `non-finite output ${[...after].join(',')}`);
});

test('I4 R30: opposite-sign extremes produce the finite convex update instead of NaN', () => {
  const shape: GridShape = { width: 1, height: 1, depth: 2 };
  const after = stepOrFail(Float64Array.of(1e308, -1e308), shape, { edgeLength: 1, height: 1, diffusivity: 1, dt: 0.1 }, 'R30');
  assert.ok(Math.abs(after[0]! - 8e307) <= 1e-15 * 8e307, `${after[0]}`);
  assert.ok(Math.abs(after[1]! + 8e307) <= 1e-15 * 8e307, `${after[1]}`);
});

test('I4: applyLaplacian refuses a non-finite intermediate instead of returning NaN/Infinity', () => {
  const shape: GridShape = { width: 1, height: 1, depth: 2 };
  assert.throws(() => applyLaplacian(Float64Array.of(1e308, -1e308), shape, { edgeLength: 1, height: 1 }), /not representable/);
});

test('I4: unrepresentable geometry and NaN parameters fail closed', () => {
  const field = impulse(CUBE, CENTER);
  assert.throws(() => fvmCoefficients({ edgeLength: 1e-200, height: 1 }), RangeError);
  assert.throws(() => diffusionStep(field, CUBE, { edgeLength: 1e-200, height: 1e-200, diffusivity: 1, dt: 1e-20 }), RangeError);
  assert.throws(() => diffusionStep(field, CUBE, { edgeLength: 1, height: 1, diffusivity: 1, dt: Number.NaN }), RangeError);
  assert.throws(() => diffusionStep(field, CUBE, { edgeLength: 1, height: 1, diffusivity: Number.NaN, dt: 0.1 }), RangeError);
  assert.throws(() => maxStableTimeStep({ edgeLength: Number.NaN, height: 1 }, 1), RangeError);
});

test('I5: ordinary inputs keep the historical difference-form bytes; 2^k field scaling commutes exactly', () => {
  const random = rng(4242);
  const shape: GridShape = { width: 5, height: 4, depth: 3 };
  const cells = shape.width * shape.height * shape.depth;
  for (let sample = 0; sample < 200; sample += 1) {
    const geometry = { edgeLength: 0.2 + 4.8 * random(), height: 0.2 + 4.8 * random() };
    const diffusivity = 0.1 + 9.9 * random();
    const dt = 0.9 * random() * maxStableTimeStep(geometry, diffusivity);
    const field = Float64Array.from({ length: cells }, () => 2 * random() - 1);
    const after = diffusionStep(field, shape, { ...geometry, diffusivity, dt });
    const laplacian = applyLaplacian(field, shape, geometry);
    const scale = dt * diffusivity;
    for (let index = 0; index < cells; index += 1) {
      assert.ok(Object.is(after[index], field[index]! + scale * laplacian[index]!), `sample ${sample} cell ${index}`);
    }
    for (const k of [-500, 500]) {
      const scaledField = field.map((value) => value * 2 ** k);
      const scaledAfter = diffusionStep(scaledField, shape, { ...geometry, diffusivity, dt });
      for (let index = 0; index < cells; index += 1) {
        assert.ok(Object.is(scaledAfter[index], after[index]! * 2 ** k), `2^${k} sample ${sample} cell ${index}`);
      }
    }
  }
});
