export interface HexCoord3 { readonly q: number; readonly r: number; readonly z: number }
export interface GridShape { readonly width: number; readonly height: number; readonly depth: number }

const PLANAR_DIRECTIONS = Object.freeze([
  [1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1],
] as const);

function assertInteger(name: string, value: number): void {
  if (!Number.isSafeInteger(value)) throw new TypeError(`${name} must be a safe integer`);
}

export function validateShape(shape: GridShape): void {
  for (const [name, value] of Object.entries(shape)) {
    assertInteger(name, value);
    if (value <= 0) throw new RangeError(`${name} must be > 0`);
  }
  const cells = shape.width * shape.height * shape.depth;
  if (!Number.isSafeInteger(cells)) throw new RangeError('grid cell count exceeds safe integer range');
}

export function isInside(coord: HexCoord3, shape: GridShape): boolean {
  return Number.isSafeInteger(coord.q) && Number.isSafeInteger(coord.r) && Number.isSafeInteger(coord.z)
    && coord.q >= 0 && coord.q < shape.width
    && coord.r >= 0 && coord.r < shape.height
    && coord.z >= 0 && coord.z < shape.depth;
}

export function indexOf(coord: HexCoord3, shape: GridShape): number {
  validateShape(shape);
  if (!isInside(coord, shape)) throw new RangeError(`coordinate outside grid: ${JSON.stringify(coord)}`);
  return coord.z * shape.width * shape.height + coord.r * shape.width + coord.q;
}

export function coordOf(index: number, shape: GridShape): HexCoord3 {
  validateShape(shape);
  assertInteger('index', index);
  const size = shape.width * shape.height * shape.depth;
  if (index < 0 || index >= size) throw new RangeError(`index outside grid: ${index}`);
  const layerSize = shape.width * shape.height;
  const z = Math.floor(index / layerSize);
  const local = index - z * layerSize;
  return { q: local % shape.width, r: Math.floor(local / shape.width), z };
}

export function neighbors(coord: HexCoord3, shape: GridShape): readonly HexCoord3[] {
  validateShape(shape);
  if (!isInside(coord, shape)) throw new RangeError(`coordinate outside grid: ${JSON.stringify(coord)}`);
  const candidates: HexCoord3[] = PLANAR_DIRECTIONS.map(([dq, dr]) => ({ q: coord.q + dq, r: coord.r + dr, z: coord.z }));
  candidates.push({ q: coord.q, r: coord.r, z: coord.z - 1 }, { q: coord.q, r: coord.r, z: coord.z + 1 });
  return candidates.filter((candidate) => isInside(candidate, shape));
}

// Pointy-top axial <-> cartesian (Red Blob Games "Hexagonal Grids", axial layout).
// Forward:  x = radius * sqrt(3) * (q + r/2),  y = radius * (3/2) * r
// Inverse:  q = (sqrt(3)/3 * x - y/3) / radius, r = (2/3 * y) / radius
// The inverse is the exact analytic inverse of axialToCartesian (verified by the
// roundtrip test), matching Red Blob's canonical pointy-top pixel-to-axial.
export function axialToCartesian(q: number, r: number, radius = 1): readonly [number, number] {
  if (![q, r, radius].every(Number.isFinite) || radius <= 0) throw new RangeError('q/r must be finite and radius > 0');
  return [radius * Math.sqrt(3) * (q + r / 2), radius * 1.5 * r];
}

// Inverse of axialToCartesian. Returns fractional axial coordinates; snap to a
// cell with hexRound (cube rounding) when mapping arbitrary points, or Math.round
// when inverting exact cell centres (see roundtrip test).
export function cartesianToAxial(x: number, y: number, radius = 1): readonly [number, number] {
  if (![x, y, radius].every(Number.isFinite) || radius <= 0) throw new RangeError('x/y must be finite and radius > 0');
  const q = (Math.sqrt(3) / 3 * x - y / 3) / radius;
  const r = (2 / 3 * y) / radius;
  return [q, r];
}

// Cube rounding for fractional axial coordinates (Red Blob Games). Rounds a
// fractional (q, r) to the nearest integer hex while preserving q + r + s = 0.
export function hexRound(q: number, r: number): readonly [number, number] {
  if (![q, r].every(Number.isFinite)) throw new RangeError('q/r must be finite');
  const s = -q - r;
  let rq = Math.round(q);
  let rr = Math.round(r);
  const rs = Math.round(s);
  const dq = Math.abs(rq - q);
  const dr = Math.abs(rr - r);
  const ds = Math.abs(rs - s);
  if (dq > dr && dq > ds) rq = -rr - rs;
  else if (dr > ds) rr = -rq - rs;
  // + 0 normalises -0 (Math.round(-0.2) === -0) so outputs are canonical.
  return [rq + 0, rr + 0];
}
