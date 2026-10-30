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
 * When a cap fires the step is no longer the linear discrete operator and the
 * result can depend on face order (ENG06 R37); that is observable through
 * diffusionStepPairedFluxWithDiagnostics(), and refusable with rejectDonorCaps.
 */
export function diffusionStepPairedFlux(
  field: Float64Array,
  shape: GridShape,
  parameters: DiffusionParameters,
): Float64Array {
  return diffusionStepPairedFluxWithDiagnostics(field, shape, parameters).field;
}

/** Per-step evidence of the reference's only nonlinear branch (ENG06 R37). */
export interface PairedFluxDiagnostics {
  /** Undirected faces traversed (each internal face exactly once). */
  readonly faces: number;
  /** Faces whose requested transfer exceeded the donor's remaining budget. */
  readonly cappedFaces: number;
  /** max over capped faces of (requested - applied) / requested; 0 if none. */
  readonly largestRelativeCap: number;
}

export interface PairedFluxStepResult {
  readonly field: Float64Array;
  readonly diagnostics: PairedFluxDiagnostics;
}

export interface PairedFluxOptions {
  /**
   * Fail closed instead of capping: throw a RangeError on the first face whose
   * transfer would have been capped. For studies that assume a linear operator.
   */
  readonly rejectDonorCaps?: boolean;
}

/**
 * Same arithmetic and face order as diffusionStepPairedFlux (byte-identical
 * field), plus a count of donor-budget caps. The cap branch is the reference's
 * one silent nonlinearity; R37 measured it firing at the admissible CFL edge.
 */
export function diffusionStepPairedFluxWithDiagnostics(
  field: Float64Array,
  shape: GridShape,
  parameters: DiffusionParameters,
  options: PairedFluxOptions = {},
): PairedFluxStepResult {
  const rejectDonorCaps = options.rejectDonorCaps ?? false;
  if (typeof rejectDonorCaps !== 'boolean') throw new TypeError('rejectDonorCaps must be a boolean');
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
  if (parameters.dt === 0 || parameters.diffusivity === 0) {
    return { field: field.slice(), diagnostics: { faces: 0, cappedFaces: 0, largestRelativeCap: 0 } };
  }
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
  let faces = 0;
  let cappedFaces = 0;
  let largestRelativeCap = 0;
  for (let i = 0; i < field.length; i += 1) {
    const coord = coordOf(i, shape);
    for (const neighbour of neighbors(coord, shape)) {
      const j = indexOf(neighbour, shape);
      if (j <= i) continue; // exactly one traversal of each undirected face
      faces += 1;
      const u = field[i]!;
      const v = field[j]!;
      if (u === v) continue;
      const donor = u > v ? i : j;
      const receiver = u > v ? j : i;
      const weight = neighbour.z === coord.z ? wxy : wz;
      const requested = weight * Math.abs(u - v); // finite for nonnegative finite endpoints
      if (!Number.isFinite(requested)) throw new RangeError('non-finite face transfer');
      // The admissible CFL inequality guarantees enough donor mass in exact
      // arithmetic; cap one-ULP overshoots of its rounded face sum. The cap is
      // counted, never silent (ENG06 R37).
      const budget = remaining[donor]!;
      let flux = requested;
      if (requested > budget) {
        if (rejectDonorCaps) {
          throw new RangeError(`donor cap would fire on face ${i}-${j} (rejectDonorCaps)`);
        }
        cappedFaces += 1;
        // requested > budget >= 0, so requested > 0 and the ratio is in (0, 1].
        const relative = (requested - budget) / requested;
        if (relative > largestRelativeCap) largestRelativeCap = relative;
        flux = budget;
      }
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
  return { field: result, diagnostics: { faces, cappedFaces, largestRelativeCap } };
}
