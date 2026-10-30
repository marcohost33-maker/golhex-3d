import { applyLaplacian, type PrismGeometry } from '../core/fvm.js';
import { validateShape, type GridShape } from '../hex/grid.js';

// Dense spectral tooling for the V&V of the no-flux FVM operator (issue #23).
// Everything here is O(n^2) memory / O(n^3) time and intended for small
// verification grids only, never for simulation.

const MAX_DENSE_CELLS = 1024;

function assertDenseSize(n: number): void {
  if (!Number.isSafeInteger(n) || n <= 0 || n > MAX_DENSE_CELLS) {
    throw new RangeError(`dense spectral tooling supports 1..${MAX_DENSE_CELLS} unknowns, got ${n}`);
  }
}

/**
 * Materialises the production operator as a dense row-major matrix by applying
 * applyLaplacian() to every basis vector: column j is L e_j. No second stencil
 * is implemented here, so the matrix is exactly what the solver applies.
 */
export function assembleOperatorMatrix(shape: GridShape, geometry: PrismGeometry): Float64Array {
  validateShape(shape);
  const n = shape.width * shape.height * shape.depth;
  assertDenseSize(n);
  const matrix = new Float64Array(n * n);
  const basis = new Float64Array(n);
  for (let column = 0; column < n; column += 1) {
    basis[column] = 1;
    const image = applyLaplacian(basis, shape, geometry);
    basis[column] = 0;
    for (let row = 0; row < n; row += 1) matrix[row * n + column] = image[row] ?? 0;
  }
  return matrix;
}

/**
 * Eigenvalues of a real symmetric matrix (row-major, n x n) by the cyclic
 * Jacobi method, returned in ascending order. The input is not modified and
 * must be symmetric; asymmetry is rejected instead of silently symmetrised.
 */
export function symmetricEigenvalues(input: Float64Array, n: number, maxSweeps = 100): Float64Array {
  assertDenseSize(n);
  if (input.length !== n * n) throw new RangeError('matrix length must equal n*n');
  let scale = 0;
  for (const value of input) {
    if (!Number.isFinite(value)) throw new RangeError('matrix must contain only finite values');
    scale = Math.max(scale, Math.abs(value));
  }
  for (let p = 0; p < n; p += 1) {
    for (let q = p + 1; q < n; q += 1) {
      if (input[p * n + q] !== input[q * n + p]) throw new RangeError(`matrix is not symmetric at (${p},${q})`);
    }
  }

  // Work on A * 2^-e with 2^e near max|a_ij|. Squares of unscaled entries
  // underflow to 0 below ~1e-154 and overflow above ~1e154; the loop then saw
  // off <= offTarget at once and returned the unrotated diagonal (e.g. [0,0] for
  // [[0,1e-170],[1e-170,0]]). Power-of-two scaling is exact for normal values, so
  // matrices whose entries are normal-range give the same bits as before.
  const exponent = scale > 0 ? Math.floor(Math.log2(scale)) : 0;
  const a = input.slice();
  scaleByPowerOfTwo(a, -exponent);
  let scaledMax = 0;
  for (const value of a) scaledMax = Math.max(scaledMax, Math.abs(value));
  const offTarget = (Number.EPSILON * Math.max(scaledMax, Number.MIN_VALUE)) ** 2;
  for (let sweep = 0; sweep < maxSweeps; sweep += 1) {
    let off = 0;
    for (let p = 0; p < n; p += 1) {
      for (let q = p + 1; q < n; q += 1) off += (a[p * n + q] ?? 0) ** 2;
    }
    if (off <= offTarget) {
      const values = sortedDiagonal(a, n);
      scaleByPowerOfTwo(values, exponent);
      for (const value of values) {
        if (!Number.isFinite(value)) throw new RangeError('eigenvalue is not representable as a finite double');
      }
      return values;
    }

    for (let p = 0; p < n - 1; p += 1) {
      for (let q = p + 1; q < n; q += 1) {
        const apq = a[p * n + q] ?? 0;
        if (apq === 0) continue;
        const theta = ((a[q * n + q] ?? 0) - (a[p * n + p] ?? 0)) / (2 * apq);
        const t = (theta >= 0 ? 1 : -1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        // A <- J^T A J with J_pp = J_qq = c, J_pq = s, J_qp = -s.
        for (let k = 0; k < n; k += 1) {
          const akp = a[k * n + p] ?? 0;
          const akq = a[k * n + q] ?? 0;
          a[k * n + p] = c * akp - s * akq;
          a[k * n + q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k += 1) {
          const apk = a[p * n + k] ?? 0;
          const aqk = a[q * n + k] ?? 0;
          a[p * n + k] = c * apk - s * aqk;
          a[q * n + k] = s * apk + c * aqk;
        }
        a[p * n + q] = 0;
        a[q * n + p] = 0;
      }
    }
  }
  throw new Error(`Jacobi eigenvalue iteration did not converge in ${maxSweeps} sweeps`);
}

/** x * 2^k in place, in factors 2^+-1000 so the factor itself never over/underflows. */
function scaleByPowerOfTwo(values: Float64Array, k: number): void {
  let remaining = k;
  while (remaining !== 0) {
    const chunk = Math.max(-1000, Math.min(1000, remaining));
    const factor = 2 ** chunk;
    for (let i = 0; i < values.length; i += 1) values[i] = (values[i] ?? 0) * factor;
    remaining -= chunk;
  }
}

function sortedDiagonal(a: Float64Array, n: number): Float64Array {
  const values = new Float64Array(n);
  for (let i = 0; i < n; i += 1) values[i] = a[i * n + i] ?? 0;
  return values.sort();
}

/**
 * Exact eigenvalues of the cell-centred 1D no-flux second difference with
 * coefficient 1/h^2 on `depth` cells: -(4/h^2) sin^2(pi m / (2 depth)), m = 0..depth-1.
 * Eigenvectors are cos(pi m (z + 1/2) / depth).
 */
export function verticalNeumannEigenvalues(depth: number, height: number): Float64Array {
  if (!Number.isSafeInteger(depth) || depth <= 0) throw new RangeError('depth must be a positive safe integer');
  if (!Number.isFinite(height) || height <= 0) throw new RangeError('height must be finite and > 0');
  return Float64Array.from({ length: depth }, (_, m) =>
    -(4 / height ** 2) * Math.sin((Math.PI * m) / (2 * depth)) ** 2,
  );
}

/** Orbits of the short-diagonal reflection (q,r) -> (N-1-r, N-1-q) on an N x N axial layer. */
export function shortDiagonalOrbits(nSide: number): readonly (readonly number[])[] {
  if (!Number.isSafeInteger(nSide) || nSide <= 0) throw new RangeError('nSide must be a positive safe integer');
  const orbits: number[][] = [];
  const seen = new Uint8Array(nSide * nSide);
  for (let r = 0; r < nSide; r += 1) {
    for (let q = 0; q < nSide; q += 1) {
      const i = r * nSide + q;
      if (seen[i]) continue;
      const j = (nSide - 1 - q) * nSide + (nSide - 1 - r);
      seen[i] = 1;
      seen[j] = 1;
      orbits.push(i === j ? [i] : [i, j]);
    }
  }
  return orbits;
}

/**
 * Production operator on a single N x N axial layer restricted to fields that
 * are even under the short-diagonal reflection, in an orthonormal orbit basis.
 * For a 60-degree rhombus this sector is the Neumann problem of the
 * equilateral triangle, which has closed-form (Lame) eigenvalues.
 */
export function shortDiagonalEvenSectorMatrix(
  nSide: number,
  geometry: PrismGeometry,
): { readonly matrix: Float64Array; readonly size: number } {
  const orbits = shortDiagonalOrbits(nSide);
  const shape: GridShape = { width: nSide, height: nSide, depth: 1 };
  const cells = nSide * nSide;
  const size = orbits.length;
  assertDenseSize(size);
  const images: Float64Array[] = [];
  const vector = new Float64Array(cells);
  for (const orbit of orbits) {
    const weight = 1 / Math.sqrt(orbit.length);
    for (const index of orbit) vector[index] = weight;
    images.push(applyLaplacian(vector, shape, geometry));
    for (const index of orbit) vector[index] = 0;
  }
  const matrix = new Float64Array(size * size);
  for (let row = 0; row < size; row += 1) {
    const orbit = orbits[row]!;
    const weight = 1 / Math.sqrt(orbit.length);
    for (let column = 0; column < size; column += 1) {
      const image = images[column]!;
      let sum = 0;
      for (const index of orbit) sum += weight * (image[index] ?? 0);
      matrix[row * size + column] = sum;
    }
  }
  // The exact operator is symmetric; round-off in the projection is not.
  // Symmetrise only after bounding the defect so a real asymmetry still fails.
  for (let p = 0; p < size; p += 1) {
    for (let q = p + 1; q < size; q += 1) {
      const upper = matrix[p * size + q] ?? 0;
      const lower = matrix[q * size + p] ?? 0;
      const tolerance = 1e-12 * Math.max(1, Math.abs(upper), Math.abs(lower));
      if (Math.abs(upper - lower) > tolerance) {
        throw new Error(`sector projection is not symmetric at (${p},${q}): ${upper} != ${lower}`);
      }
      const mean = (upper + lower) / 2;
      matrix[p * size + q] = mean;
      matrix[q * size + p] = mean;
    }
  }
  return Object.freeze({ matrix, size });
}
