import { coordOf, indexOf, neighbors, validateShape, type GridShape } from '../hex/grid.js';
import { fvmCoefficients, maxStableTimeStep, type PrismGeometry, type DiffusionParameters } from './fvm.js';

// Provenance: ENG06 R35 paired-face reference with the R36 independent CFL
// gate (007acc2 cross-family line, GPT-6, 2026-10-25; R42 bundle blob
// sha256 bad3f38c...). Integrated as an opt-in research reference and
// differential oracle for diffusionStep(); it is NOT the production solver.
// Local edits: NaN-safe acceptance comparisons (lines marked "NaN-safe").

/**
 * Exact sum of the stored, nonnegative binary64 weights, evaluated in units
 * of 2^-1074. Crucial when 6*wxy + 2*wz rounds to 1 despite being > 1.
 * This gate is self-contained: the additive reference must not depend on the
 * R34 patch having been installed in src/core/fvm.ts.
 */
function exactFaceWeightBound(lateral: number, vertical: number): boolean {
  const bits = new DataView(new ArrayBuffer(8));
  const one = 1n << 1074n;
  const units = (x: number): bigint => {
    if (!Number.isFinite(x) || x < 0 || x > 1) return one + 1n;
    if (x === 0) return 0n;
    bits.setFloat64(0, x, false);
    const b = bits.getBigUint64(0, false);
    const exponent = (b >> 52n) & 2047n;
    const mantissa = b & ((1n << 52n) - 1n);
    return exponent === 0n ? mantissa : ((1n << 52n) | mantissa) << (exponent - 1n);
  };
  return 6n * units(lateral) + 2n * units(vertical) <= one;
}

/** The reference's actual rounded face weights, not the ideal PDE weights. */
function referenceWeights(dt: number, diffusivity: number, geometry: PrismGeometry): readonly [number, number] {
  const c = fvmCoefficients(geometry);
  const xy = (dt * diffusivity) * c.lateral;
  const z = (dt * diffusivity) * c.vertical;
  if (!Number.isFinite(xy) || !Number.isFinite(z) || xy <= 0 || z <= 0) {
    throw new RangeError('R36 reference requires representable positive face weights');
  }
  return [xy, z];
}

function nextDownPositive(x: number): number {
  const bits = new DataView(new ArrayBuffer(8));
  bits.setFloat64(0, x, false);
  bits.setBigUint64(0, bits.getBigUint64(0, false) - 1n, false);
  return bits.getFloat64(0, false);
}

/**
 * Largest available nonnegative monotone timestep at or below the underlying
 * FVM API's reported bound, for the standalone R35/R36 paired-face reference.
 * A previously rounded sum of 1 is never accepted without an exact check.
 * Its contract is local to this reference; it does not replace maxStableTimeStep.
 */
export function maxStableTimeStepPairedFlux(geometry: PrismGeometry, diffusivity: number): number {
  const reported = maxStableTimeStep(geometry, diffusivity);
  if (diffusivity === 0) return reported;
  if (!(Number.isFinite(reported) && reported > 0)) { // NaN-safe
    throw new RangeError('no finite positive reference CFL timestep');
  }
  let candidate = reported;
  for (let i = 0; i < 64; i += 1) {
    try {
      const [xy, z] = referenceWeights(candidate, diffusivity, geometry);
      if (exactFaceWeightBound(xy, z)) return candidate;
    } catch (e) {
      if (!(e instanceof RangeError)) throw e;
    }
    candidate = nextDownPositive(candidate);
    if (candidate === 0) break;
  }
  throw new RangeError('no representable monotone paired-face CFL bound');
}

/**
 * ENG-06 research reference, NOT a replacement for diffusionStep.
 * A shared undirected face transfer is subtracted from exactly one donor and
 * added to exactly one receiver. Input must be finite, nonnegative cell means.
 * This is a transparent, explicit, first-order FVM reference algorithm.
 *
 * Floating-point caveat: pair transfers are shared, but updates of distinct
 * receiver accumulators still round; this is not exact binary mass accounting.
 * The donor budget cap prevents underflow below zero at the CFL boundary.
 */
export function diffusionStepPairedFlux(
  field: Float64Array,
  shape: GridShape,
  parameters: DiffusionParameters,
): Float64Array {
  validateShape(shape);
  if (!(field instanceof Float64Array)) throw new TypeError('field must be Float64Array');
  if (field.length !== shape.width * shape.height * shape.depth) throw new RangeError('field length mismatch');
  for (const value of field) {
    if (!Number.isFinite(value) || value < 0) throw new RangeError('paired-flux reference requires finite nonnegative fields');
  }
  if (!Number.isFinite(parameters.diffusivity) || parameters.diffusivity < 0 ||
      !Number.isFinite(parameters.dt) || parameters.dt < 0) {
    throw new RangeError('diffusivity and dt must be finite and nonnegative');
  }
  // Fast bound screening; the *actual* weight-sum is then checked exactly below.
  // Do not recompute the exact maximum when a smaller dt is supplied.
  const upper = maxStableTimeStep(parameters, parameters.diffusivity);
  if (!(parameters.dt <= upper)) throw new RangeError('dt exceeds the monotone CFL bound'); // NaN-safe
  if (parameters.dt === 0 || parameters.diffusivity === 0) return field.slice();
  // Research reference fails closed on nonrepresentable weight products; the
  // production R34 solver has a separate extreme-exponent implementation.
  const [wxy, wz] = referenceWeights(parameters.dt, parameters.diffusivity, parameters);
  // The rounded sum is a cheap prefilter. Only a boundary-layer result can
  // hide an exact binary64 sum > 1 through eight-term addition roundoff.
  const roundedWeightSum = 6 * wxy + 2 * wz;
  if (!Number.isFinite(roundedWeightSum) || roundedWeightSum > 1 ||
      (roundedWeightSum >= 1 - 32 * Number.EPSILON && !exactFaceWeightBound(wxy, wz))) {
    throw new RangeError('exact binary64 face weights exceed monotone CFL bound');
  }
  const incoming = new Float64Array(field.length);
  const remaining = field.slice();
  for (let i = 0; i < field.length; i += 1) {
    const coord = coordOf(i, shape);
    for (const neighbour of neighbors(coord, shape)) {
      const j = indexOf(neighbour, shape);
      if (j <= i) continue; // exactly one traversal of each undirected face
      const u = field[i]!;
      const v = field[j]!;
      if (u === v) continue;
      const donor = u > v ? i : j;
      const receiver = u > v ? j : i;
      const weight = neighbour.z === coord.z ? wxy : wz;
      let flux = weight * Math.abs(u - v); // finite for nonnegative finite endpoints
      if (!Number.isFinite(flux)) throw new RangeError('non-finite face transfer');
      // The admissible CFL inequality guarantees enough donor mass in exact
      // arithmetic; cap one-ULP overshoots of its rounded face sum.
      flux = Math.min(flux, remaining[donor]!);
      const oldReceiver = incoming[receiver]!;
      if (oldReceiver + flux === Infinity) throw new RangeError('receiver accumulation overflow');
      remaining[donor] = remaining[donor]! - flux;
      incoming[receiver] = incoming[receiver]! + flux;
    }
  }
  const result = new Float64Array(field.length);
  for (let i = 0; i < field.length; i += 1) {
    const value = remaining[i]! + incoming[i]!;
    if (!Number.isFinite(value) || value < 0) throw new RangeError('paired-flux result not finite/nonnegative');
    result[i] = value;
  }
  return result;
}
