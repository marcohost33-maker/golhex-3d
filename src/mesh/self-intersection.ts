/**
 * Geometric self-intersection gate (todo P2): does any pair of triangles of a
 * mesh intersect anywhere other than in the vertices/edge they share by index?
 * The combinatorial gate (manifold.ts) cannot see this; a surface can be
 * closed and oriented and still pass through itself.
 *
 * Exact: every finite double is an integer multiple of 2^-1074, so all
 * predicates below are evaluated on BigInt integers (after removing the common
 * power of two) and have no rounding error and no epsilon. The decision is the
 * one for the stored binary64 coordinates, not for a rounded copy.
 *
 * Case analysis for a candidate pair (T1, T2):
 * - no shared vertex: they intersect iff an edge of one meets the other
 *   (closed sets; coplanar containment is caught because the inner triangle's
 *   edges lie inside the outer one);
 * - one shared vertex v, T1 = (v,a,b), T2 = (v,c,d): they meet beyond v iff
 *   segment ab meets T2 or segment cd meets T1 (the overlap is a convex set
 *   containing v; its far boundary lies on ab or cd);
 * - a shared edge uv: non-coplanar triangles meet exactly in uv; coplanar ones
 *   overlap iff their opposite vertices lie on the same side of uv (a fold);
 * - three shared vertices: a duplicate triangle (reported by inspectMesh).
 */
import { binary64Units } from '../audit/binary64-exact.js';

type P3 = readonly [bigint, bigint, bigint];
type P2 = readonly [bigint, bigint];

export interface SelfIntersectionReport {
  readonly triangles: number;
  /** Pairs whose bounding boxes overlap and that went through the exact test. */
  readonly candidatePairs: number;
  readonly intersectingPairs: number;
  /**
   * Distinct vertex indices at exactly the same coordinates (vertices minus
   * distinct positions). Each such pair is a point where the surface touches
   * itself; the pairs of triangles around it are counted as intersecting.
   */
  readonly coincidentVertices: number;
  /** Triangles with an exactly zero normal; skipped (inspectMesh reports them too). */
  readonly degenerateTriangles: number;
  /** Up to 16 offending pairs (triangle indices), for diagnosis. */
  readonly examples: readonly (readonly [number, number])[];
}

/** Upper bound on triangles; the broad phase is a sort-and-sweep on x. */
export const MAX_SELF_INTERSECTION_TRIANGLES = 200_000;

const sign = (x: bigint): number => (x > 0n ? 1 : x < 0n ? -1 : 0);

function orient3d(a: P3, b: P3, c: P3, d: P3): number {
  const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2];
  const cx = c[0] - a[0], cy = c[1] - a[1], cz = c[2] - a[2];
  const dx = d[0] - a[0], dy = d[1] - a[1], dz = d[2] - a[2];
  return sign(bx * (cy * dz - cz * dy) - by * (cx * dz - cz * dx) + bz * (cx * dy - cy * dx));
}

function normal(a: P3, b: P3, c: P3): P3 {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
}

const abs = (x: bigint): bigint => (x < 0n ? -x : x);

/** Drop the axis of the largest normal component: an injective projection of the plane. */
function projector(n: P3): (p: P3) => P2 {
  const ax = abs(n[0]), ay = abs(n[1]), az = abs(n[2]);
  if (ax >= ay && ax >= az) return (p) => [p[1], p[2]];
  if (ay >= az) return (p) => [p[0], p[2]];
  return (p) => [p[0], p[1]];
}

function orient2d(a: P2, b: P2, c: P2): number {
  return sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
}

function onSegment2d(p: P2, q: P2, r: P2): boolean {
  // r is collinear with pq; is it within the closed bounding box?
  const min = (x: bigint, y: bigint): bigint => (x < y ? x : y);
  const max = (x: bigint, y: bigint): bigint => (x > y ? x : y);
  return min(p[0], q[0]) <= r[0] && r[0] <= max(p[0], q[0]) && min(p[1], q[1]) <= r[1] && r[1] <= max(p[1], q[1]);
}

function segmentsMeet2d(p: P2, q: P2, r: P2, s: P2): boolean {
  const o1 = orient2d(p, q, r), o2 = orient2d(p, q, s), o3 = orient2d(r, s, p), o4 = orient2d(r, s, q);
  if (o1 * o2 < 0 && o3 * o4 < 0) return true;
  return (o1 === 0 && onSegment2d(p, q, r)) || (o2 === 0 && onSegment2d(p, q, s))
    || (o3 === 0 && onSegment2d(r, s, p)) || (o4 === 0 && onSegment2d(r, s, q));
}

function insideTriangle2d(p: P2, a: P2, b: P2, c: P2): boolean {
  const d1 = orient2d(a, b, p), d2 = orient2d(b, c, p), d3 = orient2d(c, a, p);
  const negative = d1 < 0 || d2 < 0 || d3 < 0;
  const positive = d1 > 0 || d2 > 0 || d3 > 0;
  return !(negative && positive);
}

/** Closed segment pq against the closed, non-degenerate triangle abc. */
function segmentMeetsTriangle(p: P3, q: P3, a: P3, b: P3, c: P3): boolean {
  const sp = orient3d(a, b, c, p);
  const sq = orient3d(a, b, c, q);
  if (sp * sq > 0) return false;
  if (sp === 0 && sq === 0) {
    const project = projector(normal(a, b, c));
    const [p2, q2, a2, b2, c2] = [project(p), project(q), project(a), project(b), project(c)];
    return insideTriangle2d(p2, a2, b2, c2) || insideTriangle2d(q2, a2, b2, c2)
      || segmentsMeet2d(p2, q2, a2, b2) || segmentsMeet2d(p2, q2, b2, c2) || segmentsMeet2d(p2, q2, c2, a2);
  }
  // The supporting line meets the plane in one point; it lies in the closed
  // triangle iff the line does not pass strictly outside any of its edges.
  const o1 = orient3d(p, q, a, b), o2 = orient3d(p, q, b, c), o3 = orient3d(p, q, c, a);
  const negative = o1 < 0 || o2 < 0 || o3 < 0;
  const positive = o1 > 0 || o2 > 0 || o3 > 0;
  return !(negative && positive);
}

function trianglesMeet(t: readonly [P3, P3, P3], u: readonly [P3, P3, P3]): boolean {
  for (let k = 0; k < 3; k += 1) {
    if (segmentMeetsTriangle(t[k]!, t[(k + 1) % 3]!, u[0], u[1], u[2])) return true;
    if (segmentMeetsTriangle(u[k]!, u[(k + 1) % 3]!, t[0], t[1], t[2])) return true;
  }
  return false;
}

export function findSelfIntersections(positions: Float64Array, triangles: Uint32Array): SelfIntersectionReport {
  if (!(positions instanceof Float64Array) || positions.length % 3 !== 0) {
    throw new TypeError('positions must be a Float64Array of xyz triples');
  }
  if (!(triangles instanceof Uint32Array) || triangles.length % 3 !== 0) {
    throw new TypeError('triangles must be a Uint32Array of index triples');
  }
  const vertexCount = positions.length / 3;
  const triangleCount = triangles.length / 3;
  if (triangleCount > MAX_SELF_INTERSECTION_TRIANGLES) {
    throw new RangeError(`self-intersection gate limited to ${MAX_SELF_INTERSECTION_TRIANGLES} triangles`);
  }
  for (const index of triangles) {
    if (index >= vertexCount) throw new RangeError('triangle index out of range');
  }

  // Exact integer coordinates with the common power of two removed (keeps the
  // BigInt products small for typical meshes; does not change any sign).
  const units = Array.from(positions, (x) => binary64Units(x)); // throws on non-finite
  let shift = -1;
  for (const u of units) {
    if (u === 0n) continue;
    const tz = (u & -u).toString(2).length - 1;
    if (shift < 0 || tz < shift) shift = tz;
  }
  const s = BigInt(Math.max(shift, 0));
  const point = (v: number): P3 => [units[3 * v]! >> s, units[3 * v + 1]! >> s, units[3 * v + 2]! >> s];
  const points = Array.from({ length: vertexCount }, (_, v) => point(v));
  const distinct = new Set(points.map((p) => `${p[0]},${p[1]},${p[2]}`));
  const coincidentVertices = vertexCount - distinct.size;

  const corners = (t: number): readonly [number, number, number] =>
    [triangles[3 * t]!, triangles[3 * t + 1]!, triangles[3 * t + 2]!];
  const degenerate = new Uint8Array(triangleCount);
  let degenerateTriangles = 0;
  const box = new Float64Array(triangleCount * 6);
  for (let t = 0; t < triangleCount; t += 1) {
    const [i, j, k] = corners(t);
    const n = normal(points[i]!, points[j]!, points[k]!);
    if (n[0] === 0n && n[1] === 0n && n[2] === 0n) {
      degenerate[t] = 1;
      degenerateTriangles += 1;
    }
    for (let axis = 0; axis < 3; axis += 1) {
      const a = positions[3 * i + axis]!, b = positions[3 * j + axis]!, c = positions[3 * k + axis]!;
      box[6 * t + axis] = Math.min(a, b, c);
      box[6 * t + 3 + axis] = Math.max(a, b, c);
    }
  }

  const order = Array.from({ length: triangleCount }, (_, t) => t).sort((x, y) => box[6 * x]! - box[6 * y]! || x - y);
  let candidatePairs = 0;
  let intersectingPairs = 0;
  const examples: [number, number][] = [];
  for (let oi = 0; oi < order.length; oi += 1) {
    const t = order[oi]!;
    if (degenerate[t]) continue;
    for (let oj = oi + 1; oj < order.length; oj += 1) {
      const u = order[oj]!;
      if (box[6 * u]! > box[6 * t + 3]!) break; // sweep on x
      if (degenerate[u]) continue;
      if (box[6 * u + 1]! > box[6 * t + 4]! || box[6 * t + 1]! > box[6 * u + 4]!) continue;
      if (box[6 * u + 2]! > box[6 * t + 5]! || box[6 * t + 2]! > box[6 * u + 5]!) continue;
      candidatePairs += 1;
      if (pairIntersects(corners(t), corners(u), points)) {
        intersectingPairs += 1;
        if (examples.length < 16) examples.push(t < u ? [t, u] : [u, t]);
      }
    }
  }
  return Object.freeze({
    triangles: triangleCount, candidatePairs, intersectingPairs, coincidentVertices, degenerateTriangles, examples,
  });
}

function pairIntersects(
  ti: readonly [number, number, number],
  ui: readonly [number, number, number],
  points: readonly P3[],
): boolean {
  const shared = ti.filter((v) => ui.includes(v));
  const T = ti.map((v) => points[v]!) as unknown as readonly [P3, P3, P3];
  const U = ui.map((v) => points[v]!) as unknown as readonly [P3, P3, P3];
  if (shared.length === 0) return trianglesMeet(T, U);
  if (shared.length >= 3) return false; // duplicate: inspectMesh's duplicateTriangles
  if (shared.length === 1) {
    const v = shared[0]!;
    const [a, b] = ti.filter((x) => x !== v).map((x) => points[x]!) as [P3, P3];
    const [c, d] = ui.filter((x) => x !== v).map((x) => points[x]!) as [P3, P3];
    return segmentMeetsTriangle(a, b, U[0], U[1], U[2]) || segmentMeetsTriangle(c, d, T[0], T[1], T[2]);
  }
  // Shared edge uv: only a coplanar fold overlaps.
  const [u, v] = shared as [number, number];
  const w1 = points[ti.find((x) => x !== u && x !== v)!]!;
  const w2 = points[ui.find((x) => x !== u && x !== v)!]!;
  const pu = points[u]!, pv = points[v]!;
  if (orient3d(pu, pv, w1, w2) !== 0) return false;
  const project = projector(normal(pu, pv, w1));
  return orient2d(project(pu), project(pv), project(w1)) * orient2d(project(pu), project(pv), project(w2)) > 0;
}
