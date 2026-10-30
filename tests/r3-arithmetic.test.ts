// R3 canary (ADR-001/ADR-003): bitwise reproducibility of geometry rests on
// + - * / and Math.sqrt being correctly rounded. ECMA-262 requires that for
// sqrt ("Return 𝔽(the square root of ℝ(n))", sec-math.sqrt), unlike Math.exp
// or Math.hypot, which are "implementation-approximated". This test checks the
// running engine instead of assuming it: r = Math.sqrt(x) must satisfy
// (r - ulp/2)^2 <= x <= (r + ulp/2)^2 exactly (BigInt on binary64 units).
import assert from 'node:assert/strict';
import test from 'node:test';
import { binary64Units } from '../src/audit/binary64-exact.js';

/** Neighbouring doubles of a positive finite x (bit pattern +-1; valid for x > 0 only). */
function neighbour(x: number, step: 1n | -1n): number {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, x);
  view.setBigUint64(0, view.getBigUint64(0) + step);
  return view.getFloat64(0);
}
const nextUp = (x: number): number => neighbour(x, 1n);
const nextDown = (x: number): number => neighbour(x, -1n);

/** True iff r is the binary64 value nearest to sqrt(x) (ties are measure zero for sqrt). */
function isCorrectlyRoundedSqrt(x: number, r: number): boolean {
  const up = nextUp(r);
  const down = nextDown(r);
  // Midpoints m = (r + neighbour)/2 in units of 2^-1075: 2m = units(r) + units(neighbour).
  const r2 = binary64Units(r);
  const hi = r2 + binary64Units(up); // 2 * upper midpoint, in 2^-1074 units
  const lo = r2 + binary64Units(down);
  // x <= m^2  <=>  4 * units(x) * 2^1074 <= (2m)^2   (all in units of 2^-2148)
  const lhs = 4n * binary64Units(x) * (1n << 1074n);
  return lo * lo <= lhs && lhs <= hi * hi;
}

test('Math.sqrt is correctly rounded on this engine (spec requirement, checked exactly)', () => {
  assert.equal(Math.sqrt(3), 1.7320508075688772);
  assert.equal(Math.sqrt(2), 1.4142135623730951);
  let seed = 0x2026_1030;
  const next = (): number => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  const samples = [3, 2, 0.75, 1e-300, 5e-324, 1.7976931348623157e308, 2 ** -1022];
  for (let i = 0; i < 2000; i += 1) samples.push((next() + 0.5) * 2 ** Math.floor(next() * 200 - 100));
  for (const x of samples) assert.ok(isCorrectlyRoundedSqrt(x, Math.sqrt(x)), `sqrt(${x}) = ${Math.sqrt(x)}`);
  // Negative control: one ulp off is detected.
  assert.equal(isCorrectlyRoundedSqrt(3, nextUp(Math.sqrt(3))), false);
  assert.equal(isCorrectlyRoundedSqrt(2, nextDown(Math.sqrt(2))), false);
});
