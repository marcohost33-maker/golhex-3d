// Exact binary64 audits of stored fields (src/audit), integrating the valid
// findings of ENG06 R38-R40 and R42 (007acc2 cross-family line, GPT-6,
// 2026-10-25). The independent oracle is evidence/fvm-exact/exact_oracle.py
// (Python fractions.Fraction; float(Fraction) is correctly rounded).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { binary64Units, roundRatioToBinary64 } from '../src/audit/binary64-exact.js';
import { compareExactMass, exactMassUnits, withinRelativeMassTolerance } from '../src/audit/float64-mass-ledger.js';
import { compareExactCenteredEnergy, exactCenteredEnergyNumerator } from '../src/audit/float64-energy-ledger.js';
import { diffusionStepPairedFlux } from '../src/core/fvm-conservative.js';

const sha = (s: string): string => createHash('sha256').update(s, 'ascii').digest('hex');
const TWO_POW_1074 = 1n << 1074n;

test('binary64Units: exact decoding at the edges, non-finite fails closed', () => {
  assert.equal(binary64Units(Number.MIN_VALUE), 1n);
  assert.equal(binary64Units(-Number.MIN_VALUE), -1n);
  assert.equal(binary64Units(0), 0n);
  assert.equal(binary64Units(-0), 0n);
  assert.equal(binary64Units(1), TWO_POW_1074);
  assert.equal(binary64Units(2 ** -1022), 1n << 52n); // smallest normal
  assert.equal(binary64Units(Number.MAX_VALUE), ((1n << 53n) - 1n) << 2045n); // (2^53-1)*2^971 / 2^-1074
  for (const bad of [NaN, Infinity, -Infinity]) assert.throws(() => binary64Units(bad), RangeError);
});

test('roundRatioToBinary64: one rounding, ties to even, subnormal and overflow edges', () => {
  assert.equal(roundRatioToBinary64(1n, 3n), 1 / 3);
  assert.equal(roundRatioToBinary64((1n << 53n) + 1n, 1n), 2 ** 53); // tie -> even
  assert.equal(roundRatioToBinary64((1n << 53n) + 3n, 1n), 2 ** 53 + 4); // tie -> even (up)
  assert.equal(roundRatioToBinary64(1n, 1n << 1075n), 0); // half of MIN_VALUE ties to 0
  assert.equal(roundRatioToBinary64(3n, 1n << 1076n), Number.MIN_VALUE); // 0.75 MIN_VALUE
  assert.equal(roundRatioToBinary64(3n, 1n << 1075n), 2 * Number.MIN_VALUE); // 1.5 -> 2 (even)
  const maxUnits = ((1n << 53n) - 1n) << 971n;
  const halfUlpAboveMax = (maxUnits << 1n) + (1n << 971n); // (MAX + ulp/2) * 2
  assert.equal(roundRatioToBinary64(halfUlpAboveMax, 2n), Infinity); // tie -> even -> overflow
  assert.equal(roundRatioToBinary64(halfUlpAboveMax - 1n, 2n), Number.MAX_VALUE);
  assert.throws(() => roundRatioToBinary64(0n, 1n), RangeError);
  assert.throws(() => roundRatioToBinary64(1n, -1n), RangeError);
});

test('exact mass is order independent where a float sum is not (cancellation)', () => {
  const a = [1e308, Number.MIN_VALUE, -1e308];
  const b = [1e308, -1e308, Number.MIN_VALUE];
  assert.notEqual(a.reduce((x, y) => x + y, 0), b.reduce((x, y) => x + y, 0)); // the trap
  assert.equal(exactMassUnits(a), 1n);
  assert.equal(exactMassUnits(b), 1n);
});

test('R38: a paired-flux step drifts the stored total although a 1e-12 tolerance passes', () => {
  const shape = { width: 3, height: 3, depth: 3 };
  const field = new Float64Array(27);
  for (let i = 0; i < 27; i += 1) field[i] = Math.sin(4.31 * i) ** 2 + 0.001;
  const after = diffusionStepPairedFlux(field, shape, { edgeLength: 1, height: 1, diffusivity: 1, dt: 0.25 });
  const ledger = compareExactMass(field, after);
  assert.equal(ledger.exactlyConserved, false);
  assert.equal(ledger.relativeDriftStatus, 'finite');
  // Python Fraction value reported by R38 and re-derived by our own oracle run.
  assert.equal(ledger.relativeDrift, 1.0672543138229494e-17);
  assert.equal(withinRelativeMassTolerance(field, after, 1e-12), true);
  assert.equal(withinRelativeMassTolerance(field, after, 0), false);
});

test('R39: overflow, underflow and zero baseline are distinct statuses, also after JSON', () => {
  const overflow = compareExactMass([1e-300], [1e308]);
  assert.equal(overflow.relativeDriftStatus, 'overflow');
  assert.equal(overflow.relativeDrift, null);
  const underflow = compareExactMass([1e308, Number.MIN_VALUE], [1e308, 0]);
  assert.equal(underflow.relativeDriftStatus, 'underflow');
  assert.equal(underflow.exactlyConserved, false);
  assert.equal(underflow.deltaUnits, '-1');
  const zeroBase = compareExactMass([0, -0], [Number.MIN_VALUE, 0]);
  assert.equal(zeroBase.relativeDriftStatus, 'undefined_zero_baseline');
  const same = compareExactMass([0], [-0]);
  assert.equal(same.relativeDriftStatus, 'exact_zero');
  assert.equal(same.exactlyConserved, true);
  const statuses = [overflow, underflow, zeroBase, same].map((x) => JSON.parse(JSON.stringify(x)).relativeDriftStatus);
  assert.deepEqual(statuses, ['overflow', 'underflow', 'undefined_zero_baseline', 'exact_zero']);
});

test('R40: the displayed drift is the correctly rounded exact ratio', () => {
  // Exact drift rounds to 1; a mantissa-truncating ratio printed 0.9999999999999999.
  assert.equal(compareExactMass([3.1871768488577213e268], [1.934606509838073e155]).relativeDrift, 1);
});

test('withinRelativeMassTolerance: exact boundary, invalid tolerance and inputs fail closed', () => {
  const before = [1];
  const after = [1 + 2 ** -52]; // drift exactly 2^-52
  assert.equal(withinRelativeMassTolerance(before, after, 2 ** -52), true);
  assert.equal(withinRelativeMassTolerance(before, after, 2 ** -52 - 2 ** -105), false);
  assert.equal(withinRelativeMassTolerance([0], [0], 0), true);
  assert.equal(withinRelativeMassTolerance([0], [Number.MIN_VALUE], 1e300), false);
  for (const bad of [NaN, -1, -0.0 - 1e-300, Infinity]) {
    assert.throws(() => withinRelativeMassTolerance(before, after, bad), RangeError);
  }
  assert.throws(() => compareExactMass([1], [1, 0]), RangeError);
  assert.throws(() => compareExactMass([NaN], [1]), RangeError);
  assert.throws(() => exactMassUnits([1, Infinity]), RangeError);
});

test('R42: exact centered energy rejects the mass-preserving mutant a tolerance would accept', () => {
  const before = [0.5, 0.5, 0];
  const after = [0.5 + 2 ** -52, 0.5 - 2 ** -52, 0];
  assert.equal(compareExactMass(before, after).exactlyConserved, true);
  const e = compareExactCenteredEnergy(before, after);
  assert.equal(e.nonincreasing, false);
  // Positive control: a genuine smoothing step lowers the energy.
  assert.equal(compareExactCenteredEnergy(before, [1 / 3, 1 / 3, 1 / 3]).nonincreasing, true);
  assert.equal(compareExactCenteredEnergy(before, before).nonincreasing, true);
  assert.equal(exactCenteredEnergyNumerator([7, 7, 7]), 0n);
  assert.throws(() => exactCenteredEnergyNumerator([]), RangeError);
  assert.throws(() => compareExactCenteredEnergy([1], [1, 1]), RangeError);
});

interface MassVector {
  before: number[]; after: number[];
  beforeUnitsSha256: string; afterUnitsSha256: string; deltaUnitsSha256: string;
  relativeDrift: number | null; relativeDriftStatus: string; tolerance: number; within: boolean;
}
interface EnergyVector {
  before: number[]; after: number[];
  beforeNumeratorSha256: string; afterNumeratorSha256: string; nonincreasing: boolean;
}

test('differential: every committed Python-Fraction oracle vector agrees exactly', () => {
  const path = new URL('../../evidence/fvm-exact/exact-oracle-vectors.json', import.meta.url);
  const oracle = JSON.parse(readFileSync(path, 'utf8')) as {
    schema: string; generatorSha256: string; mass: MassVector[]; energy: EnergyVector[];
  };
  assert.equal(oracle.schema, 'golhex-3d/eng06-exact-oracle/v1');
  // R11: the fixture must come from the committed generator. A fresh byte-for-byte
  // regeneration is CI's job (exact_oracle.py --check); this catches an edited
  // generator whose fixture was not regenerated, also where Python is not run.
  const generator = readFileSync(new URL('../../evidence/fvm-exact/exact_oracle.py', import.meta.url));
  assert.equal(createHash('sha256').update(generator).digest('hex'), oracle.generatorSha256,
    'fixture was not produced by the committed exact_oracle.py; regenerate it');
  assert.ok(oracle.mass.length >= 100 && oracle.energy.length >= 20);
  for (const [i, c] of oracle.mass.entries()) {
    const got = compareExactMass(c.before, c.after);
    const where = `mass[${i}]`;
    assert.equal(sha(got.beforeUnits), c.beforeUnitsSha256, where);
    assert.equal(sha(got.afterUnits), c.afterUnitsSha256, where);
    assert.equal(sha(got.deltaUnits), c.deltaUnitsSha256, where);
    assert.equal(got.relativeDriftStatus, c.relativeDriftStatus, where);
    assert.ok(Object.is(got.relativeDrift, c.relativeDrift), `${where}: ${got.relativeDrift} vs ${c.relativeDrift}`);
    assert.equal(withinRelativeMassTolerance(c.before, c.after, c.tolerance), c.within, where);
  }
  for (const [i, c] of oracle.energy.entries()) {
    const got = compareExactCenteredEnergy(c.before, c.after);
    assert.equal(sha(got.beforeNumerator), c.beforeNumeratorSha256, `energy[${i}]`);
    assert.equal(sha(got.afterNumerator), c.afterNumeratorSha256, `energy[${i}]`);
    assert.equal(got.nonincreasing, c.nonincreasing, `energy[${i}]`);
  }
});
