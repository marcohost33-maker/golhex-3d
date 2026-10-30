// Exact binary64 arithmetic for audits (ENG06 R38-R40, 007acc2 cross-family
// line, GPT-6, 2026-10-25; own implementation, bundle code used as reference
// only). Every finite binary64 value is an integer multiple of 2^-1074, so sums
// and sums of squares of stored doubles are exact BigInt integers in those
// units. Nothing here is on a production tick path.

/** log2 of the unit: one unit is 2^-1074, the smallest positive subnormal. */
export const BINARY64_UNIT_EXPONENT = -1074;

const view = new DataView(new ArrayBuffer(8));
const MANTISSA_MASK = (1n << 52n) - 1n;
const HIDDEN_BIT = 1n << 52n;

/**
 * Exact value of a finite double in units of 2^-1074 (signed; -0 maps to 0n).
 * Non-finite input throws: NaN/Infinity have no exact value (fail closed).
 */
export function binary64Units(x: number): bigint {
  if (typeof x !== 'number' || !Number.isFinite(x)) {
    throw new RangeError(`binary64Units requires a finite number, got ${String(x)}`);
  }
  view.setFloat64(0, x, false);
  const bits = view.getBigUint64(0, false);
  const negative = (bits >> 63n) === 1n;
  const exponent = (bits >> 52n) & 0x7ffn;
  const mantissa = bits & MANTISSA_MASK;
  const magnitude = exponent === 0n ? mantissa : (HIDDEN_BIT | mantissa) << (exponent - 1n);
  return negative ? -magnitude : magnitude;
}

function bitLength(n: bigint): number {
  return n === 0n ? 0 : n.toString(2).length;
}

function fromBits(bits: bigint): number {
  view.setBigUint64(0, bits, false);
  return view.getFloat64(0, false);
}

/**
 * The binary64 value nearest to numerator/denominator (round half to even),
 * the same contract as IEEE 754 division of exact operands. Both arguments
 * must be positive. Returns Infinity when the correctly rounded value
 * overflows and 0 when it underflows below half the smallest subnormal.
 *
 * Why not Number(n) / Number(d): converting each operand to a double first
 * rounds twice (ENG06 R40 measured 3,595 / 7,948 disagreements for a
 * mantissa-truncating variant). Here only one rounding happens.
 */
export function roundRatioToBinary64(numerator: bigint, denominator: bigint): number {
  if (typeof numerator !== 'bigint' || typeof denominator !== 'bigint') {
    throw new TypeError('roundRatioToBinary64 requires bigint operands');
  }
  if (numerator <= 0n || denominator <= 0n) {
    throw new RangeError('roundRatioToBinary64 requires positive operands');
  }
  // e = floor(log2(numerator / denominator)).
  let e = bitLength(numerator) - bitLength(denominator);
  const scaledNum = (k: number): bigint => (k >= 0 ? numerator << BigInt(k) : numerator);
  const scaledDen = (k: number): bigint => (k >= 0 ? denominator : denominator << BigInt(-k));
  // numerator / denominator >= 2^e  <=>  numerator >= denominator * 2^e
  if (scaledNum(-e) < scaledDen(-e)) e -= 1;
  if (e > 1023) return Infinity;
  // Quantum of the result: 2^(e-52) for normals, 2^-1074 for subnormals.
  const quantumExponent = Math.max(e, -1022) - 52;
  // q = numerator / (denominator * 2^quantumExponent), integer part + remainder.
  const n = quantumExponent <= 0 ? numerator << BigInt(-quantumExponent) : numerator;
  const d = quantumExponent <= 0 ? denominator : denominator << BigInt(quantumExponent);
  let q = n / d;
  const twiceRemainder = (n - q * d) * 2n;
  if (twiceRemainder > d || (twiceRemainder === d && (q & 1n) === 1n)) q += 1n;
  if (q === 0n) return 0;
  if (quantumExponent === -1074) {
    // Subnormal grid: q < 2^53 here; q === 2^52 is exactly the smallest
    // normal, whose raw bit pattern is the same integer.
    return fromBits(q);
  }
  // Normal: q in [2^52, 2^53]; a carry to 2^53 bumps the exponent.
  let exponent = quantumExponent + 52;
  if (q === 1n << 53n) {
    q >>= 1n;
    exponent += 1;
  }
  if (exponent > 1023) return Infinity;
  return fromBits((BigInt(exponent + 1023) << 52n) | (q & MANTISSA_MASK));
}

export type Binary64Sequence = Float64Array | readonly number[];

/** Validate and decode a sequence of stored doubles; rejects any non-finite entry. */
export function sequenceUnits(values: Binary64Sequence, name: string): bigint[] {
  if (!(values instanceof Float64Array) && !Array.isArray(values)) {
    throw new TypeError(`${name} must be a Float64Array or an array of numbers`);
  }
  const out = new Array<bigint>(values.length);
  for (let i = 0; i < values.length; i += 1) {
    const x = values[i];
    if (typeof x !== 'number' || !Number.isFinite(x)) {
      throw new RangeError(`${name}[${i}] must be a finite number`);
    }
    out[i] = binary64Units(x);
  }
  return out;
}
