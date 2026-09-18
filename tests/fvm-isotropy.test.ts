import assert from 'node:assert/strict';
import test from 'node:test';
import { applyLaplacian, type PrismGeometry } from '../src/core/fvm.js';
import { axialToCartesian, indexOf, type GridShape } from '../src/hex/grid.js';

interface Direction3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

interface DirectionalStats {
  readonly minResponse: number;
  readonly maxResponse: number;
  readonly spread: number;
  readonly maxDeviationFromContinuum: number;
}

const SHAPE: GridShape = { width: 9, height: 9, depth: 9 };
const CENTER = { q: 4, r: 4, z: 4 } as const;
const CENTER_INDEX = indexOf(CENTER, SHAPE);

function normalise(direction: Direction3): Direction3 {
  const norm = Math.hypot(direction.x, direction.y, direction.z);
  if (!(norm > 0) || !Number.isFinite(norm)) {
    throw new RangeError('direction must have a finite non-zero norm');
  }
  return {
    x: direction.x / norm,
    y: direction.y / norm,
    z: direction.z / norm,
  };
}

function fibonacciSphere(count: number): readonly Direction3[] {
  if (!Number.isInteger(count) || count < 8) throw new RangeError('count must be an integer >= 8');
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const out: Direction3[] = [];

  const seeded: readonly Direction3[] = [
    { x: 1, y: 0, z: 0 },
    { x: 0, y: 1, z: 0 },
    { x: 0, y: 0, z: 1 },
    { x: 1, y: 0, z: 1 },
    { x: Math.sqrt(3), y: 1, z: 0 },
  ];
  out.push(...seeded.map(normalise));

  for (let i = 0; i < count; i += 1) {
    const z = 1 - (2 * (i + 0.5)) / count;
    const radial = Math.sqrt(Math.max(0, 1 - z * z));
    const theta = goldenAngle * i;
    out.push({
      x: radial * Math.cos(theta),
      y: radial * Math.sin(theta),
      z,
    });
  }
  return out;
}

/**
 * Measures the production stencil's plane-wave response at an interior cell.
 *
 * For a translation-invariant Laplacian, cos(k·x) is an eigenmode and
 * L_h cos(k·x) = lambda_h(k) cos(k·x). The center is chosen as phase zero,
 * so its field value is exactly one and the returned center Laplacian is
 * lambda_h(k).
 *
 * This deliberately exercises applyLaplacian(), neighbors()/indexing through
 * that production path, and axialToCartesian(). The test therefore fails if
 * the implementation drifts away from the geometry being analysed.
 */
function productionFourierResponse(
  directionInput: Direction3,
  wavenumber: number,
  prism: PrismGeometry,
): number {
  if (!(wavenumber > 0) || !Number.isFinite(wavenumber)) {
    throw new RangeError('wavenumber must be finite and > 0');
  }
  const direction = normalise(directionInput);
  const field = new Float64Array(SHAPE.width * SHAPE.height * SHAPE.depth);

  for (let z = 0; z < SHAPE.depth; z += 1) {
    for (let r = 0; r < SHAPE.height; r += 1) {
      for (let q = 0; q < SHAPE.width; q += 1) {
        const [x, y] = axialToCartesian(
          q - CENTER.q,
          r - CENTER.r,
          prism.edgeLength,
        );
        const zz = (z - CENTER.z) * prism.height;
        const phase = wavenumber * (
          direction.x * x +
          direction.y * y +
          direction.z * zz
        );
        field[indexOf({ q, r, z }, SHAPE)] = Math.cos(phase);
      }
    }
  }

  const laplacian = applyLaplacian(field, SHAPE, prism);
  const lambda = laplacian[CENTER_INDEX] ?? Number.NaN;
  assert.ok(Number.isFinite(lambda), 'production Laplacian returned a non-finite Fourier response');
  return -lambda / (wavenumber * wavenumber);
}

function directionalStats(
  dimensionlessWavenumber: number,
  prism: PrismGeometry,
): DirectionalStats {
  // Scale k by the largest physical cell spacing so the comparison remains
  // meaningful for non-unit/aspect-ratio prisms.
  // edgeLength is the hex side/radius, not the lateral center spacing.
  // axialToCartesian() gives |d_xy| = sqrt(3)*a; compare aspect ratios at
  // the same dimensionless maximum neighbour phase scale.
  const physicalScale = Math.max(Math.sqrt(3) * prism.edgeLength, prism.height);
  const k = dimensionlessWavenumber / physicalScale;
  const responses = fibonacciSphere(512).map((direction) =>
    productionFourierResponse(direction, k, prism),
  );

  const minResponse = Math.min(...responses);
  const maxResponse = Math.max(...responses);
  return {
    minResponse,
    maxResponse,
    spread: maxResponse - minResponse,
    maxDeviationFromContinuum: Math.max(
      Math.abs(1 - minResponse),
      Math.abs(1 - maxResponse),
    ),
  };
}

for (const prism of [
  { edgeLength: 1, height: 1 },
  { edgeLength: 0.7, height: 1.3 },
] satisfies readonly PrismGeometry[]) {
  test(`production FVM is asymptotically isotropic for a=${prism.edgeLength}, h=${prism.height}`, () => {
    const fine = directionalStats(0.1, prism);
    const coarse = directionalStats(0.2, prism);

    // Finite-k anisotropy must remain measurable: the claim is asymptotic,
    // not exact rotational invariance at finite resolution.
    assert.ok(fine.spread > 1e-6, 'finite-k anisotropy should remain measurable');
    assert.ok(
      fine.spread < 1.5e-3,
      `low-k directional spread too large: ${fine.spread}`,
    );
    assert.ok(
      fine.maxDeviationFromContinuum < 2e-3,
      `low-k dispersion error too large: ${fine.maxDeviationFromContinuum}`,
    );

    const spreadRatio = coarse.spread / fine.spread;
    assert.ok(
      spreadRatio > 3.7 && spreadRatio < 4.3,
      `expected O(k^2) anisotropy decay, coarse/fine spread ratio=${spreadRatio}`,
    );

    const dispersionRatio =
      coarse.maxDeviationFromContinuum / fine.maxDeviationFromContinuum;
    assert.ok(
      dispersionRatio > 3.7 && dispersionRatio < 4.3,
      `expected O(k^2) dispersion decay, coarse/fine ratio=${dispersionRatio}`,
    );
  });
}

test('production stencil preserves the sixfold planar symmetry class', () => {
  const prism: PrismGeometry = { edgeLength: 0.7, height: 1.3 };
  const k = 0.6 / Math.max(prism.edgeLength, prism.height);
  const angle0 = productionFourierResponse({ x: 1, y: 0, z: 0 }, k, prism);
  const angle60 = productionFourierResponse(
    { x: 0.5, y: 0.5 * Math.sqrt(3), z: 0 },
    k,
    prism,
  );
  assert.ok(Math.abs(angle0 - angle60) < 1e-12, `${angle0} != ${angle60}`);
});
