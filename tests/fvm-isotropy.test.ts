import assert from 'node:assert/strict';
import test from 'node:test';
import { fvmCoefficients, type PrismGeometry } from '../src/core/fvm.js';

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

const geometry: PrismGeometry = { edgeLength: 1, height: 1 };
const SQRT3 = Math.sqrt(3);

function fourierSymbol(
  kx: number,
  ky: number,
  kz: number,
  prism: PrismGeometry,
): number {
  const { lateral, vertical } = fvmCoefficients(prism);
  const a = prism.edgeLength;
  const h = prism.height;

  // Three unique planar neighbour vectors; the opposite vectors are folded
  // into the factor 2*cos(k·d). These are the centre-to-centre offsets implied
  // by axialToCartesian() for a pointy-top hex grid.
  const planar: readonly (readonly [number, number])[] = [
    [SQRT3 * a, 0],
    [0.5 * SQRT3 * a, -1.5 * a],
    [-0.5 * SQRT3 * a, -1.5 * a],
  ];

  let lambda = 0;
  for (const [dx, dy] of planar) {
    lambda += 2 * lateral * (Math.cos(kx * dx + ky * dy) - 1);
  }
  lambda += 2 * vertical * (Math.cos(kz * h) - 1);
  return lambda;
}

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

  // Include exact diagnostic directions in addition to the quasi-uniform sweep.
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

function directionalStats(wavenumber: number, prism: PrismGeometry): DirectionalStats {
  if (!(wavenumber > 0) || !Number.isFinite(wavenumber)) {
    throw new RangeError('wavenumber must be finite and > 0');
  }

  const responses = fibonacciSphere(512).map((direction) => {
    const lambda = fourierSymbol(
      wavenumber * direction.x,
      wavenumber * direction.y,
      wavenumber * direction.z,
      prism,
    );
    // Continuum Laplacian plane-wave eigenvalue is -|k|^2. A response of 1
    // therefore means exact agreement with the continuum symbol at this k.
    return -lambda / (wavenumber * wavenumber);
  });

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

test('hex-prism FVM is asymptotically isotropic in the low-wavenumber limit', () => {
  const fine = directionalStats(0.1, geometry);
  const coarse = directionalStats(0.2, geometry);

  // This is deliberately NOT a claim of exact finite-k isotropy. At k=0.1 the
  // canonical a=h=1 stencil has a small but measurable directional spread.
  // The gate protects the stronger and mathematically appropriate statement:
  // the directional error collapses quadratically as k -> 0.
  assert.ok(fine.spread > 1e-5, 'finite-k anisotropy should remain measurable');
  assert.ok(fine.spread < 1.5e-3, `low-k directional spread too large: ${fine.spread}`);
  assert.ok(
    fine.maxDeviationFromContinuum < 2e-3,
    `low-k dispersion error too large: ${fine.maxDeviationFromContinuum}`,
  );

  const spreadRatio = coarse.spread / fine.spread;
  assert.ok(
    spreadRatio > 3.8 && spreadRatio < 4.2,
    `expected O(k^2) anisotropy decay, coarse/fine spread ratio=${spreadRatio}`,
  );

  const dispersionRatio = coarse.maxDeviationFromContinuum / fine.maxDeviationFromContinuum;
  assert.ok(
    dispersionRatio > 3.8 && dispersionRatio < 4.2,
    `expected O(k^2) dispersion decay, coarse/fine ratio=${dispersionRatio}`,
  );
});

test('Fourier symbol preserves the sixfold planar symmetry class', () => {
  const k = 0.6;
  const angle0 = -fourierSymbol(k, 0, 0, geometry);
  const angle60 = -fourierSymbol(0.5 * k, 0.5 * SQRT3 * k, 0, geometry);
  assert.ok(Math.abs(angle0 - angle60) < 1e-14, `${angle0} != ${angle60}`);
});
