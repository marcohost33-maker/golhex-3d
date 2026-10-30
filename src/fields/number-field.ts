// Number field (ROADMAP-#7, CONCEPT §4 "rval Zahl (Collatz)": Hoehe/Dichte aus
// Zahlfolge). Every value here is exact integer arithmetic on BigInt: no
// floating point is involved, so a field is bit-identical on every engine (R3).
//
// Central fact used as an independent second path (disjoint classes): for odd
// n and k >= 1,
//   v2(3n + 1) = k   <=>   n = r_k (mod 2^(k+1)),   r_k = (2^k - 1) * 3^-1 mod 2^(k+1).
// 3 is invertible mod 2^m, so 3n + 1 = 0 (mod 2^k) fixes n mod 2^k; of its two
// lifts mod 2^(k+1) exactly one has 3n + 1 = 2^k (mod 2^(k+1)). The classes are
// disjoint and the class of k holds exactly 1/2^k of the odd numbers.
// (Terras 1976; Lagarias, "The 3x+1 problem and its generalizations", 1985.)
import { validateShape, type GridShape } from '../hex/grid.js';

function toPositiveBigInt(name: string, n: bigint | number): bigint {
  if (typeof n === 'bigint') {
    if (n <= 0n) throw new RangeError(`${name} must be a positive integer`);
    return n;
  }
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n <= 0) {
    throw new RangeError(`${name} must be a positive safe integer or a positive bigint`);
  }
  return BigInt(n);
}

/** 2-adic valuation: the exponent of the largest power of two dividing n (n != 0). */
export function twoAdicValuation(n: bigint): number {
  if (typeof n !== 'bigint') throw new TypeError('twoAdicValuation requires a bigint');
  if (n === 0n) throw new RangeError('v2(0) is not finite');
  // BigInt bitwise operators act on infinite two's complement, so n & -n is the
  // lowest set bit of |n|.
  const lowest = n & -n;
  return (lowest < 0n ? -lowest : lowest).toString(2).length - 1;
}

/** v2(3n + 1) for a positive integer n; 0 for every even n (3n + 1 is then odd). */
export function collatzValuation(n: bigint | number): number {
  return twoAdicValuation(3n * toPositiveBigInt('n', n) + 1n);
}

/** Inverse of 3 modulo 2^m (m >= 1): 3x = 1 (mod 2^m). */
function inverseOfThree(m: number): bigint {
  const modulus = 1n << BigInt(m);
  // 2^m is 1 or 2 mod 3; then (2 * 2^m + 1) / 3 or (2^m + 1) / 3 is the inverse.
  return modulus % 3n === 1n ? (2n * modulus + 1n) / 3n : (modulus + 1n) / 3n;
}

export interface ValuationClass {
  readonly k: number;
  readonly modulus: bigint;
  readonly residue: bigint;
}

/** The residue class of the odd n with v2(3n + 1) = k exactly (k >= 1). */
export function valuationClass(k: number): ValuationClass {
  if (!Number.isSafeInteger(k) || k < 1 || k > 4096) throw new RangeError('k must be an integer in [1, 4096]');
  const modulus = 1n << BigInt(k + 1);
  const residue = (((1n << BigInt(k)) - 1n) * inverseOfThree(k + 1)) % modulus;
  return Object.freeze({ k, modulus, residue });
}

/**
 * v2(3n + 1) for odd n found by residue-class membership only, never by
 * dividing 3n + 1: an independent path for the class theorem above.
 */
export function valuationByResidueClass(n: bigint | number): number {
  const value = toPositiveBigInt('n', n);
  if ((value & 1n) === 0n) return 0;
  for (let k = 1; ; k += 1) {
    const { modulus, residue } = valuationClass(k);
    if (value % modulus === residue) return k;
  }
}

export type StoppingTime =
  | Readonly<{ status: 'reached'; steps: number }>
  | Readonly<{ status: 'unresolved'; stepsChecked: number }>;

/**
 * Total stopping time: standard Collatz steps (n/2 if even, 3n + 1 if odd)
 * until n = 1 (OEIS A006577; 0 for n = 1). Odd steps are taken in the
 * accelerated form 3n + 1 followed by v2 halvings, counted as 1 + v2 standard
 * steps. Beyond maxSteps the answer is 'unresolved': no claim about the
 * Collatz conjecture is made or needed.
 */
export function totalStoppingTime(n: bigint | number, maxSteps = 100_000): StoppingTime {
  let value = toPositiveBigInt('n', n);
  if (!Number.isSafeInteger(maxSteps) || maxSteps < 0) throw new RangeError('maxSteps must be a non-negative safe integer');
  let steps = 0;
  const halve = (): void => {
    const v = twoAdicValuation(value);
    value >>= BigInt(v);
    steps += v;
  };
  if ((value & 1n) === 0n) halve();
  while (value !== 1n) {
    if (steps >= maxSteps) return Object.freeze({ status: 'unresolved', stepsChecked: maxSteps });
    value = 3n * value + 1n;
    steps += 1;
    halve();
  }
  if (steps > maxSteps) return Object.freeze({ status: 'unresolved', stepsChecked: maxSteps });
  return Object.freeze({ status: 'reached', steps });
}

/** n(I) = start + stride * I over the canonical cell index I(q,r,z) = z*W*H + r*W + q (ADR-002). */
export interface NumberFieldSpec {
  readonly start: number;
  readonly stride: number;
}

/** Odd numbers 1, 3, 5, ...: every cell then has v2(3n + 1) >= 1. */
export const ODD_NUMBER_FIELD: NumberFieldSpec = Object.freeze({ start: 1, stride: 2 });

/** Upper bound on cells of a generated field (keeps BigInt work bounded). */
export const MAX_NUMBER_FIELD_CELLS = 1 << 20;

/**
 * v2(3 n(I) + 1) for every cell, as the height/colour channel of the number
 * field. n stays exact for any safe start/stride: with at most 2^20 cells,
 * n < 2^74, so v2(3n + 1) <= 75 fits the u8 channel (checked anyway).
 */
export function numberFieldValuations(shape: GridShape, spec: NumberFieldSpec = ODD_NUMBER_FIELD): Uint8Array {
  validateShape(shape);
  const cells = shape.width * shape.height * shape.depth;
  if (cells > MAX_NUMBER_FIELD_CELLS) throw new RangeError(`number field limited to ${MAX_NUMBER_FIELD_CELLS} cells`);
  const start = toPositiveBigInt('start', spec.start);
  const stride = toPositiveBigInt('stride', spec.stride);
  const out = new Uint8Array(cells);
  for (let index = 0; index < cells; index += 1) {
    const v = collatzValuation(start + stride * BigInt(index));
    if (v > 255) throw new RangeError(`valuation ${v} at cell ${index} exceeds the u8 channel`);
    out[index] = v;
  }
  return out;
}
