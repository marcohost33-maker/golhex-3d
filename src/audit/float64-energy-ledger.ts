// Exact centered quadratic energy of STORED binary64 fields (ENG06 R42,
// 007acc2 cross-family line, GPT-6, 2026-10-25; own implementation).
//
// R42 finding: an energy check of the form
//   scaledEnergy(next) - scaledEnergy(previous) > absoluteTolerance
// accepts small but strictly positive increases, e.g. the mass-preserving
// mutant [.5, .5, 0] -> [.5 + 2^-52, .5 - 2^-52, 0]. The exact comparison below
// has no tolerance and no floating-point cancellation.
//
// Definition, for n cells of EQUAL volume with values x_i = b_i * 2^-1074:
//   E = sum (x_i - mean)^2 = (n * sum x_i^2 - (sum x_i)^2) / n
// For a fixed n the ordering of E equals the ordering of the integer
//   N = n * sum b_i^2 - (sum b_i)^2      (units 2^-2148, scaled by n).
// Scope: uniform-volume hex prisms only. Variable volumes need weights.
import { sequenceUnits, type Binary64Sequence } from './binary64-exact.js';

export interface ExactEnergyComparison {
  /** n * E in units of 2^-2148, as decimal strings (JSON-safe). */
  readonly beforeNumerator: string;
  readonly afterNumerator: string;
  readonly deltaNumerator: string;
  /** True iff the exact centered energy of `after` is <= that of `before`. */
  readonly nonincreasing: boolean;
}

/** n * centered energy of the stored values, in units of 2^-2148 (always >= 0). */
export function exactCenteredEnergyNumerator(field: Binary64Sequence): bigint {
  const units = sequenceUnits(field, 'field');
  if (units.length === 0) throw new RangeError('field must not be empty');
  let sum = 0n;
  let sumSquares = 0n;
  for (const b of units) {
    sum += b;
    sumSquares += b * b;
  }
  return BigInt(units.length) * sumSquares - sum * sum;
}

export function compareExactCenteredEnergy(
  before: Binary64Sequence,
  after: Binary64Sequence,
): ExactEnergyComparison {
  if (before.length !== after.length) throw new RangeError('before and after must have the same length');
  const b = exactCenteredEnergyNumerator(before);
  const a = exactCenteredEnergyNumerator(after);
  return {
    beforeNumerator: b.toString(),
    afterNumerator: a.toString(),
    deltaNumerator: (a - b).toString(),
    nonincreasing: a <= b,
  };
}
