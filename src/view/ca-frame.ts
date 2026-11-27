// 3D columns for the HexGol automaton (playable file v0.1.0). DOM-free and renderer-free.
//
// Board: HexGol's pointy-top odd-r rectangle (odd rows shifted right by half a cell, the
// order of buildNeighbors()). Cell i = row * cols + col. Frame: three.js +Y up, the board in
// the x/z plane, centred on the origin. One instance per cell; the instance count never
// changes, an empty cell gets a zero matrix (not rasterised), like instances.ts.
//
// Column height: 'age' = grows with the HexGol age (1 at birth, capped for display at
// AGE_DISPLAY_CAP), 'state' = every living cell the same height. The colour always shows the
// age (young bright, old dark) on a colour-blind-safe viridis ramp.
//
// pickCell inverts the layout exactly (axial rounding), so a click/tap on the board plane maps
// to the cell under it; tests check every cell centre and corner-near points. pickRay (below)
// is what the game calls: visible columns first, the board plane only for empty cells.
import { prismTemplate } from '../object/instances.js';

export const SQRT3 = Math.sqrt(3);
export const AGE_DISPLAY_CAP = 32;
export type HeightMode = 'age' | 'state';

export interface BoardLayout {
  readonly rows: number;
  readonly cols: number;
  readonly edge: number;
  /** Cell centres (x, z), two per cell. */
  readonly centres: Float64Array;
  /** Half extents of the cell-centre bounding box plus one circumradius. */
  readonly halfWidth: number;
  readonly halfDepth: number;
}

function assertPositiveInt(name: string, v: number): void {
  if (!Number.isSafeInteger(v) || v <= 0) throw new RangeError(`${name} must be a positive safe integer`);
}

export function boardLayout(rows: number, cols: number, edge = 1): BoardLayout {
  assertPositiveInt('rows', rows);
  assertPositiveInt('cols', cols);
  if (!(edge > 0) || !Number.isFinite(edge)) throw new RangeError('edge must be positive and finite');
  const w = SQRT3 * edge;
  const offX = (w * (cols - 1 + (rows > 1 ? 0.5 : 0))) / 2;
  const offZ = (1.5 * edge * (rows - 1)) / 2;
  const centres = new Float64Array(rows * cols * 2);
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const i = r * cols + c;
      centres[i * 2] = w * (c + ((r & 1) !== 0 ? 0.5 : 0)) - offX;
      centres[i * 2 + 1] = 1.5 * edge * r - offZ;
    }
  }
  return Object.freeze({ rows, cols, edge, centres, halfWidth: offX + edge, halfDepth: offZ + edge });
}

/** Cell under the board-plane point (x, z), or -1 outside the board. Exact inverse of boardLayout. */
export function pickCell(layout: BoardLayout, x: number, z: number): number {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return -1;
  const { rows, cols, edge } = layout;
  const w = SQRT3 * edge;
  const px = x + (w * (cols - 1 + (rows > 1 ? 0.5 : 0))) / 2;
  const pz = z + (1.5 * edge * (rows - 1)) / 2;
  // Pointy-top pixel -> axial (Red Blob Games), then cube rounding.
  const q = ((SQRT3 / 3) * px - pz / 3) / edge;
  const r = ((2 / 3) * pz) / edge;
  const s = -q - r;
  let rq = Math.round(q);
  let rr = Math.round(r);
  const rs = Math.round(s);
  const dq = Math.abs(rq - q);
  const dr = Math.abs(rr - r);
  const ds = Math.abs(rs - s);
  if (dq > dr && dq > ds) rq = -rr - rs;
  else if (dr > ds) rr = -rq - rs;
  const row = rr;
  const col = rq + (rr - (rr & 1)) / 2;
  if (row < 0 || row >= rows || col < 0 || col >= cols) return -1;
  return (row * cols + col) | 0; // | 0: Math.round can yield -0
}

export function columnHeight(alive: boolean, age: number, mode: HeightMode, maxHeight: number): number {
  if (!alive) return 0;
  if (mode === 'state') return maxHeight * 0.5;
  const a = Math.min(Math.max(age, 1), AGE_DISPLAY_CAP);
  return maxHeight * (0.12 + (0.88 * a) / AGE_DISPLAY_CAP);
}

// viridis stops (perceptually uniform, CVD-safe), young -> old reversed so young is bright.
const RAMP = [
  [0.993, 0.906, 0.144], [0.369, 0.788, 0.384], [0.128, 0.567, 0.551], [0.231, 0.322, 0.546], [0.267, 0.005, 0.329],
] as const;

export function ageColor(age: number): readonly [number, number, number] {
  const t = (Math.min(Math.max(age, 1), AGE_DISPLAY_CAP) - 1) / (AGE_DISPLAY_CAP - 1);
  const x = t * (RAMP.length - 1);
  const k = Math.min(RAMP.length - 2, Math.floor(x));
  const f = x - k;
  const a = RAMP[k]!;
  const b = RAMP[k + 1]!;
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

/**
 * Writes column-major instance matrices (scale (s, h, s), translate to the centre) and colours.
 * Fails closed on mismatched lengths before touching the outputs.
 */
export function writeCaInstances(
  layout: BoardLayout, col: ArrayLike<number>, age: ArrayLike<number>, mode: HeightMode, maxHeight: number,
  matrices: Float32Array, colors: Float32Array,
): void {
  const n = layout.rows * layout.cols;
  if (col.length !== n || age.length !== n) throw new RangeError(`col/age must have length ${n}`);
  if (matrices.length !== n * 16 || colors.length !== n * 3) throw new RangeError('instance buffers do not match the board');
  if (mode !== 'age' && mode !== 'state') throw new RangeError('height mode must be age or state');
  const s = layout.edge * 0.9; // small gap between columns
  for (let i = 0; i < n; i += 1) {
    const alive = col[i] !== 0;
    const h = columnHeight(alive, age[i] ?? 0, mode, maxHeight);
    const o = i * 16;
    matrices.fill(0, o, o + 16);
    if (alive) {
      matrices[o] = s;
      matrices[o + 5] = h;
      matrices[o + 10] = s;
    }
    matrices[o + 12] = layout.centres[i * 2]!;
    matrices[o + 14] = layout.centres[i * 2 + 1]!;
    matrices[o + 15] = 1;
    const [r, g, b] = alive ? ageColor(age[i] ?? 1) : [0, 0, 0];
    colors[i * 3] = r;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = b;
  }
}

/** Static floor tiles (thin, one per cell) so empty cells stay visible and clickable. */
export function writeFloorInstances(layout: BoardLayout, thickness: number, matrices: Float32Array): void {
  const n = layout.rows * layout.cols;
  if (matrices.length !== n * 16) throw new RangeError('floor buffer does not match the board');
  const s = layout.edge * 0.96;
  for (let i = 0; i < n; i += 1) {
    const o = i * 16;
    matrices.fill(0, o, o + 16);
    matrices[o] = s;
    matrices[o + 5] = thickness;
    matrices[o + 10] = s;
    matrices[o + 12] = layout.centres[i * 2]!;
    matrices[o + 13] = -thickness;
    matrices[o + 14] = layout.centres[i * 2 + 1]!;
    matrices[o + 15] = 1;
  }
}

/** Canonical state hash input shared with the Golden Vectors: canonical-json-v1:{tick,col,age,ghost}. */
export function canonicalStateJson(tick: number, col: ArrayLike<number>, age: ArrayLike<number>): string {
  return JSON.stringify({ tick, col: Array.from(col), age: Array.from(age), ghost: new Array<number>(col.length).fill(0) });
}

// ---------------------------------------------------------------- picking along a view ray
// Codex P2 on PR #45 (0fa0976): intersecting only the plane y = 0 picked the cell BEHIND a
// living column whenever the click hit the column above its base (35 deg elevation, state
// mode, 1.5 high: top centre of cell 300 on 24x24 gave 275). Invariant now: the edited cell is
// the one whose VISIBLE geometry the ray meets first; the board plane is the fallback for empty
// cells. The column test uses the exact drawn prism (prismTemplate scaled like writeCaInstances,
// height columnHeight()), so what is hit is what is on screen.

/** Outward hexagon edges of the drawn prism (unit circumradius), in the x/z plane: n . p <= d. */
const PRISM_EDGES: readonly (readonly [number, number, number])[] = (() => {
  const p = prismTemplate().positions; // top ring = vertices 0..5, (x, y, z)
  const edges: [number, number, number][] = [];
  for (let k = 0; k < 6; k += 1) {
    const ax = p[k * 3]!;
    const az = p[k * 3 + 2]!;
    const bx = p[((k + 1) % 6) * 3]!;
    const bz = p[((k + 1) % 6) * 3 + 2]!;
    let nx = bz - az;
    let nz = -(bx - ax);
    if (nx * (ax + bx) + nz * (az + bz) < 0) { nx = -nx; nz = -nz; } // point away from the centre
    edges.push([nx, nz, nx * ax + nz * az]);
  }
  return edges;
})();

export type Vec3 = readonly [number, number, number];

/** Entry distance t >= 0 of the ray into the column prism of cell i, or Infinity (Cyrus-Beck). Also used by water-frame.ts. */
export function rayColumn(layout: BoardLayout, i: number, scale: number, h: number, o: Vec3, d: Vec3): number {
  let tIn = 0;
  let tOut = Infinity;
  const clip = (num: number, den: number): boolean => { // constraint: num + den * t <= 0
    if (den === 0) return num <= 0;
    const t = -num / den;
    if (den > 0) { if (t < tOut) tOut = t; } else if (t > tIn) tIn = t;
    return tIn <= tOut;
  };
  if (!clip(-o[1], -d[1]) || !clip(o[1] - h, d[1])) return Infinity; // 0 <= y <= h
  const cx = o[0] - layout.centres[i * 2]!;
  const cz = o[2] - layout.centres[i * 2 + 1]!;
  for (const [nx, nz, dist] of PRISM_EDGES) {
    if (!clip(nx * cx + nz * cz - dist * scale, nx * d[0] + nz * d[2])) return Infinity;
  }
  return tIn;
}

/**
 * Cell under a view ray (origin o, direction d): the nearest living column the ray enters, else
 * the cell where the ray meets the board plane y = 0, else -1. `frame` = the drawn automaton
 * state (col/age as in writeCaInstances); without it only the plane is used.
 */
export function pickRay(
  layout: BoardLayout, o: Vec3, d: Vec3,
  frame: { readonly col: ArrayLike<number>; readonly age: ArrayLike<number> } | null, mode: HeightMode, maxHeight: number,
): number {
  if (![...o, ...d].every(Number.isFinite)) return -1;
  let planeT = Infinity;
  let planeCell = -1;
  if (d[1] !== 0) {
    const t = -o[1] / d[1];
    if (t >= 0) {
      planeCell = pickCell(layout, o[0] + t * d[0], o[2] + t * d[2]);
      if (planeCell >= 0) planeT = t;
    }
  }
  let best = -1;
  let bestT = planeT;
  const n = layout.rows * layout.cols;
  if (frame && frame.col.length === n && frame.age.length === n) {
    const scale = layout.edge * 0.9; // as writeCaInstances
    for (let i = 0; i < n; i += 1) {
      if (frame.col[i] === 0) continue;
      const t = rayColumn(layout, i, scale, columnHeight(true, frame.age[i] ?? 0, mode, maxHeight), o, d);
      if (t < bestT) { bestT = t; best = i; }
    }
  }
  return best >= 0 ? best : planeCell;
}
