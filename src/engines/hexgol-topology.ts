import { indexOf, type GridShape } from '../hex/grid.js';

export interface OddRRectEmbedding {
  readonly rows: number;
  readonly cols: number;
  readonly qShift: number;
  readonly shape: GridShape;
  readonly mask: Uint8Array;
}

function assertPositiveSafeInteger(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive safe integer`);
  }
}

/**
 * Embeds a finite pointy-top odd-r rectangle into the repository's axial
 * (q,r,z=0) storage. A rectangular odd-r domain is NOT the same finite domain
 * as an unmasked axial rectangle, so the embedding carries an explicit mask.
 */
export function createOddRRectEmbedding(rows: number, cols: number): OddRRectEmbedding {
  assertPositiveSafeInteger('rows', rows);
  assertPositiveSafeInteger('cols', cols);

  const qShift = Math.floor((rows - 1) / 2);
  const shape: GridShape = {
    width: cols + qShift,
    height: rows,
    depth: 1,
  };
  const mask = new Uint8Array(shape.width * shape.height);

  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const q = col - Math.floor(row / 2) + qShift;
      mask[indexOf({ q, r: row, z: 0 }, shape)] = 1;
    }
  }

  return Object.freeze({ rows, cols, qShift, shape: Object.freeze(shape), mask });
}

export function oddRToEmbeddedAxial(
  embedding: OddRRectEmbedding,
  row: number,
  col: number,
): { readonly q: number; readonly r: number; readonly z: 0 } {
  if (!Number.isSafeInteger(row) || !Number.isSafeInteger(col)
      || row < 0 || row >= embedding.rows || col < 0 || col >= embedding.cols) {
    throw new RangeError('odd-r coordinate outside embedded rectangle');
  }
  return {
    q: col - Math.floor(row / 2) + embedding.qShift,
    r: row,
    z: 0,
  };
}

export function embeddedAxialToOddR(
  embedding: OddRRectEmbedding,
  q: number,
  r: number,
): { readonly row: number; readonly col: number } | null {
  if (!Number.isSafeInteger(q) || !Number.isSafeInteger(r)
      || r < 0 || r >= embedding.rows || q < 0 || q >= embedding.shape.width) {
    return null;
  }
  const col = q - embedding.qShift + Math.floor(r / 2);
  if (col < 0 || col >= embedding.cols) return null;
  return { row: r, col };
}

// Direction order is deliberately the HexGol buildNeighbors() order:
// top-left/top-right, left/right, bottom-left/bottom-right in odd-r notation.
// Converted to axial deltas this is parity-independent.
const HEXGOL_AXIAL_DIRECTIONS = Object.freeze([
  Object.freeze({ dq: 0, dr: -1 }),
  Object.freeze({ dq: 1, dr: -1 }),
  Object.freeze({ dq: -1, dr: 0 }),
  Object.freeze({ dq: 1, dr: 0 }),
  Object.freeze({ dq: -1, dr: 1 }),
  Object.freeze({ dq: 0, dr: 1 }),
] as const);

/**
 * Reconstructs HexGol's finite odd-r edge-neighbour table through the axial
 * embedding. -1 denotes a neighbor outside the odd-r source rectangle.
 */
export function buildHexGolOddRNeighborTable(rows: number, cols: number): Int32Array {
  const embedding = createOddRRectEmbedding(rows, cols);
  const out = new Int32Array(rows * cols * 6);

  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const sourceIndex = row * cols + col;
      const cell = oddRToEmbeddedAxial(embedding, row, col);
      for (let k = 0; k < HEXGOL_AXIAL_DIRECTIONS.length; k += 1) {
        const direction = HEXGOL_AXIAL_DIRECTIONS[k]!;
        const mapped = embeddedAxialToOddR(
          embedding,
          cell.q + direction.dq,
          cell.r + direction.dr,
        );
        out[sourceIndex * 6 + k] = mapped ? mapped.row * cols + mapped.col : -1;
      }
    }
  }

  return out;
}

/**
 * Reconstructs HexGol's odd-r box-TORUS neighbour table (buildNeighbors(R, C, "box").torus)
 * independently, through the same axial directions: the neighbour of a cell is its axial
 * neighbour converted back to (unbounded) odd-r coordinates, then wrapped row mod R and
 * column mod C. Mathematical floor makes the unbounded conversion agree with the
 * producer's parity-based offset table also across the row wrap.
 */
export function buildHexGolOddRTorusNeighborTable(rows: number, cols: number): Int32Array {
  const embedding = createOddRRectEmbedding(rows, cols);
  const out = new Int32Array(rows * cols * 6);
  const wrap = (value: number, modulus: number): number => ((value % modulus) + modulus) % modulus;
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const cell = oddRToEmbeddedAxial(embedding, row, col);
      for (let k = 0; k < HEXGOL_AXIAL_DIRECTIONS.length; k += 1) {
        const direction = HEXGOL_AXIAL_DIRECTIONS[k]!;
        const r = cell.r + direction.dr;
        const c = cell.q + direction.dq - embedding.qShift + Math.floor(r / 2);
        out[(row * cols + col) * 6 + k] = wrap(r, rows) * cols + wrap(c, cols);
      }
    }
  }
  return out;
}
