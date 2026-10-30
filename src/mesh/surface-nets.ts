import { createHash } from 'node:crypto';
import { exactProductGreater, stableCrossingFraction } from './robust-decider.js';
import { axialToCartesian, validateShape, type GridShape } from '../hex/grid.js';
import type { PrismGeometry } from '../core/fvm.js';

/**
 * Surface Nets on the hex-prism dual (ROADMAP-#11, ADR-003 E3, docs/SURFACE_NETS.md).
 *
 * Samples live at prism-cell centres. Three mutually adjacent columns form a
 * triangle of the planar dual lattice, so the dual cells are triangular prisms
 * (6 corners, 9 edges, 2 triangle faces + 3 quad faces). Every lattice edge is
 * one of the 8 neighbour axes (6 lateral + 2 vertical): a sign-changing lateral
 * edge is surrounded by 4 dual cells (quad), a vertical edge by 6 (hexagon).
 *
 * 'per-component' (default) places one vertex per connected surface component
 * inside a dual cell instead of one per cell. Components are formed by pairing
 * the crossing edges on every dual face; ambiguous quad faces are resolved with
 * the asymptotic decider, which depends only on the face's four samples and is
 * therefore identical for both cells sharing the face. Each crossing edge lies
 * on exactly two faces of its (convex) cell, so every component is a cycle and
 * the output is an edge- and vertex-manifold, consistently oriented surface.
 * The grid is padded by one virtual layer of `outsideValue`, so the surface is
 * closed. 'per-cell' is classic Surface Nets and exists as the negative control.
 */
export type VertexMode = 'per-component' | 'per-cell';

/**
 * Crossing fractions are clamped to [CROSSING_INSET, 1 - CROSSING_INSET].
 * A sample on (or within rounding of) the iso level gave t = 0 or 1, i.e. a
 * crossing ON the lattice corner shared by up to six dual cells; their
 * vertices then coincided and the surface touched itself although it was
 * combinatorially manifold (exact gate: 64/400 fuzz meshes, the finest sphere
 * of the refinement study; also the 488 zero-area triangles of the corpus).
 * With the inset every vertex is a strict convex combination of edge-interior
 * points, so it lies in the open dual cell and cells cannot share it. 2^-12 of
 * an edge stays far above float32 resolution after export and far below the
 * O(h^2) discretisation error. Ordinary crossings are untouched.
 */
export const CROSSING_INSET = 2 ** -12;

export interface SurfaceNetsOptions {
  /** Iso level. A sample is inside iff value < iso (ties count as outside). */
  readonly iso?: number;
  /** Value of the virtual padding layer; must be >= iso. Default iso + 1. */
  readonly outsideValue?: number;
  readonly vertexMode?: VertexMode;
}

export interface IsoMesh {
  /** Vertex positions, xyz interleaved, z = layer * height (right-handed, z up). */
  readonly positions: Float64Array;
  /** Counter-clockwise triangles seen from outside (normals point to value >= iso). */
  readonly triangles: Uint32Array;
  readonly polygons: number;
  /** Quad faces whose corner signs alternate and needed the asymptotic decider. */
  readonly ambiguousFaces: number;
  /** Dual cells that carry more than one vertex (vertex splitting applied). */
  readonly splitCells: number;
  /**
   * Ambiguous faces where the same two patches meet along both face segments.
   * The dual edge would be doubled (non-manifold), so each segment gets its own
   * bridge vertex on the face (the DMC "cases 17/20" defect class).
   */
  readonly bridgedFaces: number;
}

// Local corners: 0-2 = triangle at layer z, 3-5 = same triangle at layer z + 1.
const EDGE_CORNERS: readonly (readonly [number, number])[] = [
  [0, 1], [1, 2], [2, 0], [3, 4], [4, 5], [5, 3], [0, 3], [1, 4], [2, 5],
];
const TRIANGLE_FACE_EDGES: readonly (readonly number[])[] = [[0, 1, 2], [3, 4, 5]];
// Side quad i spans corners (i, j, j+3, i+3) with j = i+1 mod 3; edge k joins corner k and k+1.
const QUAD_FACES = [0, 1, 2].map((i) => {
  const j = (i + 1) % 3;
  return { corners: [i, j, j + 3, i + 3] as const, edges: [i, 6 + j, 3 + i, 6 + i] as const };
});

interface FaceSegment {
  readonly id: number;
  readonly keys: readonly [number, number];
  readonly vertex: number;
  readonly midpoint: readonly number[];
}

interface Bridge {
  readonly u: number;
  readonly v: number;
  readonly vertex: number;
}

interface EdgeIncidence {
  /** Sum of the dual triangle's three axial vertices (3 x centroid, exact integers). */
  readonly cq: number;
  readonly cr: number;
  /** Lower layer of the dual prism slab. */
  readonly slab: number;
  readonly vertex: number;
}

function assertFinite(name: string, value: number): void {
  if (!Number.isFinite(value)) throw new RangeError(`${name} must be finite`);
}

function validateInputs(field: Float64Array, shape: GridShape, geometry: PrismGeometry): void {
  validateShape(shape);
  if (!(field instanceof Float64Array)) throw new TypeError('field must be a Float64Array');
  if (field.length !== shape.width * shape.height * shape.depth) {
    throw new RangeError('field length does not match shape');
  }
  for (const value of field) {
    if (!Number.isFinite(value)) throw new RangeError('field must contain only finite values');
  }
  for (const [name, value] of [['edgeLength', geometry.edgeLength], ['height', geometry.height]] as const) {
    if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${name} must be finite and > 0`);
  }
}

function find(parent: number[], index: number): number {
  let root = index;
  while (parent[root] !== root) root = parent[root] ?? root;
  return root;
}

function union(parent: number[], left: number, right: number): void {
  const a = find(parent, left);
  const b = find(parent, right);
  // Smaller root wins so component labelling is order-independent.
  if (a < b) parent[b] = a;
  else if (b < a) parent[a] = b;
}

export function extractSurfaceNets(
  field: Float64Array,
  shape: GridShape,
  geometry: PrismGeometry,
  options: SurfaceNetsOptions = {},
): IsoMesh {
  validateInputs(field, shape, geometry);
  const iso = options.iso ?? 0;
  assertFinite('iso', iso);
  const outsideValue = options.outsideValue ?? iso + 1;
  assertFinite('outsideValue', outsideValue);
  // The padded grid must be strictly outside: outsideValue === iso creates
  // exact-tie boundary samples and can collapse exported float32 triangles.
  // At large iso, the default iso+1 may round back to iso; fail closed.
  if (!(outsideValue > iso)) throw new RangeError('outsideValue must be strictly > iso');
  const vertexMode = options.vertexMode ?? 'per-component';
  if (vertexMode !== 'per-component' && vertexMode !== 'per-cell') throw new RangeError('unknown vertexMode');

  const { width, height, depth } = shape;
  const pw = width + 2;
  const ph = height + 2;
  const pd = depth + 2;
  const paddedSize = pw * ph * pd;
  // R7: the public extractor needs its own resource gate; callers may bypass
  // bakeIsoTieSafely, so its pre-extraction budget cannot be the only guard.
  // This conservative LOCAL budget is not a promise of large-grid support.
  if (!Number.isSafeInteger(paddedSize) || paddedSize > 250_000) {
    throw new RangeError('padded grid exceeds local extractor resource budget');
  }
  if (!Number.isSafeInteger(paddedSize * paddedSize)) throw new RangeError('grid too large for edge keys');
  const paddedIndex = (q: number, r: number, z: number): number => ((z + 1) * ph + (r + 1)) * pw + (q + 1);

  // g = value - iso on the padded grid; inside <=> g < 0.
  if (!Number.isFinite(outsideValue - iso)) throw new RangeError('outsideValue - iso overflows the float range');
  const g = new Float64Array(paddedSize).fill(outsideValue - iso);
  for (let z = 0; z < depth; z += 1) {
    for (let r = 0; r < height; r += 1) {
      for (let q = 0; q < width; q += 1) {
        const shifted = (field[(z * height + r) * width + q] ?? 0) - iso;
        if (!Number.isFinite(shifted)) throw new RangeError('field - iso overflows the float range');
        g[paddedIndex(q, r, z)] = shifted;
      }
    }
  }

  const positions: number[] = [];
  const incidences = new Map<number, EdgeIncidence[]>();
  const faceVisits = new Map<string, (readonly [FaceSegment, FaceSegment])[]>();
  let ambiguousVisits = 0;
  let splitCells = 0;

  const triQ = [0, 0, 0];
  const triR = [0, 0, 0];
  const cornerIndex = [0, 0, 0, 0, 0, 0];
  const cornerG = [0, 0, 0, 0, 0, 0];
  const cornerXyz = new Float64Array(18);
  const crossingXyz = new Float64Array(27);

  for (let z = -1; z < depth; z += 1) {
    for (let r = -1; r < height; r += 1) {
      for (let q = -1; q < width; q += 1) {
        for (let type = 0; type < 2; type += 1) {
          // Up triangle: (q,r) (q+1,r) (q,r+1). Down triangle: (q+1,r) (q+1,r+1) (q,r+1).
          if (type === 0) {
            triQ[0] = q; triR[0] = r; triQ[1] = q + 1; triR[1] = r; triQ[2] = q; triR[2] = r + 1;
          } else {
            triQ[0] = q + 1; triR[0] = r; triQ[1] = q + 1; triR[1] = r + 1; triQ[2] = q; triR[2] = r + 1;
          }
          let insideMask = 0;
          for (let corner = 0; corner < 6; corner += 1) {
            const k = corner % 3;
            const index = paddedIndex(triQ[k] ?? 0, triR[k] ?? 0, z + (corner < 3 ? 0 : 1));
            cornerIndex[corner] = index;
            const value = g[index] ?? 0;
            cornerG[corner] = value;
            if (value < 0) insideMask |= 1 << corner;
          }
          if (insideMask === 0 || insideMask === 0b111111) continue;

          const inside = (corner: number): boolean => ((insideMask >> corner) & 1) === 1;
          const crossing = EDGE_CORNERS.map(([a, b]) => inside(a) !== inside(b));
          const parent = [0, 1, 2, 3, 4, 5, 6, 7, 8];
          const ambiguousSegments: (readonly (readonly [number, number])[])[] = [];

          if (vertexMode === 'per-cell') {
            let first = -1;
            for (let edge = 0; edge < 9; edge += 1) {
              if (!crossing[edge]) continue;
              if (first < 0) first = edge;
              else union(parent, first, edge);
            }
          } else {
            for (const edges of TRIANGLE_FACE_EDGES) {
              const crossed = edges.filter((edge) => crossing[edge]);
              if (crossed.length === 2) union(parent, crossed[0] ?? 0, crossed[1] ?? 0);
            }
            for (const face of QUAD_FACES) {
              const crossed = face.edges.filter((edge) => crossing[edge]);
              if (crossed.length === 2) {
                union(parent, crossed[0] ?? 0, crossed[1] ?? 0);
              } else if (crossed.length === 4) {
                ambiguousVisits += 1;
                const gc = face.corners.map((corner) => cornerG[corner] ?? 0);
                const c0Inside = inside(face.corners[0]);
                // R6 hardening: exact comparison of the represented binary64 values.
                // Naive products can both underflow to 0 or overflow to Infinity,
                // changing topology without changing the sign configuration.
                // Equality retains the same deterministic outside-decider tie policy.
                const insideConnected = c0Inside
                  ? exactProductGreater(Math.abs(gc[0] ?? 0), Math.abs(gc[2] ?? 0), Math.abs(gc[1] ?? 0), Math.abs(gc[3] ?? 0))
                  : exactProductGreater(Math.abs(gc[1] ?? 0), Math.abs(gc[3] ?? 0), Math.abs(gc[0] ?? 0), Math.abs(gc[2] ?? 0));
                const cutCorners = insideConnected === c0Inside ? [1, 3] : [0, 2];
                const segments = cutCorners.map((k) => [face.edges[(k + 3) % 4] ?? 0, face.edges[k] ?? 0] as const);
                for (const [left, right] of segments) union(parent, left, right);
                ambiguousSegments.push(segments);
              }
            }
          }

          for (let corner = 0; corner < 6; corner += 1) {
            const k = corner % 3;
            const [x, y] = axialToCartesian(triQ[k] ?? 0, triR[k] ?? 0, geometry.edgeLength);
            cornerXyz[corner * 3] = x;
            cornerXyz[corner * 3 + 1] = y;
            cornerXyz[corner * 3 + 2] = (z + (corner < 3 ? 0 : 1)) * geometry.height;
          }

          const rootVertex = new Map<number, number>();
          const sums: number[][] = [];
          const edgeVertex = new Array<number>(9).fill(-1);
          const edgeKey = new Array<number>(9).fill(-1);
          for (let edge = 0; edge < 9; edge += 1) {
            if (!crossing[edge]) continue;
            const root = find(parent, edge);
            let slot = rootVertex.get(root);
            if (slot === undefined) {
              slot = sums.length;
              rootVertex.set(root, slot);
              sums.push([0, 0, 0, 0]);
            }
            const [a, b] = EDGE_CORNERS[edge] ?? [0, 0];
            const ga = cornerG[a] ?? 0;
            const gb = cornerG[b] ?? 0;
            // Signs differ and the inside sample is < 0, so ga - gb != 0 and t lies in [0, 1].
            // Retain the original fast path for unchanged normal-scale outputs,
            // but handle ga - gb overflow for finite opposite-sign endpoints.
            const t = Math.min(Math.max(stableCrossingFraction(ga, gb), CROSSING_INSET), 1 - CROSSING_INSET);
            const sum = sums[slot] ?? [0, 0, 0, 0];
            for (let axis = 0; axis < 3; axis += 1) {
              const pa = cornerXyz[a * 3 + axis] ?? 0;
              const pb = cornerXyz[b * 3 + axis] ?? 0;
              const point = pa + t * (pb - pa);
              crossingXyz[edge * 3 + axis] = point;
              sum[axis] = (sum[axis] ?? 0) + point;
            }
            sum[3] = (sum[3] ?? 0) + 1;
            edgeVertex[edge] = slot;
            const ia = cornerIndex[a] ?? 0;
            const ib = cornerIndex[b] ?? 0;
            edgeKey[edge] = Math.min(ia, ib) * paddedSize + Math.max(ia, ib);
          }
          if (sums.length > 1) splitCells += 1;

          // The vertex is a convex combination of points on the cell's edges, so it
          // stays inside the convex dual prism: vertex clamping holds by construction.
          // With CROSSING_INSET the points are edge-interior, so it is the OPEN prism.
          const baseVertex = positions.length / 3;
          for (const sum of sums) {
            const count = sum[3] ?? 1;
            positions.push((sum[0] ?? 0) / count, (sum[1] ?? 0) / count, (sum[2] ?? 0) / count);
          }

          for (const segments of ambiguousSegments) {
            const [first, second] = segments
              .map(([left, right]) => ({
                id: Math.min(edgeKey[left] ?? 0, edgeKey[right] ?? 0),
                keys: [edgeKey[left] ?? 0, edgeKey[right] ?? 0] as const,
                vertex: baseVertex + (edgeVertex[left] ?? 0),
                midpoint: [0, 1, 2].map((axis) =>
                  ((crossingXyz[left * 3 + axis] ?? 0) + (crossingXyz[right * 3 + axis] ?? 0)) / 2),
              }))
              .sort((left, right) => left.id - right.id);
            if (first === undefined || second === undefined) continue;
            const faceId = `${first.id}:${second.id}`;
            let visits = faceVisits.get(faceId);
            if (visits === undefined) {
              visits = [];
              faceVisits.set(faceId, visits);
            }
            visits.push([first, second]);
          }

          const cq = (triQ[0] ?? 0) + (triQ[1] ?? 0) + (triQ[2] ?? 0);
          const cr = (triR[0] ?? 0) + (triR[1] ?? 0) + (triR[2] ?? 0);
          for (let edge = 0; edge < 9; edge += 1) {
            const slot = edgeVertex[edge] ?? -1;
            if (slot < 0) continue;
            const key = edgeKey[edge] ?? 0;
            let list = incidences.get(key);
            if (list === undefined) {
              list = [];
              incidences.set(key, list);
            }
            list.push({ cq, cr, slab: z, vertex: baseVertex + slot });
          }
        }
      }
    }
  }

  // Both cells of an ambiguous face derive the same segments (the decider only
  // reads the face's samples), so each face is visited exactly twice.
  const bridges = new Map<number, Bridge[]>();
  const bridgeVertices = new Set<number>();
  let bridgedFaces = 0;
  for (const visits of faceVisits.values()) {
    const [near, far] = visits;
    if (visits.length !== 2 || near === undefined || far === undefined) {
      throw new Error(`internal: ambiguous face visited ${visits.length} times`);
    }
    if (near[0].vertex !== near[1].vertex || far[0].vertex !== far[1].vertex) continue;
    bridgedFaces += 1;
    for (const segment of near) {
      const vertex = positions.length / 3;
      positions.push(...segment.midpoint);
      bridgeVertices.add(vertex);
      for (const key of segment.keys) {
        let list = bridges.get(key);
        if (list === undefined) {
          list = [];
          bridges.set(key, list);
        }
        list.push({ u: near[0].vertex, v: far[0].vertex, vertex });
      }
    }
  }

  const decode = (index: number): readonly [number, number, number] => {
    const q = index % pw;
    const rest = (index - q) / pw;
    const r = rest % ph;
    return [q - 1, r - 1, (rest - r) / ph - 1];
  };

  const triangles: number[] = [];
  let polygons = 0;
  const keys = [...incidences.keys()].sort((left, right) => left - right);
  for (const key of keys) {
    const list = incidences.get(key) ?? [];
    const a = Math.floor(key / paddedSize);
    const b = key - a * paddedSize;
    const [aq, ar, az] = decode(a);
    const [bq, br] = decode(b);
    let ring: number[];
    if (aq === bq && ar === br) {
      // Vertical edge (a is the lower sample): order the 6 dual cells counter-clockwise
      // seen from +z. Axial -> cartesian has positive determinant, so the cyclic
      // order can be decided with exact integer cross products in axial coordinates.
      if (list.length !== 6) throw new Error(`internal: vertical edge with ${list.length} dual cells`);
      const half = (wq: number, wr: number): number => (wr > 0 || (wr === 0 && wq > 0) ? 0 : 1);
      ring = [...list].sort((left, right) => {
        const lq = left.cq - 3 * aq;
        const lr = left.cr - 3 * ar;
        const rq = right.cq - 3 * aq;
        const rr = right.cr - 3 * ar;
        const halves = half(lq, lr) - half(rq, rr);
        return halves !== 0 ? halves : rq * lr - rr * lq;
      }).map((entry) => entry.vertex);
    } else {
      // Lateral edge a -> b: order left-up, right-up, right-down, left-down, which
      // has its right-hand normal along a -> b ("left" = d rotated +90 deg about z).
      if (list.length !== 4) throw new Error(`internal: lateral edge with ${list.length} dual cells`);
      const dq = bq - aq;
      const dr = br - ar;
      const slot = (entry: EdgeIncidence): number => {
        const left = dq * (entry.cr - 3 * ar) - dr * (entry.cq - 3 * aq) > 0;
        const up = entry.slab === az;
        return up ? (left ? 0 : 1) : (left ? 3 : 2);
      };
      ring = [-1, -1, -1, -1];
      for (const entry of list) ring[slot(entry)] = entry.vertex;
      if (ring.includes(-1)) throw new Error('internal: lateral edge incidence is not a 2x2 ring');
    }
    // Outward normal points from the inside sample to the outside sample.
    if (!((g[a] ?? 0) < 0)) ring.reverse();
    for (const bridge of bridges.get(key) ?? []) {
      const at = ring.findIndex((vertex, slot) => {
        const next = ring[(slot + 1) % ring.length];
        return (vertex === bridge.u && next === bridge.v) || (vertex === bridge.v && next === bridge.u);
      });
      if (at < 0) throw new Error('internal: bridged patches are not adjacent in the edge ring');
      ring.splice(at + 1, 0, bridge.vertex);
    }
    // Fan from a bridge vertex when there is one: a fan from P would recreate the
    // P-Q diagonal in every ring of the bridged face, i.e. the doubled edge again.
    const apex = ring.findIndex((vertex) => bridgeVertices.has(vertex));
    if (apex > 0) ring = [...ring.slice(apex), ...ring.slice(0, apex)];
    for (let corner = 1; corner + 1 < ring.length; corner += 1) {
      triangles.push(ring[0] ?? 0, ring[corner] ?? 0, ring[corner + 1] ?? 0);
    }
    polygons += 1;
  }

  // R7: finite input parameters do not guarantee finite Cartesian vertices.
  // E.g. axial radius 1e308 at a nonzero lattice coordinate can overflow or
  // interpolate Infinity-Infinity into NaN. Never return such an IsoMesh.
  if (positions.some((coordinate) => !Number.isFinite(coordinate))) {
    throw new RangeError('non-finite Cartesian vertex after surface extraction');
  }
  return Object.freeze({
    positions: Float64Array.from(positions),
    triangles: Uint32Array.from(triangles),
    polygons,
    ambiguousFaces: ambiguousVisits / 2,
    splitCells,
    bridgedFaces,
  });
}

/** SHA-256 over a canonical little-endian encoding (R1/R3 regression anchor). */
export function meshHash(mesh: Pick<IsoMesh, 'positions' | 'triangles'>): string {
  const header = JSON.stringify({
    schema: 'golhex-mesh-hash-v1',
    vertices: mesh.positions.length / 3,
    triangles: mesh.triangles.length / 3,
    encoding: 'f64le-xyz+u32le-tri',
  });
  const bytes = new DataView(new ArrayBuffer(mesh.positions.length * 8 + mesh.triangles.length * 4));
  mesh.positions.forEach((value, index) => bytes.setFloat64(index * 8, value, true));
  const offset = mesh.positions.length * 8;
  mesh.triangles.forEach((value, index) => bytes.setUint32(offset + index * 4, value, true));
  return createHash('sha256').update(header, 'utf8').update('\0').update(new Uint8Array(bytes.buffer)).digest('hex');
}
