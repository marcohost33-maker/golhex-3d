import assert from 'node:assert/strict';
import test from 'node:test';
import { axialToCartesian, indexOf, neighbors, type GridShape } from '../src/hex/grid.js';
import { applyLaplacian, diffusionStep, fvmCoefficients, maxStableTimeStep } from '../src/core/fvm.js';

const geometry = { edgeLength: 1, height: 1 } as const;

function dot(left: Float64Array, right: Float64Array): number {
  assert.equal(left.length, right.length);
  let sum = 0;
  for (let index = 0; index < left.length; index += 1) {
    sum += (left[index] ?? 0) * (right[index] ?? 0);
  }
  return sum;
}

function l2Distance(left: Float64Array, right: Float64Array): number {
  let sum = 0;
  for (let index = 0; index < left.length; index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    sum += difference * difference;
  }
  return Math.sqrt(sum / left.length);
}

test('FVM coefficients and explicit stability bound match the specification', () => {
  const coefficients = fvmCoefficients(geometry);
  assert.ok(Math.abs(coefficients.lateral - 2 / 9) < 1e-15);
  assert.equal(coefficients.vertical, 1);
  assert.ok(Math.abs(maxStableTimeStep(geometry, 1) - 0.3) < 1e-15);
});

test('stability bound fails closed', () => {
  const shape: GridShape = { width: 2, height: 2, depth: 2 };
  const field = new Float64Array(8);
  assert.doesNotThrow(() => diffusionStep(field, shape, { ...geometry, diffusivity: 1, dt: 0.3 }));
  assert.throws(
    () => diffusionStep(field, shape, { ...geometry, diffusivity: 1, dt: 0.300001 }),
    /stability bound/,
  );
});

test('constant field is a null mode under no-flux boundaries', () => {
  const shape: GridShape = { width: 4, height: 4, depth: 3 };
  const field = new Float64Array(shape.width * shape.height * shape.depth).fill(7.25);
  const next = diffusionStep(field, shape, { ...geometry, diffusivity: 0.75, dt: 0.1 });
  assert.deepEqual([...next], [...field]);
});

test('one explicit step conserves total mass to floating-point tolerance', () => {
  const shape: GridShape = { width: 5, height: 4, depth: 3 };
  const field = Float64Array.from({ length: shape.width * shape.height * shape.depth }, (_, i) =>
    Math.sin(i * 0.37) + 2,
  );
  const before = field.reduce((sum, value) => sum + value, 0);
  const next = diffusionStep(field, shape, { ...geometry, diffusivity: 0.8, dt: 0.2 });
  const after = next.reduce((sum, value) => sum + value, 0);
  assert.ok(Math.abs(after - before) < 1e-12, `${after} != ${before}`);
});

test('no-flux boundary operator is conservative, self-adjoint and negative semidefinite', () => {
  const shape: GridShape = { width: 5, height: 4, depth: 3 };
  const prism = { edgeLength: 0.7, height: 1.3 } as const;
  const length = shape.width * shape.height * shape.depth;
  const u = Float64Array.from({ length }, (_, i) =>
    Math.sin(i * 0.37) + 0.31 * Math.cos(i * 0.11),
  );
  const v = Float64Array.from({ length }, (_, i) =>
    Math.cos(i * 0.23) - 0.17 * Math.sin(i * 0.41),
  );

  const lu = applyLaplacian(u, shape, prism);
  const lv = applyLaplacian(v, shape, prism);

  // Homogeneous no-flux boundaries must not create or destroy total mass.
  const rowSumAction = lu.reduce((sum, value) => sum + value, 0);
  assert.ok(Math.abs(rowSumAction) < 1e-12, `sum(Lu)=${rowSumAction}`);

  // The finite-volume graph Laplacian with reciprocal face fluxes is symmetric:
  // <u,Lv> == <Lu,v>. This is a boundary-inclusive property, unlike the bulk
  // plane-wave isotropy test.
  const left = dot(u, lv);
  const right = dot(lu, v);
  const symmetryScale = Math.max(1, Math.abs(left), Math.abs(right));
  assert.ok(
    Math.abs(left - right) <= 1e-12 * symmetryScale,
    `self-adjointness mismatch: <u,Lv>=${left}, <Lu,v>=${right}`,
  );

  // Diffusion must dissipate the discrete L2 energy: <u,Lu> <= 0.
  const energy = dot(u, lu);
  assert.ok(energy <= 1e-12, `expected non-positive discrete energy, got ${energy}`);
});

test('impulse response respects lateral and vertical symmetry classes', () => {
  const shape: GridShape = { width: 5, height: 5, depth: 3 };
  const centerCoord = { q: 2, r: 2, z: 1 } as const;
  const field = new Float64Array(shape.width * shape.height * shape.depth);
  field[indexOf(centerCoord, shape)] = 1;
  const next = diffusionStep(field, shape, { ...geometry, diffusivity: 1, dt: 0.1 });

  const lateral: number[] = [];
  const vertical: number[] = [];
  for (const neighbor of neighbors(centerCoord, shape)) {
    const value = next[indexOf(neighbor, shape)] ?? Number.NaN;
    (neighbor.z === centerCoord.z ? lateral : vertical).push(value);
  }
  assert.equal(lateral.length, 6);
  assert.equal(vertical.length, 2);
  for (const value of lateral) assert.ok(Math.abs(value - lateral[0]!) < 1e-15);
  for (const value of vertical) assert.ok(Math.abs(value - vertical[0]!) < 1e-15);
  assert.ok(Math.abs(lateral[0]! - 0.1 * (2 / 9)) < 1e-15);
  assert.ok(Math.abs(vertical[0]! - 0.1) < 1e-15);
});

test('laplacian is exact on x^2 + y^2 + z^2 at an interior cell', () => {
  const shape: GridShape = { width: 5, height: 5, depth: 5 };
  const field = new Float64Array(shape.width * shape.height * shape.depth);
  for (let z = 0; z < shape.depth; z += 1) {
    for (let r = 0; r < shape.height; r += 1) {
      for (let q = 0; q < shape.width; q += 1) {
        const [x, y] = axialToCartesian(q, r, geometry.edgeLength);
        field[indexOf({ q, r, z }, shape)] = x * x + y * y + (z * geometry.height) ** 2;
      }
    }
  }
  const laplacian = applyLaplacian(field, shape, geometry);
  const center = laplacian[indexOf({ q: 2, r: 2, z: 2 }, shape)] ?? Number.NaN;
  assert.ok(Math.abs(center - 6) < 1e-12, `expected 6, got ${center}`);
});

test('forward Euler shows first-order temporal convergence', () => {
  const shape: GridShape = { width: 4, height: 4, depth: 3 };
  const initial = Float64Array.from({ length: shape.width * shape.height * shape.depth }, (_, i) =>
    Math.sin(i * 0.31) + 0.2 * Math.cos(i * 0.17),
  );
  const integrate = (steps: number): Float64Array => {
    let state: Float64Array = initial.slice();
    const dt = 0.2 / steps;
    for (let step = 0; step < steps; step += 1) {
      state = diffusionStep(state, shape, { ...geometry, diffusivity: 0.5, dt });
    }
    return state;
  };

  const coarse = integrate(8);
  const medium = integrate(16);
  const fine = integrate(32);
  const ratio = l2Distance(coarse, medium) / l2Distance(medium, fine);
  assert.ok(ratio > 1.8 && ratio < 2.2, `expected first-order ratio near 2, got ${ratio}`);
});

test('zero diffusivity is an exact no-op and invalid inputs fail closed', () => {
  const shape: GridShape = { width: 1, height: 1, depth: 1 };
  const field = Float64Array.of(3);
  assert.deepEqual([...diffusionStep(field, shape, { ...geometry, diffusivity: 0, dt: 10 })], [3]);
  assert.throws(() => applyLaplacian(Float64Array.of(Number.NaN), shape, geometry), /finite values/);
  assert.throws(() => diffusionStep(field, shape, { ...geometry, diffusivity: -1, dt: 0.1 }), RangeError);
  assert.throws(
    () => diffusionStep(field, shape, { edgeLength: 0, height: 1, diffusivity: 0, dt: 1 }),
    RangeError,
  );
});
