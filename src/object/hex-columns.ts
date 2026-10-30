// L1 "Feld -> Objekt" (CONCEPT §5, ROADMAP-#6 backend part): a planar height
// field on the axial hex layer becomes ONE closed, consistently oriented
// triangle mesh of hexagonal columns: the solid {0 <= z < h(q, r)} over the
// cells. Renderer-free; the same mesh feeds the independent gate
// (src/mesh/manifold.ts), meshHash and the GLB export.
//
// Why it is a 2-manifold: the three cells around a hex corner are pairwise
// adjacent, so at any height the corner's vertical line borders 0 or 2
// solid/empty cell pairs; walls therefore meet two at a time. T-junctions are
// avoided by giving every wall the third cell's height at each of its two
// corners as an extra vertex, and each wall is zipped between its two vertical
// sides, so no triangle has three collinear vertices.
//
// Determinism: corners are identified combinatorially (the sorted triple of
// the three cells around them), never by float coordinates; positions use only
// + - * / and sqrt(3) (grid.ts), all correctly rounded (ADR-003), and the
// emission order is the cell index order.
import { axialToCartesian, validateShape, type GridShape } from '../hex/grid.js';

export interface ColumnMesh {
  /** xyz triples, +Z up (the simulation frame; encodeGlb rotates to +Y up). */
  readonly positions: Float64Array;
  /** Counter-clockwise seen from outside: outward normals, positive signed volume. */
  readonly triangles: Uint32Array;
  /** Cells with height > 0. */
  readonly columns: number;
}

export interface ColumnGeometry {
  /** Hexagon circumradius = edge length, as in axialToCartesian and PrismGeometry. */
  readonly edgeLength: number;
}

/** Upper bound on the layer size; the mesh has at most ~38 triangles per cell. */
export const MAX_COLUMN_CELLS = 1 << 18;

// Neighbour directions ordered by the angle of their centre offset in the
// x-y plane of axialToCartesian (0, 60, ..., 300 degrees). Corner k lies at
// 30 + 60k degrees, between direction k and direction k + 1.
const DIRECTIONS = Object.freeze([
  [1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1],
] as const);

function direction(m: number): readonly [number, number] {
  return DIRECTIONS[((m % 6) + 6) % 6]!;
}

export function buildColumnMesh(heights: Float64Array, shape: GridShape, geometry: ColumnGeometry): ColumnMesh {
  validateShape(shape);
  if (shape.depth !== 1) throw new RangeError('a column mesh is built from one planar layer (depth 1)');
  const { width, height } = shape;
  if (width * height > MAX_COLUMN_CELLS) throw new RangeError(`column mesh limited to ${MAX_COLUMN_CELLS} cells`);
  if (!(heights instanceof Float64Array) || heights.length !== width * height) {
    throw new TypeError('heights must be a Float64Array of length width*height');
  }
  for (const value of heights) {
    if (!Number.isFinite(value) || value < 0) throw new RangeError('heights must be finite and >= 0');
  }
  const edgeLength = geometry.edgeLength;
  if (typeof edgeLength !== 'number' || !Number.isFinite(edgeLength) || !(edgeLength > 0)) {
    throw new RangeError('edgeLength must be a positive finite number');
  }

  // Cells outside the grid have height 0. Ids live on a grid padded by one ring.
  const stride = width + 2;
  const heightAt = (q: number, r: number): number =>
    q >= 0 && q < width && r >= 0 && r < height ? heights[r * width + q]! + 0 : 0; // + 0 turns -0 into 0
  const cellId = (q: number, r: number): number => (r + 1) * stride + (q + 1);

  const positions: number[] = [];
  const triangles: number[] = [];
  const vertexIndex = new Map<string, number>();

  // Corner k of cell (q, r): shared by the cell and its neighbours in
  // directions k and k + 1. Its position is the centroid of the three centres.
  const corner = (q: number, r: number, k: number): { key: string; q3: number; r3: number } => {
    const [aq, ar] = direction(k);
    const [bq, br] = direction(k + 1);
    const cells = [[q, r], [q + aq, r + ar], [q + bq, r + br]] as const;
    const ids = cells.map(([cq, cr]) => cellId(cq, cr)).sort((x, y) => x - y);
    return { key: ids.join(','), q3: 3 * q + aq + bq, r3: 3 * r + ar + br };
  };
  const vertex = (c: { key: string; q3: number; r3: number }, z: number): number => {
    const key = `${c.key}|${z}`;
    let index = vertexIndex.get(key);
    if (index === undefined) {
      // q3/r3 = 3 * centroid, an integer; derived from the cell triple, so the
      // three cells sharing the corner produce bit-identical coordinates.
      const [x, y] = axialToCartesian(c.q3 / 3, c.r3 / 3, edgeLength);
      index = positions.length / 3;
      positions.push(x, y, z);
      vertexIndex.set(key, index);
    }
    return index;
  };

  let columns = 0;
  for (let r = 0; r < height; r += 1) {
    for (let q = 0; q < width; q += 1) {
      const h = heightAt(q, r);
      if (h === 0) continue;
      columns += 1;
      const corners = [0, 1, 2, 3, 4, 5].map((k) => corner(q, r, k));
      const top = corners.map((c) => vertex(c, h));
      const bottom = corners.map((c) => vertex(c, 0));
      for (let k = 1; k < 5; k += 1) {
        triangles.push(top[0]!, top[k]!, top[k + 1]!); // CCW from above: +Z
        triangles.push(bottom[0]!, bottom[k + 1]!, bottom[k]!); // reversed: -Z
      }

      // One wall per edge, emitted by the taller cell (exactly one of the two).
      for (let m = 0; m < 6; m += 1) {
        const [dq, dr] = direction(m);
        const low = heightAt(q + dq, r + dr);
        if (low >= h) continue;
        // Edge from corner m-1 (P) to corner m (Q): CCW around this cell, so the
        // wall P(low) -> Q(low) -> Q(h) -> P(h) faces the lower neighbour.
        const [pq, pr] = direction(m - 1);
        const [nq, nr] = direction(m + 1);
        const p = corner(q, r, m - 1);
        const qc = corner(q, r, m);
        const side = (c: typeof p, third: number): number[] => {
          const levels = third > low && third < h ? [low, third, h] : [low, h];
          return levels.map((z) => vertex(c, z));
        };
        const left = side(p, heightAt(q + pq, r + pr));
        const right = side(qc, heightAt(q + nq, r + nr));
        const level = (index: number): number => positions[index * 3 + 2]!;
        let i = 0;
        let j = 0;
        while (i < left.length - 1 || j < right.length - 1) {
          const advanceRight = j < right.length - 1
            && (i === left.length - 1 || level(right[j + 1]!) <= level(left[i + 1]!));
          if (advanceRight) {
            triangles.push(left[i]!, right[j]!, right[j + 1]!);
            j += 1;
          } else {
            triangles.push(left[i]!, right[j]!, left[i + 1]!);
            i += 1;
          }
        }
      }
    }
  }

  return Object.freeze({
    positions: Float64Array.from(positions),
    triangles: Uint32Array.from(triangles),
    columns,
  });
}

/** Regular hexagon area for circumradius a: (3 sqrt(3) / 2) a^2. */
export function hexagonArea(edgeLength: number): number {
  return 1.5 * Math.sqrt(3) * edgeLength * edgeLength;
}
