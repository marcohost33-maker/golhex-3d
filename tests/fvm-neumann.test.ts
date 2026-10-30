import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { applyLaplacian, fvmCoefficients, maxStableTimeStep, type PrismGeometry } from '../src/core/fvm.js';
import { indexOf, type GridShape } from '../src/hex/grid.js';
import {
  assembleOperatorMatrix,
  shortDiagonalEvenSectorMatrix,
  symmetricEigenvalues,
  verticalNeumannEigenvalues,
} from '../src/validation/fvm-spectral.js';

// Issue #23: no-flux (Neumann) boundary V&V of the production FVM operator.
// The numbers in evidence/fvm-neumann-v1.json come from an independent numpy
// re-implementation (research/fvm_neumann_oracle.py). These gates recompute the
// same quantities through applyLaplacian() and compare (R2, ADR-001).

interface MatrixOracleRow {
  readonly shape: GridShape;
  readonly geometry: PrismGeometry;
  readonly nullity: number;
  readonly eigenvaluesAscending: readonly number[];
}

interface LateralRow {
  readonly n: number;
  readonly lambda10Pair: readonly [number, number];
  readonly lambda11: number;
  readonly truncation11Max: { readonly boundary: number; readonly interiorRing2: number | null };
}

interface Evidence {
  readonly schema: string;
  readonly generatorSha256: string;
  readonly spectralRadius: { readonly lateralSymbolMaxOverCxy: number };
  readonly matrixOracle: readonly MatrixOracleRow[];
  readonly kronecker: readonly { readonly shape: GridShape; readonly geometry: PrismGeometry }[];
  readonly lateralRefinement: {
    readonly lame10: number;
    readonly lame11: number;
    readonly referenceSelfCheck: {
      readonly maxAbsNormalDerivativeOnEdgesAndShortDiagonal: number;
      readonly maxRelativeHelmholtzResidual: number;
    };
    readonly rows: readonly LateralRow[];
    readonly modeDependence: { readonly leadingCoefficientSpread: number; readonly verdict: string };
  };
}

const evidence = JSON.parse(
  readFileSync(resolve(process.cwd(), 'evidence/fvm-neumann-v1.json'), 'utf8'),
) as Evidence;
const oracleSource = readFileSync(resolve(process.cwd(), 'research/fvm_neumann_oracle.py'));

const LAME_UNIT = (16 * Math.PI ** 2) / 9; // equilateral triangle, side 1
const LAME_10 = LAME_UNIT;
const LAME_11 = 3 * LAME_UNIT;

function maxAbs(values: ArrayLike<number>): number {
  let out = 0;
  for (let i = 0; i < values.length; i += 1) out = Math.max(out, Math.abs(values[i] ?? 0));
  return out;
}

function observedOrder(coarseError: number, fineError: number, refinement = 2): number {
  return Math.log(Math.abs(coarseError) / Math.abs(fineError)) / Math.log(refinement);
}

/** Lateral layer that discretises the 60-degree rhombus of side 1 with N cells per side. */
function rhombusGeometry(nSide: number): PrismGeometry {
  const spacing = 1 / nSide; // centre distance d = sqrt(3) a
  return { edgeLength: spacing / Math.sqrt(3), height: 1 };
}

/** Closed-form (1,1) Lame mode, sampled at area-equivalent cell centres. */
function sampledLame11(nSide: number): Float64Array {
  const d = 1 / nSide;
  const kappa = (4 * Math.PI) / Math.sqrt(3);
  const shape: GridShape = { width: nSide, height: nSide, depth: 1 };
  const field = new Float64Array(nSide * nSide);
  for (let r = 0; r < nSide; r += 1) {
    for (let q = 0; q < nSide; q += 1) {
      const x = d * (q + 0.5 + (r + 0.5) / 2);
      const y = d * (Math.sqrt(3) / 2) * (r + 0.5);
      let value = 0;
      for (const theta of [Math.PI / 2, (7 * Math.PI) / 6, (11 * Math.PI) / 6]) {
        value += Math.cos(kappa * (x * Math.cos(theta) + y * Math.sin(theta)));
      }
      field[indexOf({ q, r, z: 0 }, shape)] = value;
    }
  }
  return field;
}

test('evidence artifact is the expected independent-oracle schema', () => {
  assert.equal(evidence.schema, 'golhex-3d-fvm-neumann-evidence-v1');
  // Stale-evidence guard: editing the oracle without regenerating the JSON fails here.
  assert.equal(
    createHash('sha256').update(oracleSource).digest('hex'),
    evidence.generatorSha256,
    'evidence/fvm-neumann-v1.json was not regenerated from the current oracle',
  );
  assert.ok(Math.abs(evidence.lateralRefinement.lame10 - LAME_10) < 1e-12);
  assert.ok(Math.abs(evidence.lateralRefinement.lame11 - LAME_11) < 1e-12);
  // The closed-form reference was checked, not assumed: zero normal derivative
  // on all mirror edges and -Laplace(phi) = lambda phi (finite-difference noise only).
  const check = evidence.lateralRefinement.referenceSelfCheck;
  assert.ok(check.maxAbsNormalDerivativeOnEdgesAndShortDiagonal < 1e-8);
  assert.ok(check.maxRelativeHelmholtzResidual < 1e-6);
});

test('stage 1: materialised production operator matches the independent spectrum', () => {
  for (const row of evidence.matrixOracle) {
    const n = row.shape.width * row.shape.height * row.shape.depth;
    const matrix = assembleOperatorMatrix(row.shape, row.geometry);

    let rowSumMax = 0;
    for (let i = 0; i < n; i += 1) {
      let sum = 0;
      for (let j = 0; j < n; j += 1) {
        assert.equal(matrix[i * n + j], matrix[j * n + i], `asymmetric entry (${i},${j})`);
        sum += matrix[i * n + j] ?? 0;
      }
      rowSumMax = Math.max(rowSumMax, Math.abs(sum));
    }
    assert.ok(rowSumMax < 1e-13, `no-flux rows must sum to zero, got ${rowSumMax}`);

    const eigenvalues = symmetricEigenvalues(matrix, n);
    const scale = maxAbs(eigenvalues);
    const tolerance = 1e-10 * scale;
    assert.equal(eigenvalues.length, row.eigenvaluesAscending.length);
    for (let k = 0; k < n; k += 1) {
      const expected = row.eigenvaluesAscending[k] ?? Number.NaN;
      assert.ok(
        Math.abs((eigenvalues[k] ?? Number.NaN) - expected) <= tolerance,
        `eigenvalue ${k}: TS ${eigenvalues[k]} vs numpy ${expected}`,
      );
    }

    const nullity = eigenvalues.filter((value) => Math.abs(value) <= tolerance).length;
    assert.equal(nullity, 1, 'connected no-flux domain must have exactly one constant null mode');
    assert.equal(row.nullity, 1);
    assert.ok((eigenvalues[n - 1] ?? 1) <= tolerance, `positive eigenvalue ${eigenvalues[n - 1]}`);

    // The documented explicit bound (derived for interior cells) must also be
    // stable on the boundary-inclusive operator: 1 + dt*D*lambda_min >= -1.
    const diffusivity = 1;
    const dtMax = maxStableTimeStep(row.geometry, diffusivity);
    const amplification = 1 + dtMax * diffusivity * (eigenvalues[0] ?? 0);
    assert.ok(amplification >= -1, `forward Euler unstable at dtMax: ${amplification}`);
  }
});

test('stage 2: spectrum separates exactly into lateral plus closed-form vertical Neumann modes', () => {
  for (const row of evidence.kronecker) {
    const { shape, geometry } = row;
    const n = shape.width * shape.height * shape.depth;
    const full = symmetricEigenvalues(assembleOperatorMatrix(shape, geometry), n);
    const lateralShape: GridShape = { ...shape, depth: 1 };
    const lateral = symmetricEigenvalues(
      assembleOperatorMatrix(lateralShape, geometry),
      shape.width * shape.height,
    );
    const vertical = verticalNeumannEigenvalues(shape.depth, geometry.height);
    const combined = Float64Array.from(
      Array.from(lateral).flatMap((l) => Array.from(vertical).map((v) => l + v)),
    ).sort();
    const scale = maxAbs(full);
    for (let k = 0; k < n; k += 1) {
      assert.ok(
        Math.abs((full[k] ?? 0) - (combined[k] ?? 0)) <= 1e-10 * scale,
        `separability mismatch at ${k}: ${full[k]} vs ${combined[k]} (a=${geometry.edgeLength}, h=${geometry.height})`,
      );
    }
  }
});

test('stage 2: vertical cosine modes are exact eigenvectors at every cell, boundary included', () => {
  for (const geometry of [{ edgeLength: 1, height: 1 }, { edgeLength: 0.7, height: 1.3 }]) {
    const shape: GridShape = { width: 4, height: 3, depth: 6 };
    const lambdas = verticalNeumannEigenvalues(shape.depth, geometry.height);
    for (let m = 0; m < shape.depth; m += 1) {
      const field = new Float64Array(shape.width * shape.height * shape.depth);
      for (let z = 0; z < shape.depth; z += 1) {
        for (let r = 0; r < shape.height; r += 1) {
          for (let q = 0; q < shape.width; q += 1) {
            field[indexOf({ q, r, z }, shape)] = Math.cos((Math.PI * m * (z + 0.5)) / shape.depth);
          }
        }
      }
      const image = applyLaplacian(field, shape, geometry);
      for (let i = 0; i < field.length; i += 1) {
        const expected = (lambdas[m] ?? 0) * (field[i] ?? 0);
        assert.ok(Math.abs((image[i] ?? 0) - expected) < 1e-12, `mode ${m}, cell ${i}`);
      }
    }
  }
});

test('stage 3: vertical no-flux refinement converges at second order to the continuum', () => {
  // Production operator on a 1x1xD column of fixed length 1; Rayleigh quotient of
  // the first cosine mode against the continuum Neumann eigenvalue pi^2.
  const errors: number[] = [];
  for (const depth of [4, 8, 16, 32, 64]) {
    const geometry = { edgeLength: 1, height: 1 / depth };
    const shape: GridShape = { width: 1, height: 1, depth };
    const mode = Float64Array.from({ length: depth }, (_, z) => Math.cos((Math.PI * (z + 0.5)) / depth));
    const image = applyLaplacian(mode, shape, geometry);
    let numerator = 0;
    let denominator = 0;
    for (let z = 0; z < depth; z += 1) {
      numerator += (mode[z] ?? 0) * (image[z] ?? 0);
      denominator += (mode[z] ?? 0) ** 2;
    }
    errors.push((-numerator / denominator - Math.PI ** 2) / Math.PI ** 2);
  }
  for (let k = 1; k < errors.length; k += 1) {
    const order = observedOrder(errors[k - 1] ?? 0, errors[k] ?? 0);
    assert.ok(order > 1.95 && order < 2.05, `vertical observed order ${order}`);
  }
});

test('stage 3: lateral no-flux eigenvalues converge to Lame values at observed first order', () => {
  const rows = new Map(evidence.lateralRefinement.rows.map((row) => [row.n, row]));
  const measured: { n: number; lambda10: number; lambda10b: number; lambda11: number }[] = [];
  for (const nSide of [4, 8, 16]) {
    const { matrix, size } = shortDiagonalEvenSectorMatrix(nSide, rhombusGeometry(nSide));
    const values = Array.from(symmetricEigenvalues(matrix, size)).map((v) => -v).sort((a, b) => a - b);
    assert.ok(Math.abs(values[0] ?? 1) < 1e-10, 'sector must contain the constant null mode');
    const entry = { n: nSide, lambda10: values[1] ?? 0, lambda10b: values[2] ?? 0, lambda11: values[3] ?? 0 };
    measured.push(entry);

    const reference = rows.get(nSide);
    assert.ok(reference, `missing evidence row for N=${nSide}`);
    for (const [actual, expected] of [
      [entry.lambda10, reference.lambda10Pair[0]],
      [entry.lambda10b, reference.lambda10Pair[1]],
      [entry.lambda11, reference.lambda11],
    ] as const) {
      assert.ok(Math.abs(actual - expected) <= 1e-9 * expected, `N=${nSide}: TS ${actual} vs numpy ${expected}`);
    }
    // Discrete eigenvalues approach from below on this geometry.
    assert.ok(entry.lambda10 < LAME_10 && entry.lambda11 < LAME_11);
  }

  // Measured, not assumed: the boundary-dominated eigenvalue error is O(h).
  const [n4, n8, n16] = measured as [typeof measured[0], typeof measured[0], typeof measured[0]];
  const order10 = observedOrder(n8.lambda10 - LAME_10, n16.lambda10 - LAME_10);
  assert.ok(order10 > 0.9 && order10 < 1.3, `lambda10 observed order ${order10}`);
  const order11 = observedOrder(n8.lambda11 - LAME_11, n16.lambda11 - LAME_11);
  assert.ok(order11 > 0.9 && order11 < 1.5, `lambda11 observed order ${order11}`);

  // First-order Richardson extrapolation lands on the Lame limit, and its
  // residual shrinks: the scheme is consistent, the leading error is C*h.
  const richardson = (coarse: number, fine: number, nc: number, nf: number): number =>
    (nf * fine - nc * coarse) / (nf - nc);
  const residualCoarse = Math.abs(richardson(n4.lambda10, n8.lambda10, 4, 8) - LAME_10) / LAME_10;
  const residualFine = Math.abs(richardson(n8.lambda10, n16.lambda10, 8, 16) - LAME_10) / LAME_10;
  // Evidence: 1.2e-2 (4->8), 4.8e-3 (8->16), 1.5e-3 (16->32), 1.4e-4 (64->96).
  assert.ok(residualFine < 6e-3, `Richardson residual ${residualFine}`);
  assert.ok(residualFine < residualCoarse / 2, `Richardson residual must shrink: ${residualCoarse} -> ${residualFine}`);
});

test('stage 3: boundary truncation error is O(1) while interior truncation decays at O(h^2)', () => {
  const rows = new Map(evidence.lateralRefinement.rows.map((row) => [row.n, row]));
  const boundaryMax: number[] = [];
  const interiorMax: number[] = [];
  for (const nSide of [16, 32, 64]) {
    const shape: GridShape = { width: nSide, height: nSide, depth: 1 };
    const exact = sampledLame11(nSide);
    const image = applyLaplacian(exact, shape, rhombusGeometry(nSide));
    let boundary = 0;
    let interior = 0;
    for (let r = 0; r < nSide; r += 1) {
      for (let q = 0; q < nSide; q += 1) {
        const i = indexOf({ q, r, z: 0 }, shape);
        const tau = Math.abs((image[i] ?? 0) + LAME_11 * (exact[i] ?? 0));
        if (q === 0 || r === 0 || q === nSide - 1 || r === nSide - 1) boundary = Math.max(boundary, tau);
        else if (q >= 2 && r >= 2 && q <= nSide - 3 && r <= nSide - 3) interior = Math.max(interior, tau);
      }
    }
    boundaryMax.push(boundary);
    interiorMax.push(interior);
    const reference = rows.get(nSide)?.truncation11Max;
    assert.ok(reference && reference.interiorRing2 !== null, `missing evidence row for N=${nSide}`);
    assert.ok(Math.abs(boundary - reference.boundary) <= 1e-8 * reference.boundary);
    assert.ok(Math.abs(interior - reference.interiorRing2) <= 1e-8 * reference.interiorRing2);
  }
  for (let k = 1; k < boundaryMax.length; k += 1) {
    const boundaryRatio = (boundaryMax[k - 1] ?? 0) / (boundaryMax[k] ?? 1);
    assert.ok(boundaryRatio > 0.9 && boundaryRatio < 1.2, `boundary truncation should not decay: ratio ${boundaryRatio}`);
    const interiorRatio = (interiorMax[k - 1] ?? 0) / (interiorMax[k] ?? 1);
    assert.ok(interiorRatio > 2.8, `interior truncation should decay ~4x per halving: ratio ${interiorRatio}`);
  }
  assert.ok((boundaryMax.at(-1) ?? 0) > 20, 'positive control: boundary inconsistency must stay visible');
});

test('spectral radius obeys the sharp lattice bound 9 c_xy + 4 c_z on no-flux domains', () => {
  // Proof (docs/FVM_neumann_VV.md): zero-extending x outside the domain only adds
  // non-negative edge terms, so rho(-L_S) <= sup of the lattice symbol. The
  // triangular lattice is not bipartite: the symbol peaks at the K point with 9,
  // not 12 (which would need three incompatible phases of pi).
  assert.ok(Math.abs(evidence.spectralRadius.lateralSymbolMaxOverCxy - 9) < 1e-12);
  for (const row of evidence.matrixOracle) {
    const n = row.shape.width * row.shape.height * row.shape.depth;
    const c = fvmCoefficients(row.geometry);
    const rho = -(symmetricEigenvalues(assembleOperatorMatrix(row.shape, row.geometry), n)[0] ?? 0);
    assert.ok(rho <= (9 * c.lateral + 4 * c.vertical) * (1 + 1e-12), `rho=${rho}`);
  }

  // Sharpness: the K-point / z-checkerboard mode reaches the bound up to boundary
  // effects. The Rayleigh quotient is a lower bound on rho, so no iteration is needed.
  for (const geometry of [{ edgeLength: 1, height: 1 }, { edgeLength: 0.7, height: 1.3 }]) {
    const shape: GridShape = { width: 24, height: 24, depth: 12 };
    const mode = new Float64Array(shape.width * shape.height * shape.depth);
    for (let z = 0; z < shape.depth; z += 1) {
      for (let r = 0; r < shape.height; r += 1) {
        for (let q = 0; q < shape.width; q += 1) {
          mode[indexOf({ q, r, z }, shape)] = Math.cos((2 * Math.PI * (q - r)) / 3) * (z % 2 === 0 ? 1 : -1);
        }
      }
    }
    const image = applyLaplacian(mode, shape, geometry);
    let numerator = 0;
    let denominator = 0;
    for (let i = 0; i < mode.length; i += 1) {
      numerator -= (mode[i] ?? 0) * (image[i] ?? 0);
      denominator += (mode[i] ?? 0) ** 2;
    }
    const rayleigh = numerator / denominator;
    const c = fvmCoefficients(geometry);
    const sharp = 9 * c.lateral + 4 * c.vertical;
    assert.ok(rayleigh <= sharp * (1 + 1e-12), `Rayleigh ${rayleigh} exceeds sharp bound ${sharp}`);
    assert.ok(rayleigh >= 0.9 * sharp, `K mode should approach the sharp bound: ${rayleigh} vs ${sharp}`);
    // The documented explicit bound corresponds to rho <= 12 c_xy + 4 c_z and is
    // therefore conservative (sharp dt is 2/(D*sharp)); it is not changed here.
    assert.ok(2 / sharp > maxStableTimeStep(geometry, 1));
  }
});

test('falsification: the lateral O(h) error is not a pure boundary-shift dilation', () => {
  // A similarity dilation would give the same relative error for every mode and
  // keep the D3-degenerate (1,0)/(0,1) pair degenerate. Both are violated.
  const { matrix, size } = shortDiagonalEvenSectorMatrix(16, rhombusGeometry(16));
  const values = Array.from(symmetricEigenvalues(matrix, size)).map((v) => -v).sort((a, b) => a - b);
  const split = ((values[2] ?? 0) - (values[1] ?? 0)) / LAME_10;
  assert.ok(split > 0.01, `degenerate pair should split at O(h), got ${split}`);
  const relative10 = ((values[1] ?? 0) - LAME_10) / LAME_10;
  const relative11 = ((values[3] ?? 0) - LAME_11) / LAME_11;
  assert.ok(Math.abs(relative11 - relative10) > 0.2 * Math.abs(relative10), 'per-mode errors must differ');
  assert.ok(evidence.lateralRefinement.modeDependence.leadingCoefficientSpread > 0.5);
  assert.match(evidence.lateralRefinement.modeDependence.verdict, /^REFUTED/);
});

test('symmetricEigenvalues is scale-equivariant down to subnormal and up to huge entries', () => {
  // Without scaling, off-diagonal squares underflow (|a| < ~1e-154) or overflow
  // (|a| > ~1e154) and the iteration returned the unrotated diagonal: [0, 0] here.
  for (const v of [1e-170, 1e-300, 1e170, 1e300]) {
    const [low, high] = symmetricEigenvalues(Float64Array.from([0, v, v, 0]), 2);
    // The rotation itself rounds (also for v = 1), so a few ulp, never a factor.
    assert.ok(Math.abs((low ?? 0) + v) <= 4 * Number.EPSILON * v, `v=${v}: low ${low}`);
    assert.ok(Math.abs((high ?? 0) - v) <= 4 * Number.EPSILON * v, `v=${v}: high ${high}`);
  }
  // Power-of-two scaling is exact: 2^-600 times a matrix gives 2^-600 times its eigenvalues.
  const unit = symmetricEigenvalues(Float64Array.from([2, 1, 1, 3]), 2);
  const tiny = symmetricEigenvalues(Float64Array.from([2, 1, 1, 3].map((x) => x * 2 ** -600)), 2);
  assert.deepEqual([...tiny], [...unit].map((x) => x * 2 ** -600));
  // Through production: lateral-only eigenvalues scale exactly as 1/a^2.
  const shape = { width: 4, height: 3, depth: 1 };
  const reference = symmetricEigenvalues(assembleOperatorMatrix(shape, { edgeLength: 1, height: 1 }), 12);
  for (const edgeLength of [1e85, 1e-100]) {
    const scaled = symmetricEigenvalues(assembleOperatorMatrix(shape, { edgeLength, height: 1 }), 12);
    for (let i = 0; i < 12; i += 1) {
      const expected = (reference[i] ?? 0) / edgeLength ** 2;
      assert.ok(Math.abs((scaled[i] ?? 0) - expected) <= 1e-12 * Math.abs(reference[0] ?? 1) / edgeLength ** 2,
        `edgeLength=${edgeLength} eigenvalue ${i}: ${scaled[i]} vs ${expected}`);
    }
  }
});
