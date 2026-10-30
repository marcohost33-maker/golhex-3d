// ROADMAP-#7 number field: v2(3n + 1) exactly, against directly computed
// references (repeated division, residue classes, OEIS A006577).
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_NUMBER_FIELD_CELLS,
  ODD_NUMBER_FIELD,
  collatzValuation,
  numberFieldValuations,
  totalStoppingTime,
  twoAdicValuation,
  valuationByResidueClass,
  valuationClass,
} from '../src/fields/number-field.js';

/** Reference: divide by two until odd. Deliberately the slowest, most obvious way. */
function v2ByDivision(n: bigint): number {
  let x = n < 0n ? -n : n;
  let v = 0;
  while (x % 2n === 0n) {
    x /= 2n;
    v += 1;
  }
  return v;
}

/** Reference: the standard map, one step at a time. */
function stoppingTimeByDefinition(n: number): number {
  let x = BigInt(n);
  let steps = 0;
  while (x !== 1n) {
    x = x % 2n === 0n ? x / 2n : 3n * x + 1n;
    steps += 1;
  }
  return steps;
}

test('twoAdicValuation equals repeated division; v2(0) and non-bigint fail closed', () => {
  for (let n = 1n; n <= 4096n; n += 1n) {
    assert.equal(twoAdicValuation(n), v2ByDivision(n), String(n));
    assert.equal(twoAdicValuation(-n), v2ByDivision(n), String(-n));
  }
  for (const k of [0, 1, 52, 53, 64, 200, 1000]) {
    assert.equal(twoAdicValuation(1n << BigInt(k)), k);
    assert.equal(twoAdicValuation(3n << BigInt(k)), k);
  }
  assert.throws(() => twoAdicValuation(0n), RangeError);
  assert.throws(() => twoAdicValuation(8 as unknown as bigint), TypeError);
});

test('v2(3n+1): division, residue classes and the safe-integer path agree for n < 2^17', () => {
  for (let n = 1; n < 1 << 17; n += 1) {
    const reference = v2ByDivision(3n * BigInt(n) + 1n);
    assert.equal(collatzValuation(n), reference, `n=${n}`);
    assert.equal(collatzValuation(BigInt(n)), reference, `n=${n}n`);
    if (n % 2 === 1) assert.equal(valuationByResidueClass(n), reference, `class n=${n}`);
  }
  assert.equal(valuationByResidueClass(10), 0); // even: 31 is odd
});

test('v2(3n+1) on large odd n (beyond 2^53) agrees with division', () => {
  let seed = 0x2545f491n;
  for (let i = 0; i < 400; i += 1) {
    seed = (seed * 6364136223846793005n + 1442695040888963407n) & ((1n << 64n) - 1n);
    const n = ((seed << 64n) | (seed ^ 0x9e3779b97f4a7c15n)) | 1n; // odd, ~128 bit
    const reference = v2ByDivision(3n * n + 1n);
    assert.equal(collatzValuation(n), reference);
    assert.equal(valuationByResidueClass(n), reference);
  }
  // A constructed deep class member: n = r_k (mod 2^(k+1)) has valuation exactly k.
  for (const k of [40, 64, 100, 300]) {
    const { modulus, residue } = valuationClass(k);
    assert.equal(collatzValuation(residue + 7n * modulus), k);
  }
});

test('disjoint classes: over one full period mod 2^(K+1) class k holds exactly 2^(K-k) odd residues', () => {
  const K = 14;
  const period = 1 << (K + 1);
  const counts = new Map<number, number>();
  for (let n = 1; n < period; n += 2) {
    const v = valuationByResidueClass(n);
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  for (let k = 1; k <= K; k += 1) assert.equal(counts.get(k), 2 ** (K - k), `k=${k}`);
  // The single remaining odd residue is the one with 3n + 1 = 0 (mod 2^(K+1)).
  const deeper = [...counts.entries()].filter(([k]) => k > K).reduce((s, [, c]) => s + c, 0);
  assert.equal(deeper, 1);
  assert.deepEqual(valuationClass(1), { k: 1, modulus: 4n, residue: 3n });
  assert.deepEqual(valuationClass(2), { k: 2, modulus: 8n, residue: 1n });
  assert.deepEqual(valuationClass(3), { k: 3, modulus: 16n, residue: 13n });
  assert.throws(() => valuationClass(0), RangeError);
});

test('total stopping time: OEIS A006577 values and the step-by-step definition', () => {
  // a(1)=0, a(5)=5 (OEIS example); record holders 27, 97, 871, 6171, 77031, 837799.
  const known: readonly [number, number][] = [
    [1, 0], [2, 1], [3, 7], [5, 5], [6, 8], [7, 16], [9, 19], [27, 111], [97, 118],
    [871, 178], [6171, 261], [77031, 350], [837799, 524],
  ];
  for (const [n, steps] of known) {
    assert.deepEqual(totalStoppingTime(n), { status: 'reached', steps }, `n=${n}`);
    assert.equal(stoppingTimeByDefinition(n), steps, `definition n=${n}`);
  }
  for (let n = 1; n <= 3000; n += 1) {
    assert.deepEqual(totalStoppingTime(n), { status: 'reached', steps: stoppingTimeByDefinition(n) }, `n=${n}`);
  }
  // The cap is a budget, not a claim: 27 needs 111 steps.
  assert.deepEqual(totalStoppingTime(27, 110), { status: 'unresolved', stepsChecked: 110 });
  assert.deepEqual(totalStoppingTime(27, 111), { status: 'reached', steps: 111 });
  assert.deepEqual(totalStoppingTime(1024, 9), { status: 'unresolved', stepsChecked: 9 });
  for (const bad of [0, -3, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN]) {
    assert.throws(() => totalStoppingTime(bad), RangeError, String(bad));
  }
  assert.throws(() => totalStoppingTime(7, -1), RangeError);
});

test('numberFieldValuations: canonical index order, odd default, exact beyond 2^53', () => {
  const shape = { width: 5, height: 4, depth: 3 };
  const field = numberFieldValuations(shape);
  assert.equal(field.length, 60);
  for (let i = 0; i < field.length; i += 1) {
    assert.equal(field[i], v2ByDivision(3n * BigInt(1 + 2 * i) + 1n), `cell ${i}`);
    assert.ok(field[i]! >= 1, 'odd n always has v2(3n+1) >= 1');
  }
  assert.deepEqual([...field.slice(0, 8)], [2, 1, 4, 1, 2, 1, 3, 1]); // n = 1, 3, 5, ..., 15
  // Even numbers give 0 (empty cells in a column object).
  const even = numberFieldValuations({ width: 4, height: 1, depth: 1 }, { start: 2, stride: 2 });
  assert.deepEqual([...even], [0, 0, 0, 0]);
  // Beyond 2^53 the BigInt path stays exact.
  const big = numberFieldValuations({ width: 3, height: 1, depth: 1 }, { start: Number.MAX_SAFE_INTEGER, stride: 2 });
  for (let i = 0; i < 3; i += 1) {
    assert.equal(big[i], v2ByDivision(3n * (BigInt(Number.MAX_SAFE_INTEGER) + 2n * BigInt(i)) + 1n));
  }
  assert.deepEqual(ODD_NUMBER_FIELD, { start: 1, stride: 2 });
  for (const spec of [{ start: 0, stride: 2 }, { start: 1, stride: 0 }, { start: 1.5, stride: 2 }]) {
    assert.throws(() => numberFieldValuations(shape, spec), RangeError, JSON.stringify(spec));
  }
  assert.throws(() => numberFieldValuations({ width: 1 << 11, height: 1 << 10, depth: 1 }), /limited to/);
  assert.equal(MAX_NUMBER_FIELD_CELLS, 1 << 20);
});
