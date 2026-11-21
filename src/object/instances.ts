// L1 viewer data contract (ROADMAP-#6): a planar height field drives ONE fixed
// THREE.InstancedMesh of hexagonal prisms. Per tick only the instance matrices
// and colours change; the prism geometry is built once and never rebuilt.
//
// Renderer-free and browser-safe: no node:* imports, no DOM. A renderer copies
// `matrices` into InstancedMesh.instanceMatrix.array (itemSize 16) and
// `colors` into instanceColor.array (itemSize 3), then sets needsUpdate.
//
// Frame: glTF/three.js +Y up, the same rotation as encodeGlb, (x, y, z)_sim ->
// (x, z, -y). Matrices are column-major (the layout of three.js
// Matrix4.elements and of glTF). Instance i is cell i in the canonical index
// order I = r*W + q (ADR-002), so the buffer layout never depends on the data.
//
// Determinism (R3, ADR-003): matrices use only *, + and sqrt(3) (correctly
// rounded), then Math.fround; colours use only +, -, *, / on literal constants.
// No Math.pow/sin/cos, no data-dependent ordering.
import { axialToCartesian, validateShape, type GridShape } from '../hex/grid.js';
import { MAX_COLUMN_CELLS } from './hex-columns.js';

export const INSTANCE_LAYOUT = 'golhex-hex-instances-v1' as const;
export const MATRIX_STRIDE = 16;
export const COLOR_STRIDE = 3;

// Same neighbour order as hex-columns.ts: corner k lies between direction k
// and k + 1, at 30 + 60k degrees, counter-clockwise seen from +Z.
const DIRECTIONS = Object.freeze([
  [1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1],
] as const);

export interface PrismTemplate {
  /** xyz triples in the +Y-up frame: unit circumradius, base y = 0, top y = 1. */
  readonly positions: Float64Array;
  /** Counter-clockwise seen from outside (outward normals), 20 triangles. */
  readonly triangles: Uint32Array;
}

/**
 * The single shared geometry: a hexagonal prism with circumradius 1, base at
 * height 0 and top at height 1. Corner k is the centroid offset of the three
 * cells around corner k of hex-columns.ts, so a scaled, translated instance
 * reproduces the column mesh's corner positions (up to rounding, see tests).
 */
export function prismTemplate(): PrismTemplate {
  const sim: number[] = [];
  for (const level of [1, 0]) {
    for (let k = 0; k < 6; k += 1) {
      const [aq, ar] = DIRECTIONS[k]!;
      const [bq, br] = DIRECTIONS[(k + 1) % 6]!;
      const [x, y] = axialToCartesian((aq + bq) / 3, (ar + br) / 3, 1);
      sim.push(x, y, level);
    }
  }
  const positions = new Float64Array(sim.length);
  for (let v = 0; v < sim.length / 3; v += 1) {
    positions[v * 3] = sim[v * 3]!;
    positions[v * 3 + 1] = sim[v * 3 + 2]!;
    positions[v * 3 + 2] = -sim[v * 3 + 1]! + 0; // + 0: no -0 in the template
  }
  // Top = vertices 0..5, bottom = 6..11. The rotation is proper (det +1), so the
  // counter-clockwise sim-frame winding of hex-columns.ts stays outward.
  const triangles: number[] = [];
  for (let k = 1; k < 5; k += 1) {
    triangles.push(0, k, k + 1);
    triangles.push(6, 6 + k + 1, 6 + k);
  }
  for (let k = 0; k < 6; k += 1) {
    const n = (k + 1) % 6;
    triangles.push(6 + k, 6 + n, n, 6 + k, n, k);
  }
  return Object.freeze({ positions, triangles: Uint32Array.from(triangles) });
}

export interface InstanceLayout {
  readonly layout: typeof INSTANCE_LAYOUT;
  readonly shape: GridShape;
  readonly edgeLength: number;
  /** Cell centres (x, z) in the +Y-up frame, two per instance; static. */
  readonly centres: Float64Array;
}

export function createInstanceLayout(shape: GridShape, edgeLength: number): InstanceLayout {
  validateShape(shape);
  if (shape.depth !== 1) throw new RangeError('an instance layout is built from one planar layer (depth 1)');
  const count = shape.width * shape.height;
  if (count > MAX_COLUMN_CELLS) throw new RangeError(`instance layout limited to ${MAX_COLUMN_CELLS} cells`);
  if (typeof edgeLength !== 'number' || !Number.isFinite(edgeLength) || !(edgeLength > 0)) {
    throw new RangeError('edgeLength must be a positive finite number');
  }
  if (!Number.isFinite(Math.fround(edgeLength)) || Math.fround(edgeLength) === 0) {
    throw new RangeError('edgeLength is not representable as a positive float32');
  }
  const centres = new Float64Array(count * 2);
  for (let r = 0; r < shape.height; r += 1) {
    for (let q = 0; q < shape.width; q += 1) {
      const [x, y] = axialToCartesian(q, r, edgeLength);
      // Centres go into a Float32Array: an overflow there would silently become
      // +-Infinity in the instance matrix (found by probe P1, 2026-11-09).
      // The corners reach one circumradius beyond the centre, so the extent is checked.
      if (!Number.isFinite(Math.fround(Math.abs(x) + edgeLength)) || !Number.isFinite(Math.fround(Math.abs(y) + edgeLength))) {
        throw new RangeError('cell centres are not representable as float32 (edgeLength too large for this grid)');
      }
      const i = r * shape.width + q;
      centres[i * 2] = x;
      centres[i * 2 + 1] = -y + 0;
    }
  }
  return Object.freeze({
    layout: INSTANCE_LAYOUT,
    shape: Object.freeze({ width: shape.width, height: shape.height, depth: 1 }),
    edgeLength,
    centres,
  });
}

function assertBuffer(name: string, buffer: Float32Array, length: number): void {
  if (!(buffer instanceof Float32Array) || buffer.length !== length) {
    throw new RangeError(`${name} must be a Float32Array of length ${length}`);
  }
}

/**
 * Writes one column-major 4x4 matrix per cell into `out`:
 *   [a 0 0 0 | 0 h 0 0 | 0 0 a 0 | cx 0 cz 1]
 * i.e. scale (a, h, a) then translate to the cell centre. A cell with height 0
 * (exactly 0, or > 0 but 0 after float32 rounding) gets a zero linear part
 * (collapsed to its centre, nothing rasterised), so the
 * instance count stays fixed and no z-fighting flat cap appears.
 * Fails closed on negative, non-finite or float32-overflowing heights.
 */
export function writeInstanceMatrices(heights: Float64Array, layout: InstanceLayout, out: Float32Array): Float32Array {
  const count = layout.shape.width * layout.shape.height;
  if (!(heights instanceof Float64Array) || heights.length !== count) {
    throw new RangeError(`heights must be a Float64Array of length ${count}`);
  }
  assertBuffer('matrices', out, count * MATRIX_STRIDE);
  const a = Math.fround(layout.edgeLength);
  for (let i = 0; i < count; i += 1) {
    const h = heights[i]!;
    if (!Number.isFinite(h) || h < 0) throw new RangeError(`height ${i} must be finite and >= 0`);
    const hf = Math.fround(h);
    if (!Number.isFinite(hf)) throw new RangeError(`height ${i} is not representable as float32`);
    // Decided on the float32 value (Issue #39 F3): a height > 0 that rounds to
    // 0 in float32 (e.g. 1e-46) collapses like an exact 0 instead of leaving a
    // flat, z-fighting cap scaled (a, 0, a).
    const s = hf === 0 ? 0 : a;
    const o = i * MATRIX_STRIDE;
    out.fill(0, o, o + MATRIX_STRIDE);
    out[o] = s;
    out[o + 5] = hf;
    out[o + 10] = s;
    out[o + 12] = layout.centres[i * 2]!;
    out[o + 14] = layout.centres[i * 2 + 1]!;
    out[o + 15] = 1;
  }
  return out;
}

// Viridis stops (sRGB #440154 #3b528b #21918c #5ec962 #fde725) converted once,
// offline, to linear sRGB (IEC 61966-2-1) and stored as literals: three.js
// treats raw instanceColor data as linear working colour space.
const PALETTE = Object.freeze([
  [0.057805, 0.000304, 0.088656],
  [0.043735, 0.084376, 0.258183],
  [0.015209, 0.283149, 0.262251],
  [0.111932, 0.584078, 0.122139],
  [0.982251, 0.799103, 0.0185],
] as const);

export interface ColorDomain {
  readonly min: number;
  readonly max: number;
}

export function validateColorDomain(domain: ColorDomain): void {
  if (!domain || !Number.isFinite(domain.min) || !Number.isFinite(domain.max) || !(domain.max > domain.min)) {
    throw new RangeError('colour domain must be finite with max > min');
  }
  if (!Number.isFinite(domain.max - domain.min)) throw new RangeError('colour domain width overflows');
}

/** Linear-sRGB colour of value v on a fixed domain (clamped); a fixed domain keeps colours from flickering per tick. */
export function colorOf(value: number, domain: ColorDomain): readonly [number, number, number] {
  let t = (value - domain.min) / (domain.max - domain.min);
  if (!(t > 0)) t = 0; // also maps NaN to the low end; heights are validated elsewhere
  if (t >= 1) {
    // lo + 1 * (hi - lo) is not always hi in binary64; the top stop is returned exactly.
    const top = PALETTE[PALETTE.length - 1]!;
    return [top[0], top[1], top[2]];
  }
  const scaled = t * (PALETTE.length - 1);
  const k = Math.min(PALETTE.length - 2, Math.floor(scaled));
  const f = scaled - k;
  const lo = PALETTE[k]!;
  const hi = PALETTE[k + 1]!;
  return [lo[0] + f * (hi[0] - lo[0]), lo[1] + f * (hi[1] - lo[1]), lo[2] + f * (hi[2] - lo[2])];
}

export function writeInstanceColors(values: Float64Array, domain: ColorDomain, out: Float32Array): Float32Array {
  validateColorDomain(domain);
  if (!(values instanceof Float64Array)) throw new TypeError('values must be a Float64Array');
  assertBuffer('colors', out, values.length * COLOR_STRIDE);
  for (let i = 0; i < values.length; i += 1) {
    const value = values[i]!;
    if (!Number.isFinite(value)) throw new RangeError(`value ${i} must be finite`);
    const [r, g, b] = colorOf(value, domain);
    out[i * 3] = r;
    out[i * 3 + 1] = g;
    out[i * 3 + 2] = b;
  }
  return out;
}

/** Applies a column-major 4x4 matrix to a point (test/audit helper; float64). */
export function transformPoint(matrices: Float32Array, instance: number, x: number, y: number, z: number): [number, number, number] {
  const m = (j: number): number => matrices[instance * MATRIX_STRIDE + j]!;
  return [
    m(0) * x + m(4) * y + m(8) * z + m(12),
    m(1) * x + m(5) * y + m(9) * z + m(13),
    m(2) * x + m(6) * y + m(10) * z + m(14),
  ];
}
