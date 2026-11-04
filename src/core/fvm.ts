import { coordOf, indexOf, neighbors, validateShape, type GridShape } from '../hex/grid.js';

export interface PrismGeometry {
  readonly edgeLength: number;
  readonly height: number;
}

export interface DiffusionParameters extends PrismGeometry {
  readonly diffusivity: number;
  readonly dt: number;
}

export interface FvmCoefficients {
  readonly lateral: number;
  readonly vertical: number;
}

function assertPositiveFinite(name: string, value: number): void {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${name} must be finite and > 0`);
}

function assertNonNegativeFinite(name: string, value: number): void {
  if (!Number.isFinite(value) || value < 0) throw new RangeError(`${name} must be finite and >= 0`);
}

function validateField(field: Float64Array, shape: GridShape): void {
  validateShape(shape);
  if (!(field instanceof Float64Array)) throw new TypeError('field must be a Float64Array');
  const expected = shape.width * shape.height * shape.depth;
  if (field.length !== expected) throw new RangeError('field length does not match shape');
  for (const value of field) {
    if (!Number.isFinite(value)) throw new RangeError('field must contain only finite values');
  }
}

export function fvmCoefficients(geometry: PrismGeometry): FvmCoefficients {
  assertPositiveFinite('edgeLength', geometry.edgeLength);
  assertPositiveFinite('height', geometry.height);
  const lateral = 2 / (9 * geometry.edgeLength ** 2);
  const vertical = 1 / geometry.height ** 2;
  // Overflowed or underflowed geometry has no representable stencil. Returning
  // Infinity/0 here used to turn the CFL bound into 0 or Infinity downstream
  // (ENG06 R28/R32), so it fails closed instead.
  if (!(Number.isFinite(lateral) && lateral > 0 && Number.isFinite(vertical) && vertical > 0)) {
    throw new RangeError('FVM coefficients are not representable as positive finite numbers');
  }
  return Object.freeze({ lateral, vertical });
}

/** 1.0 expressed in units of the smallest binary64 subnormal, 2^-1074. */
const UNITY_UNITS = 1n << 1074n;

/**
 * Exact value of a finite, non-negative binary64 number in units of 2^-1074.
 * Every finite double is an integer multiple of 2^-1074, so sums of such units
 * are exact; this is what lets the CFL predicate compare the *stored* weights
 * against 1 without a second rounding (ENG06 R34/R36).
 */
function binary64Units(value: number): bigint {
  if (!(Number.isFinite(value) && value >= 0)) throw new RangeError('binary64Units expects a finite value >= 0');
  if (value === 0) return 0n;
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value, false);
  const bits = view.getBigUint64(0, false);
  const exponentBits = (bits >> 52n) & 2047n;
  const mantissa = bits & ((1n << 52n) - 1n);
  return exponentBits === 0n ? mantissa : ((1n << 52n) | mantissa) << (exponentBits - 1n);
}

/**
 * Per-link explicit weight dt*D*c. The historical evaluation order
 * (dt*D)*c is kept whenever it is positive and finite, so ordinary inputs keep
 * their bytes. When dt*D underflows to 0 (ENG06 R29-A: the field froze) or
 * overflows, the other association orders are tried. Returns 0 only when every
 * order underflows; throws when no order is finite.
 */
function linkWeight(dt: number, diffusivity: number, coefficient: number): number {
  const historical = (dt * diffusivity) * coefficient;
  if (Number.isFinite(historical) && historical > 0) return historical;
  for (const candidate of [dt * (diffusivity * coefficient), diffusivity * (dt * coefficient)]) {
    if (Number.isFinite(candidate) && candidate > 0) return candidate;
  }
  if (historical === 0) return 0;
  throw new RangeError('explicit diffusion weight is not representable (stability bound exceeded)');
}

export interface StencilWeights {
  readonly lateral: number;
  readonly vertical: number;
}

/**
 * The single CFL/monotonicity predicate used by BOTH maxStableTimeStep() and
 * diffusionStep(): the exact sum of the stored interior-cell weights,
 * 6*w_xy + 2*w_z, must not exceed 1. Returns the weights when admissible and
 * null otherwise (non-representable weights are inadmissible).
 */
function admissibleWeights(dt: number, diffusivity: number, coefficients: FvmCoefficients): StencilWeights | null {
  let lateral: number;
  let vertical: number;
  try {
    lateral = linkWeight(dt, diffusivity, coefficients.lateral);
    vertical = linkWeight(dt, diffusivity, coefficients.vertical);
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
  if (!(lateral <= 1 && vertical <= 1)) return null;
  return 6n * binary64Units(lateral) + 2n * binary64Units(vertical) <= UNITY_UNITS
    ? { lateral, vertical }
    : null;
}

/**
 * The stored per-link weights w = dt*D*c that diffusionStep() admits for these
 * parameters (same evaluation order and exact CFL predicate), or null when the
 * step would be rejected. Audit-only export (src/replay/fvm-certificate.ts):
 * it defines the contractive reference operator T_w that a computed step is
 * certified against; it does not change any solver path.
 */
export function explicitStencilWeights(parameters: DiffusionParameters): StencilWeights | null {
  assertNonNegativeFinite('diffusivity', parameters.diffusivity);
  assertNonNegativeFinite('dt', parameters.dt);
  return admissibleWeights(parameters.dt, parameters.diffusivity, fvmCoefficients(parameters));
}

function nextDown(value: number): number {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value, false);
  view.setBigUint64(0, view.getBigUint64(0, false) - 1n, false);
  return view.getFloat64(0, false);
}

/** ULP descents allowed from the closed-form proposal (observed need: a few). */
const MAX_CFL_DESCENT_STEPS = 64;

/**
 * Largest explicit time step this module guarantees to accept, i.e. a dt for
 * which diffusionStep() never throws its stability error. Computed in a scaled
 * form so that neither the geometric coefficient sum (ENG06 R29-B), the rate
 * D*c (R32-02) nor its reciprocal (R32-01) overflow before the representable
 * answer is formed, then lowered by whole ULPs until the exact stored-weight
 * predicate holds (R33/R34/R36). Returns +Infinity when D = 0 or when the
 * true bound exceeds the binary64 range.
 */
export function maxStableTimeStep(geometry: PrismGeometry, diffusivity: number): number {
  assertNonNegativeFinite('diffusivity', diffusivity);
  const coefficients = fvmCoefficients(geometry);
  if (diffusivity === 0) return Number.POSITIVE_INFINITY;

  const lateralRate = diffusivity * coefficients.lateral;
  const verticalRate = diffusivity * coefficients.vertical;
  let proposed: number;
  if (Number.isFinite(lateralRate) && Number.isFinite(verticalRate)) {
    const maxRate = Math.max(lateralRate, verticalRate);
    // Both rates below 2^-1074: the true bound is > 2^1074/8, beyond binary64.
    if (maxRate === 0) return Number.POSITIVE_INFINITY;
    const scaledSum = 6 * (lateralRate / maxRate) + 2 * (verticalRate / maxRate);
    const inverseRate = 1 / maxRate;
    proposed = Number.isFinite(inverseRate) ? inverseRate / scaledSum : (1 / scaledSum) / maxRate;
  } else {
    const maxCoefficient = Math.max(coefficients.lateral, coefficients.vertical);
    const geometrySum = 6 * (coefficients.lateral / maxCoefficient) + 2 * (coefficients.vertical / maxCoefficient);
    proposed = ((1 / diffusivity) / maxCoefficient) / geometrySum;
  }
  if (proposed === Number.POSITIVE_INFINITY) {
    // "Infinity" promises that every finite dt passes; check the largest one.
    if (admissibleWeights(Number.MAX_VALUE, diffusivity, coefficients) !== null) return proposed;
    proposed = Number.MAX_VALUE;
  }
  if (!(Number.isFinite(proposed) && proposed >= 0)) {
    throw new RangeError('cannot determine a representable explicit stability bound');
  }

  let candidate = proposed;
  for (let step = 0; step <= MAX_CFL_DESCENT_STEPS; step += 1) {
    if (candidate === 0 || admissibleWeights(candidate, diffusivity, coefficients) !== null) return candidate;
    candidate = nextDown(candidate);
  }
  throw new RangeError('cannot determine a representable explicit stability bound');
}

/**
 * Applies the canonical finite-volume Laplacian with homogeneous no-flux
 * boundaries. Boundary faces without an in-domain neighbor contribute zero flux.
 */
export function applyLaplacian(
  field: Float64Array,
  shape: GridShape,
  geometry: PrismGeometry,
): Float64Array {
  validateField(field, shape);
  const result = laplacianOrNull(field, shape, fvmCoefficients(geometry));
  // Finite inputs can still overflow here (e.g. 1e308 - (-1e308)); never hand
  // out Infinity/NaN as a Laplacian (ENG06 R28/R30).
  if (result === null) throw new RangeError('FVM Laplacian is not representable (non-finite intermediate)');
  return result;
}

/**
 * Laplacian kernel shared by applyLaplacian() and diffusionStep(); returns null
 * on any non-finite intermediate. The summation order is the historical one,
 * so finite results are byte-identical to the original implementation. When
 * `bounds` is given, the local min/max of each cell's closed neighbourhood is
 * recorded in the same walk.
 */
function laplacianOrNull(
  field: Float64Array,
  shape: GridShape,
  coefficients: FvmCoefficients,
  bounds?: { readonly minimum: Float64Array; readonly maximum: Float64Array },
): Float64Array | null {
  const result = new Float64Array(field.length);
  for (let index = 0; index < field.length; index += 1) {
    const coord = coordOf(index, shape);
    const center = field[index] ?? 0;
    let minimum = center;
    let maximum = center;
    let value = 0;
    for (const neighbor of neighbors(coord, shape)) {
      const neighborValue = field[indexOf(neighbor, shape)] ?? 0;
      if (neighborValue < minimum) minimum = neighborValue;
      if (neighborValue > maximum) maximum = neighborValue;
      const coefficient = neighbor.z === coord.z ? coefficients.lateral : coefficients.vertical;
      value += coefficient * (neighborValue - center);
    }
    if (!Number.isFinite(value)) return null;
    result[index] = value;
    if (bounds) {
      bounds.minimum[index] = minimum;
      bounds.maximum[index] = maximum;
    }
  }
  return result;
}

/**
 * Convex form of one accepted explicit step at a single cell:
 * (1 - sum w) u_i + sum w u_j, clamped to the closed-neighbourhood hull.
 * Used only when the difference form is non-finite or leaves the hull by
 * rounding. The admissibility predicate guarantees sum w <= 1 exactly, so the
 * exact result lies inside the hull and the clamp only removes rounding.
 */
function convexCellUpdate(index: number, field: Float64Array, shape: GridShape, weights: StencilWeights): number {
  const coord = coordOf(index, shape);
  const center = field[index] ?? 0;
  let minimum = center;
  let maximum = center;
  let neighbourWeight = 0;
  let weightedSum = 0;
  for (const neighbour of neighbors(coord, shape)) {
    const value = field[indexOf(neighbour, shape)] ?? 0;
    if (value < minimum) minimum = value;
    if (value > maximum) maximum = value;
    const weight = neighbour.z === coord.z ? weights.lateral : weights.vertical;
    neighbourWeight += weight;
    weightedSum += weight * value;
  }
  const convex = Math.max(0, 1 - neighbourWeight) * center + weightedSum;
  if (!Number.isFinite(convex)) throw new RangeError('non-finite diffusion result');
  return convex < minimum ? minimum : convex > maximum ? maximum : convex;
}

/**
 * Performs one explicit forward-Euler diffusion step. The documented global
 * interior-cell stability bound is enforced before any state is advanced:
 * dt must not exceed maxStableTimeStep() (no tolerance, ENG06 R28) and the
 * exact sum of the stored interior weights must be <= 1 (ENG06 R34/R36).
 *
 * Every accepted step satisfies the local discrete maximum principle: each
 * output cell lies in [min, max] of its input closed neighbourhood, so a
 * non-negative field stays non-negative. The historical difference form is
 * used whenever it is finite and inside that hull (byte-identical results);
 * otherwise the cell is recomputed in convex form (rounding guard, can move
 * total mass by a few ULPs).
 */
export function diffusionStep(
  field: Float64Array,
  shape: GridShape,
  parameters: DiffusionParameters,
): Float64Array {
  validateField(field, shape);
  assertNonNegativeFinite('diffusivity', parameters.diffusivity);
  assertNonNegativeFinite('dt', parameters.dt);

  const maxDt = maxStableTimeStep(parameters, parameters.diffusivity);
  // No absolute epsilon: Number.EPSILON*8*max(1, maxDt) admitted thousands of
  // times the bound once maxDt << 1 (ENG06 R28). The negated form also rejects NaN.
  if (!(parameters.dt <= maxDt)) {
    throw new RangeError(`dt exceeds explicit diffusion stability bound: ${parameters.dt} > ${maxDt}`);
  }
  if (parameters.diffusivity === 0 || parameters.dt === 0) return field.slice();

  const coefficients = fvmCoefficients(parameters);
  const weights = admissibleWeights(parameters.dt, parameters.diffusivity, coefficients);
  if (weights === null) {
    throw new RangeError(`explicit diffusion weights exceed the stability bound at dt=${parameters.dt}`);
  }

  const result = new Float64Array(field.length);
  const scale = parameters.dt * parameters.diffusivity;
  if (Number.isFinite(scale) && scale > 0) {
    const bounds = { minimum: new Float64Array(field.length), maximum: new Float64Array(field.length) };
    const laplacian = laplacianOrNull(field, shape, coefficients, bounds);
    if (laplacian !== null) {
      for (let index = 0; index < field.length; index += 1) {
        const next = (field[index] ?? 0) + scale * (laplacian[index] ?? 0);
        result[index] = next >= (bounds.minimum[index] ?? 0) && next <= (bounds.maximum[index] ?? 0)
          ? next
          : convexCellUpdate(index, field, shape, weights);
      }
      return result;
    }
  }

  // dt*D under-/overflowed (ENG06 R29-A) or the Laplacian intermediate
  // overflowed (R30): apply the representable per-link weights directly.
  for (let index = 0; index < field.length; index += 1) {
    const coord = coordOf(index, shape);
    const center = field[index] ?? 0;
    let minimum = center;
    let maximum = center;
    let next = center;
    for (const neighbor of neighbors(coord, shape)) {
      const neighborValue = field[indexOf(neighbor, shape)] ?? 0;
      if (neighborValue < minimum) minimum = neighborValue;
      if (neighborValue > maximum) maximum = neighborValue;
      next += (neighbor.z === coord.z ? weights.lateral : weights.vertical) * (neighborValue - center);
    }
    result[index] = next >= minimum && next <= maximum ? next : convexCellUpdate(index, field, shape, weights);
  }
  return result;
}
