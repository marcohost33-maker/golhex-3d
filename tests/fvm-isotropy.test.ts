import assert from 'node:assert/strict';
import test from 'node:test';
import { applyLaplacian, type PrismGeometry } from '../src/core/fvm.js';
import { axialToCartesian, indexOf, type GridShape } from '../src/hex/grid.js';

interface Direction3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

interface ComplexResponse {
  readonly real: number;
  readonly imaginary: number;
}

interface DirectionalStats {
  readonly minResponse: number;
  readonly maxResponse: number;
  readonly spread: number;
  readonly maxDeviationFromContinuum: number;
  readonly maxOddResponse: number;
}

// The response is read at one cell whose 6+2 neighbours are all inside, so a
// 3x3x3 block gives the same bits as a larger grid (checked against 9x9x9) at
// about 1/27 of the cost.
const SHAPE: GridShape = { width: 3, height: 3, depth: 3 };
const CENTER = { q: 1, r: 1, z: 1 } as const;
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
 * Measures the complex plane-wave response of the production stencil at an
 * interior cell without implementing a second stencil in the test.
 *
 * exp(i k·x) = cos(k·x) + i sin(k·x), so two calls through applyLaplacian()
 * recover both parts of the production operator symbol at the zero-phase
 * center. The imaginary part is load-bearing: a cosine-only probe sees only
 * the even stencil component and would miss a +delta/-delta imbalance.
 */
function productionComplexFourierResponse(
  directionInput: Direction3,
  wavenumber: number,
  prism: PrismGeometry,
): ComplexResponse {
  if (!(wavenumber > 0) || !Number.isFinite(wavenumber)) {
    throw new RangeError('wavenumber must be finite and > 0');
  }
  const direction = normalise(directionInput);
  const cosineField = new Float64Array(SHAPE.width * SHAPE.height * SHAPE.depth);
  const sineField = new Float64Array(SHAPE.width * SHAPE.height * SHAPE.depth);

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
        const index = indexOf({ q, r, z }, SHAPE);
        cosineField[index] = Math.cos(phase);
        sineField[index] = Math.sin(phase);
      }
    }
  }

  const cosineLaplacian = applyLaplacian(cosineField, SHAPE, prism);
  const sineLaplacian = applyLaplacian(sineField, SHAPE, prism);
  const realLambda = cosineLaplacian[CENTER_INDEX] ?? Number.NaN;
  const imaginaryLambda = sineLaplacian[CENTER_INDEX] ?? Number.NaN;
  assert.ok(
    Number.isFinite(realLambda) && Number.isFinite(imaginaryLambda),
    'production Laplacian returned a non-finite complex Fourier response',
  );
  const k2 = wavenumber * wavenumber;
  return {
    real: -realLambda / k2,
    imaginary: -imaginaryLambda / k2,
  };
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
    productionComplexFourierResponse(direction, k, prism),
  );
  const evenResponses = responses.map(({ real }) => real);

  const minResponse = Math.min(...evenResponses);
  const maxResponse = Math.max(...evenResponses);
  return {
    minResponse,
    maxResponse,
    spread: maxResponse - minResponse,
    maxDeviationFromContinuum: Math.max(
      Math.abs(1 - minResponse),
      Math.abs(1 - maxResponse),
    ),
    maxOddResponse: Math.max(...responses.map(({ imaginary }) => Math.abs(imaginary))),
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

    assert.ok(
      fine.maxOddResponse < 1e-10,
      `production stencil has a detectable odd/first-derivative component: ${fine.maxOddResponse}`,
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

test('production interior stencil preserves the full sixfold planar symmetry class', () => {
  const prism: PrismGeometry = { edgeLength: 0.7, height: 1.3 };
  const k = 0.6 / Math.max(Math.sqrt(3) * prism.edgeLength, prism.height);

  // Do not test only lattice-aligned axes: a generic 17-degree wavevector and
  // all six D6 rotations catch coefficient drift on any one undirected axis.
  const baseAngle = 17 * Math.PI / 180;
  const responses = Array.from({ length: 6 }, (_, turn) => {
    const angle = baseAngle + turn * Math.PI / 3;
    return productionComplexFourierResponse(
      { x: Math.cos(angle), y: Math.sin(angle), z: 0 },
      k,
      prism,
    );
  });

  const reference = responses[0]!;
  for (let turn = 0; turn < responses.length; turn += 1) {
    const response = responses[turn]!;
    assert.ok(
      Math.abs(response.real - reference.real) < 1e-12,
      `D6 real-response mismatch at turn ${turn}: ${response.real} != ${reference.real}`,
    );
    assert.ok(
      Math.abs(response.imaginary) < 1e-12,
      `D6 odd response at turn ${turn}: ${response.imaginary}`,
    );
  }
});
