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
  return Object.freeze({
    lateral: 2 / (9 * geometry.edgeLength ** 2),
    vertical: 1 / geometry.height ** 2,
  });
}

export function maxStableTimeStep(geometry: PrismGeometry, diffusivity: number): number {
  assertNonNegativeFinite('diffusivity', diffusivity);
  if (diffusivity === 0) return Number.POSITIVE_INFINITY;
  const coefficients = fvmCoefficients(geometry);
  return 1 / (diffusivity * (6 * coefficients.lateral + 2 * coefficients.vertical));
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
  const coefficients = fvmCoefficients(geometry);
  const result = new Float64Array(field.length);

  for (let index = 0; index < field.length; index += 1) {
    const coord = coordOf(index, shape);
    const center = field[index] ?? 0;
    let value = 0;
    for (const neighbor of neighbors(coord, shape)) {
      const neighborValue = field[indexOf(neighbor, shape)] ?? 0;
      const coefficient = neighbor.z === coord.z ? coefficients.lateral : coefficients.vertical;
      value += coefficient * (neighborValue - center);
    }
    result[index] = value;
  }

  return result;
}

/**
 * Performs one explicit forward-Euler diffusion step. The documented global
 * interior-cell stability bound is enforced before any state is advanced.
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
  const tolerance = Number.EPSILON * 8 * Math.max(1, maxDt);
  if (parameters.dt - maxDt > tolerance) {
    throw new RangeError(`dt exceeds explicit diffusion stability bound: ${parameters.dt} > ${maxDt}`);
  }
  if (parameters.diffusivity === 0 || parameters.dt === 0) return field.slice();

  const laplacian = applyLaplacian(field, shape, parameters);
  const result = new Float64Array(field.length);
  const scale = parameters.dt * parameters.diffusivity;
  for (let index = 0; index < field.length; index += 1) {
    result[index] = (field[index] ?? 0) + scale * (laplacian[index] ?? 0);
  }
  return result;
}
