// Exact mass ledger of STORED binary64 fields (ENG06 R38-R40, 007acc2
// cross-family line, GPT-6, 2026-10-25; own implementation).
//
// R38 finding: a 1e-12 relative-mass tolerance test passes while the stored
// totals before/after a paired-flux step differ; an exact ledger can tell
// "conserved to the last bit" from "conserved to a tolerance".
// R39 finding: an overflowing ratio serialised by JSON.stringify as null is
// indistinguishable from an undefined (zero-baseline) ratio, and an underflowing
// ratio reads as an exact zero; hence an explicit status next to the number.
// R40 finding: the displayed ratio must be correctly rounded from the exact
// rational, not assembled from pre-rounded operands.
import { roundRatioToBinary64, sequenceUnits, type Binary64Sequence } from './binary64-exact.js';

export type RelativeDriftStatus =
  | 'exact_zero' // stored totals are identical
  | 'finite' // nonzero drift, correctly rounded to a positive finite double
  | 'underflow' // nonzero drift that rounds to 0: NOT conservation
  | 'overflow' // drift ratio above Number.MAX_VALUE after rounding
  | 'undefined_zero_baseline'; // before-total is exactly 0 and drift is nonzero

export interface ExactMassComparison {
  /** Exact totals and difference in units of 2^-1074, as decimal strings (JSON-safe). */
  readonly beforeUnits: string;
  readonly afterUnits: string;
  readonly deltaUnits: string;
  readonly exactlyConserved: boolean;
  /** |after - before| / |before|, correctly rounded; null when not representable. */
  readonly relativeDrift: number | null;
  readonly relativeDriftStatus: RelativeDriftStatus;
}

/** Exact sum of the stored values in units of 2^-1074 (order independent). */
export function exactMassUnits(field: Binary64Sequence): bigint {
  let total = 0n;
  for (const u of sequenceUnits(field, 'field')) total += u;
  return total;
}

function abs(x: bigint): bigint {
  return x < 0n ? -x : x;
}

function pairTotals(before: Binary64Sequence, after: Binary64Sequence): readonly [bigint, bigint] {
  const b = exactMassUnits(before);
  const a = exactMassUnits(after);
  if (before.length !== after.length) throw new RangeError('before and after must have the same length');
  return [b, a];
}

export function compareExactMass(before: Binary64Sequence, after: Binary64Sequence): ExactMassComparison {
  const [b, a] = pairTotals(before, after);
  const delta = a - b;
  const base = {
    beforeUnits: b.toString(),
    afterUnits: a.toString(),
    deltaUnits: delta.toString(),
    exactlyConserved: delta === 0n,
  };
  if (delta === 0n) return { ...base, relativeDrift: 0, relativeDriftStatus: 'exact_zero' };
  if (b === 0n) return { ...base, relativeDrift: null, relativeDriftStatus: 'undefined_zero_baseline' };
  const ratio = roundRatioToBinary64(abs(delta), abs(b));
  if (ratio === Infinity) return { ...base, relativeDrift: null, relativeDriftStatus: 'overflow' };
  if (ratio === 0) return { ...base, relativeDrift: 0, relativeDriftStatus: 'underflow' };
  return { ...base, relativeDrift: ratio, relativeDriftStatus: 'finite' };
}

/**
 * Exact decision |sum(after) - sum(before)| <= tolerance * |sum(before)| on the
 * stored values, with the tolerance taken as its exact binary64 value. No
 * rounded ratio is involved. A zero baseline passes only an exact zero drift.
 * The tolerance must be a finite nonnegative number (NaN fails closed).
 */
export function withinRelativeMassTolerance(
  before: Binary64Sequence,
  after: Binary64Sequence,
  tolerance: number,
): boolean {
  if (typeof tolerance !== 'number' || !Number.isFinite(tolerance) || !(tolerance >= 0)) {
    throw new RangeError('tolerance must be a finite nonnegative number');
  }
  const [b, a] = pairTotals(before, after);
  const [t] = sequenceUnits([tolerance], 'tolerance');
  // |a-b| <= (t * 2^-1074) * |b|  <=>  |a-b| * 2^1074 <= t * |b|
  return abs(a - b) << 1074n <= t! * abs(b);
}
