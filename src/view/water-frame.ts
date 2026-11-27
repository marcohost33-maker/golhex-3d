// 3D view of the HexGol water volume (playable file, mode "Wasser"). DOM-free and renderer-free.
//
// Geometry follows the model choice of ADR-005 (option A): gravity acts INSIDE a sheet, along
// the rows of the odd-r board, so the hex sheet stands UPRIGHT. Frame: three.js +Y up.
//   x      = board x (columns)
//   y      = -board z (row 0 on top, the row index grows downwards = direction of gravity)
//   z      = depth: layer 0 is the FRONT sheet (largest z), the last layer is at the back
// One instance per volume cell (index = layer * rows * cols + row * cols + col); the instance
// count never changes. Every cell is the shared hexagonal prism, lying on its side: the hexagon
// in the x/y plane, the prism axis along z.
//
// Encoding of the fill level w in [0, 1]:
//   - the cell is drawn FILLED FROM BELOW: the hexagon keeps its width and is squashed towards
//     its lowest corner to the height share w, like a level in a vessel. The drawn AREA is
//     therefore proportional to w, so the picture adds up like the quantity it shows; below
//     WATER_LEVEL_FLOOR the drawn share stops shrinking so that a little water stays visible
//     as a thin film;
//   - colour: light to dark blue, monotone in luminance (readable without hue);
//   - cells below WATER_DISPLAY_MIN are not drawn (zero matrix). They still hold water: the mass
//     shown in the status line is the engine's sum, never derived from the picture.
// Display only. Nothing here feeds back into the state, is hashed or replayed.
import { pickCell, rayColumn, boardLayout, type BoardLayout, type Vec3 } from './ca-frame.js';

/** Fill levels below this are not drawn. */
export const WATER_DISPLAY_MIN = 1 / 1024;
/** Below this fill level the drawn height share stays at WATER_LEVEL_FLOOR. */
export const WATER_LEVEL_FLOOR = 0.08;
/** Share of the hexagon circumradius a full cell fills (small gap between neighbours). */
export const WATER_FULL_SCALE = 0.92;
const BACKPLATE_SCALE = 0.96;

export interface WaterLayout {
  /** The upright sheet: `board.centres` are (x, board z); world y = -board z. */
  readonly board: BoardLayout;
  readonly layers: number;
  /** Distance between neighbouring sheets along z. */
  readonly pitch: number;
  /** Drawn prism depth along z (smaller than `pitch`, so the sheets stay apart). */
  readonly depth: number;
  /** Thickness of the back plate behind the last sheet. */
  readonly plate: number;
  /** z of the front face of the back plate = back end of the sheet stack. */
  readonly backZ: number;
  /** z of the front end of the sheet stack. */
  readonly frontZ: number;
}

export function waterLayout(rows: number, cols: number, layers: number, edge = 1): WaterLayout {
  const board = boardLayout(rows, cols, edge); // validates rows, cols, edge
  if (!Number.isSafeInteger(layers) || layers <= 0) throw new RangeError('layers must be a positive safe integer');
  const pitch = 1.25 * edge;
  const half = (layers * pitch) / 2;
  return Object.freeze({ board, layers, pitch, depth: 0.8 * pitch, plate: 0.12 * edge, backZ: -half, frontZ: half });
}

/** z of the back face of the prisms of layer `l` (layer 0 = front). */
export function layerBackZ(layout: WaterLayout, l: number): number {
  return layout.frontZ - (l + 1) * layout.pitch + (layout.pitch - layout.depth) / 2;
}

/** Drawn height share of a cell with fill level w, in (0, 1], or 0 if the cell is not drawn. */
export function waterLevel(w: number): number {
  if (!(w >= WATER_DISPLAY_MIN)) return 0; // NaN and anything below the display threshold: not drawn
  return Math.min(1, Math.max(w, WATER_LEVEL_FLOOR));
}

/** Board z (grows downwards) of the centre of the squashed hexagon of sheet cell i at drawn share f. */
function levelCentre(board: BoardLayout, i: number, f: number): number {
  // The lowest corner (board z = centre + s) stays where it is.
  return board.centres[i * 2 + 1]! + board.edge * WATER_FULL_SCALE * (1 - f);
}

// Light -> dark blue, luminance strictly decreasing (tests check it).
const RAMP = [[0.80, 0.92, 0.97], [0.45, 0.76, 0.91], [0.13, 0.45, 0.74]] as const;

export function waterColor(w: number): readonly [number, number, number] {
  const t = Math.min(1, Math.max(0, w)) * (RAMP.length - 1);
  const k = Math.min(RAMP.length - 2, Math.floor(t));
  const f = t - k;
  const a = RAMP[k]!;
  const b = RAMP[k + 1]!;
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

/**
 * Column-major instance matrix of a prism lying on its side: template (X, Y, Z) with the
 * hexagon in X/Z and the height along Y maps to world (s X + x, -sy Z + y, depth Y + z).
 * The linear part has determinant s * sy * depth > 0, so the outward winding is kept.
 */
function writeSidePrism(m: Float32Array, o: number, s: number, sy: number, depth: number, x: number, y: number, z: number): void {
  m.fill(0, o, o + 16);
  m[o] = s;
  m[o + 6] = depth;
  m[o + 9] = -sy;
  m[o + 12] = x;
  m[o + 13] = y;
  m[o + 14] = z;
  m[o + 15] = 1;
}

/** Writes instance matrices and colours for a volume; fails closed on mismatched lengths before touching the outputs. */
export function writeWaterInstances(layout: WaterLayout, water: ArrayLike<number>, matrices: Float32Array, colors: Float32Array): void {
  const { board, layers } = layout;
  const sheet = board.rows * board.cols;
  const n = sheet * layers;
  if (water.length !== n) throw new RangeError(`water must have length ${n}`);
  if (matrices.length !== n * 16 || colors.length !== n * 3) throw new RangeError('instance buffers do not match the volume');
  for (let l = 0; l < layers; l += 1) {
    const z = layerBackZ(layout, l);
    for (let i = 0; i < sheet; i += 1) {
      const k = l * sheet + i;
      const w = water[k]!;
      const f = waterLevel(w);
      const s = board.edge * WATER_FULL_SCALE;
      const x = board.centres[i * 2]!;
      if (f > 0) writeSidePrism(matrices, k * 16, s, s * f, layout.depth, x, -levelCentre(board, i, f), z);
      else { // not drawn: zero linear part (nothing rasterised), finite translation
        matrices.fill(0, k * 16, k * 16 + 16);
        matrices[k * 16 + 12] = x;
        matrices[k * 16 + 13] = -board.centres[i * 2 + 1]!;
        matrices[k * 16 + 14] = z;
        matrices[k * 16 + 15] = 1;
      }
      const [r, g, b] = f > 0 ? waterColor(w) : [0, 0, 0];
      colors[k * 3] = r;
      colors[k * 3 + 1] = g;
      colors[k * 3 + 2] = b;
    }
  }
}

/** Static back plate (one thin tile per sheet cell) behind the last layer: shows the container and takes clicks on empty cells. */
export function writeWaterBackplate(layout: WaterLayout, matrices: Float32Array): void {
  const { board } = layout;
  const sheet = board.rows * board.cols;
  if (matrices.length !== sheet * 16) throw new RangeError('back plate buffer does not match the sheet');
  for (let i = 0; i < sheet; i += 1) {
    const s = board.edge * BACKPLATE_SCALE;
    writeSidePrism(matrices, i * 16, s, s, layout.plate, board.centres[i * 2]!, -board.centres[i * 2 + 1]!, layout.backZ - layout.plate);
  }
}

/**
 * Sheet cell (row * cols + col) under a view ray, or -1. Same invariant as pickRay (Codex P2 on
 * #45): the cell whose VISIBLE geometry the ray meets first wins, here the nearest drawn water
 * prism of any layer; the back plate is the fallback for cells without drawn water on the ray.
 * The prism test is the exact drawn prism: the ray is mapped affinely into the frame in which
 * the squashed hexagon is the regular one rayColumn tests (an affine map keeps the ray parameter).
 */
export function pickWater(layout: WaterLayout, o: Vec3, d: Vec3, water: ArrayLike<number> | null): number {
  if (![...o, ...d].every(Number.isFinite)) return -1;
  const { board, layers } = layout;
  const sheet = board.rows * board.cols;
  let plateT = Infinity;
  let plateCell = -1;
  if (d[2] !== 0) {
    const t = (layout.backZ - o[2]) / d[2];
    if (t >= 0) {
      plateCell = pickCell(board, o[0] + t * d[0], -(o[1] + t * d[1]));
      if (plateCell >= 0) plateT = t;
    }
  }
  let best = -1;
  let bestT = plateT;
  if (water && water.length === sheet * layers) {
    // World -> sheet frame of rayColumn: (X, Y, Z) = (x, z - back, -y). Then, per cell, board Z is
    // stretched about the squashed hexagon's centre by 1 / f, which turns it into the regular hexagon.
    const s = board.edge * WATER_FULL_SCALE;
    for (let l = 0; l < layers; l += 1) {
      const back = layerBackZ(layout, l);
      for (let i = 0; i < sheet; i += 1) {
        const f = waterLevel(water[l * sheet + i]!);
        if (f === 0) continue;
        const cz = board.centres[i * 2 + 1]!;
        const origin: Vec3 = [o[0], o[2] - back, cz + (-o[1] - levelCentre(board, i, f)) / f];
        const t = rayColumn(board, i, s, layout.depth, origin, [d[0], d[2], -d[1] / f]);
        if (t < bestT) { bestT = t; best = i; }
      }
    }
  }
  return best >= 0 ? best : plateCell;
}

/** Volume indices of the sheet cell `cell` in every layer (an edit acts through the whole depth). */
export function depthColumn(layout: WaterLayout, cell: number): number[] {
  const sheet = layout.board.rows * layout.board.cols;
  if (!Number.isSafeInteger(cell) || cell < 0 || cell >= sheet) throw new RangeError('cell is not a sheet cell');
  const out: number[] = [];
  for (let l = 0; l < layout.layers; l += 1) out.push(l * sheet + cell);
  return out;
}

/** Mean fill level of a sheet cell over all layers. */
export function depthColumnMean(layout: WaterLayout, water: ArrayLike<number>, cell: number): number {
  let sum = 0;
  for (const k of depthColumn(layout, cell)) sum += water[k] ?? 0;
  return sum / layout.layers;
}

/**
 * Whether a sheet cell counts as "filled": at least half full on average over its depth. A click
 * on a filled cell empties it, a click on any other cell fills it (through every layer).
 */
export function depthColumnFilled(layout: WaterLayout, water: ArrayLike<number>, cell: number): boolean {
  return depthColumnMean(layout, water, cell) >= 0.5;
}

/**
 * Where the keyboard cell cursor of sheet cell `cell` is drawn: on what a click at its centre
 * hits (waterCellPoint), so that the cursor marks the cell a click there would edit. `level` is
 * the drawn height share of that target (1 for the back plate tile).
 */
export function waterCursor(layout: WaterLayout, water: ArrayLike<number> | null, cell: number): { point: [number, number, number]; level: number } {
  const { board, layers } = layout;
  const sheet = board.rows * board.cols;
  let level = 1;
  if (water && water.length === sheet * layers) {
    for (let l = 0; l < layers; l += 1) {
      const f = waterLevel(water[l * sheet + cell]!);
      if (f > 0) { level = f; break; }
    }
  }
  return { point: waterCellPoint(layout, water, cell), level };
}

/**
 * World point at the centre of what a click on sheet cell `cell` should hit: the front face of
 * its front-most drawn (squashed) prism, else the back plate tile.
 */
export function waterCellPoint(layout: WaterLayout, water: ArrayLike<number> | null, cell: number): [number, number, number] {
  const { board, layers } = layout;
  const sheet = board.rows * board.cols;
  const x = board.centres[cell * 2]!;
  if (water && water.length === sheet * layers) {
    for (let l = 0; l < layers; l += 1) {
      const f = waterLevel(water[l * sheet + cell]!);
      if (f > 0) return [x, -levelCentre(board, cell, f), layerBackZ(layout, l) + layout.depth];
    }
  }
  return [x, -board.centres[cell * 2 + 1]!, layout.backZ];
}

/** Corners of the box that contains every drawn prism and the back plate. */
export function waterBoxCorners(layout: WaterLayout): [number, number, number][] {
  const { board } = layout;
  const out: [number, number, number][] = [];
  for (const x of [-board.halfWidth, board.halfWidth]) {
    for (const y of [-board.halfDepth, board.halfDepth]) {
      for (const z of [layout.backZ - layout.plate, layout.frontZ]) out.push([x, y, z]);
    }
  }
  return out;
}

/** Home viewing direction of the water mode: from the front, slightly from the right and from above. */
export const WATER_HOME_AZIMUTH = (28 * Math.PI) / 180;
export const WATER_HOME_ELEVATION = (14 * Math.PI) / 180;

export interface WaterHomeView {
  readonly position: readonly [number, number, number];
  readonly target: readonly [number, number, number];
}

/**
 * Tightest camera distance along the water home direction that keeps the whole box in view
 * (same closed form as homeView in instanced-frame.ts, without three.js). View-only math.
 */
export function waterHomeView(layout: WaterLayout, verticalFovDeg: number, aspect: number, margin = 1.06): WaterHomeView {
  if (!(verticalFovDeg > 0 && verticalFovDeg < 180) || !(aspect > 0) || !Number.isFinite(aspect) || !(margin >= 1)) {
    throw new RangeError('invalid field of view, aspect or margin');
  }
  const tanV = Math.tan((verticalFovDeg * Math.PI) / 360);
  const tanH = tanV * aspect;
  const ce = Math.cos(WATER_HOME_ELEVATION);
  const back: Vec3 = [ce * Math.sin(WATER_HOME_AZIMUTH), Math.sin(WATER_HOME_ELEVATION), ce * Math.cos(WATER_HOME_AZIMUTH)];
  // right = up_world x back (normalised), up = back x right
  const rl = Math.hypot(back[2], back[0]);
  const right: Vec3 = [back[2] / rl, 0, -back[0] / rl];
  const up: Vec3 = [back[1] * right[2] - back[2] * right[1], back[2] * right[0] - back[0] * right[2], back[0] * right[1] - back[1] * right[0]];
  const centre: Vec3 = [0, 0, (layout.frontZ + layout.backZ - layout.plate) / 2];
  const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  let distance = 0;
  for (const p of waterBoxCorners(layout)) {
    const rel: Vec3 = [p[0] - centre[0], p[1] - centre[1], p[2] - centre[2]];
    const z = dot(rel, back);
    distance = Math.max(distance, z + (Math.abs(dot(rel, right)) * margin) / tanH, z + (Math.abs(dot(rel, up)) * margin) / tanV);
  }
  return {
    position: [centre[0] + distance * back[0], centre[1] + distance * back[1], centre[2] + distance * back[2]],
    target: [centre[0], centre[1], centre[2]],
  };
}
