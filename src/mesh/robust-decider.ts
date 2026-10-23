/**
 * ENG-06 / M3 R6: exact sign of a*b - c*d over finite, nonnegative
 * IEEE-754 binary64 inputs. The exactness is with respect to the represented
 * binary64 operands, not with respect to prior field-iso subtraction.
 * Avoids both underflow and overflow, including subnormal inputs.
 * No implicit scale tolerance or epsilon tie-breaking is introduced.
 */
const VIEW = new DataView(new ArrayBuffer(8));
const FRAC_MASK = (1n << 52n) - 1n;
const HIDDEN = 1n << 52n;

function mantissaExponent(abs: number): readonly [bigint, number] {
  VIEW.setFloat64(0, abs, false);
  const bits = VIEW.getBigUint64(0, false);
  const exponent = Number((bits >> 52n) & 0x7ffn);
  const fraction = bits & FRAC_MASK;
  return exponent === 0 ? [fraction, -1074] : [HIDDEN + fraction, exponent - 1075];
}

/** True iff exact binary64-value products a*b > c*d; inputs must be >=0 and finite. */
export function exactProductGreater(a: number, b: number, c: number, d: number): boolean {
  if (![a,b,c,d].every((x) => Number.isFinite(x) && x >= 0)) {
    throw new RangeError('exactProductGreater requires four finite nonnegative doubles');
  }
  const [am, ae] = mantissaExponent(a), [bm, be] = mantissaExponent(b);
  const [cm, ce] = mantissaExponent(c), [dm, de] = mantissaExponent(d);
  const left = am * bm, right = cm * dm;
  if (left === 0n || right === 0n) return left !== 0n && right === 0n;
  const eLeft = ae + be, eRight = ce + de;
  if (eLeft === eRight) return left > right;
  return eLeft > eRight ? (left << BigInt(eLeft - eRight)) > right
                        : left > (right << BigInt(eRight - eLeft));
}

/**
 * Signed opposite endpoints, including zero counted as outside. The naive
 * ga/(ga-gb) is preserved whenever its denominator is finite, for byte-level
 * continuity of ordinary historical mesh fixtures.
 */
export function stableCrossingFraction(ga: number, gb: number): number {
  if (!Number.isFinite(ga) || !Number.isFinite(gb)
      || !((ga < 0 && gb >= 0) || (gb < 0 && ga >= 0))) {
    throw new RangeError('stableCrossingFraction requires finite crossing endpoints');
  }
  const denom = ga - gb;
  if (Number.isFinite(denom) && denom !== 0) return ga / denom;
  const scale = Math.max(Math.abs(ga), Math.abs(gb));
  const a = Math.abs(ga) / scale, b = Math.abs(gb) / scale;
  return a / (a + b);
}
