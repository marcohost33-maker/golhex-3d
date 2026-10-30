/**
 * Independent mesh gate (ROADMAP-#12, ADR-003 E3). It knows nothing about how a
 * mesh was produced and recomputes every combinatorial property from the raw
 * triangle list, so it can falsify the extractor's manifold-by-construction claim.
 */
export interface MeshReport {
  readonly vertices: number;
  readonly triangles: number;
  readonly edges: number;
  readonly invalidIndices: number;
  readonly degenerateTriangles: number;
  readonly duplicateTriangles: number;
  /** Edges used by exactly one triangle (holes). */
  readonly boundaryEdges: number;
  /** Edges used by three or more triangles. */
  readonly nonManifoldEdges: number;
  /** Two-triangle edges traversed in the same direction by both triangles. */
  readonly inconsistentEdges: number;
  /** Vertices whose triangle fan is not a single disk (or half-disk on a boundary). */
  readonly nonManifoldVertices: number;
  readonly unreferencedVertices: number;
  readonly zeroAreaTriangles: number;
  readonly components: number;
  /** Euler characteristic V - E + F per connected component, in first-vertex order. */
  readonly componentEuler: readonly number[];
  /** Sum of (2 - chi) / 2 over components; only meaningful when closedManifold. */
  readonly genus: number;
  readonly surfaceArea: number;
  /** Divergence-theorem volume; positive for outward (counter-clockwise) orientation. */
  readonly signedVolume: number;
  /** No hole, no non-manifold edge/vertex, no invalid/degenerate/duplicate triangle (vacuously true when empty). */
  readonly closedManifold: boolean;
  readonly consistentlyOriented: boolean;
}

function edgeKey(a: number, b: number, vertices: number): number {
  return a < b ? a * vertices + b : b * vertices + a;
}

function find(parent: Int32Array, index: number): number {
  let root = index;
  while ((parent[root] ?? root) !== root) root = parent[root] ?? root;
  let node = index;
  while (node !== root) {
    const next = parent[node] ?? root;
    parent[node] = root;
    node = next;
  }
  return root;
}

export function inspectMesh(positions: Float64Array, triangles: Uint32Array): MeshReport {
  if (!(positions instanceof Float64Array) || positions.length % 3 !== 0) {
    throw new TypeError('positions must be a Float64Array of xyz triples');
  }
  if (!(triangles instanceof Uint32Array) || triangles.length % 3 !== 0) {
    throw new TypeError('triangles must be a Uint32Array of index triples');
  }
  for (const value of positions) {
    if (!Number.isFinite(value)) throw new RangeError('positions must be finite');
  }
  const vertexCount = positions.length / 3;
  if (!Number.isSafeInteger(vertexCount * vertexCount)) throw new RangeError('too many vertices for edge keys');
  const triangleCount = triangles.length / 3;

  let invalidIndices = 0;
  let degenerateTriangles = 0;
  let duplicateTriangles = 0;
  let zeroAreaTriangles = 0;
  let surfaceArea = 0;
  let signedVolume = 0;
  const seenTriangles = new Set<string>();
  const undirected = new Map<number, number>();
  const directed = new Map<string, number>();
  const referenced = new Uint8Array(vertexCount);
  const valid: number[] = [];

  for (let t = 0; t < triangleCount; t += 1) {
    const a = triangles[t * 3] ?? 0;
    const b = triangles[t * 3 + 1] ?? 0;
    const c = triangles[t * 3 + 2] ?? 0;
    if (a >= vertexCount || b >= vertexCount || c >= vertexCount) {
      invalidIndices += 1;
      continue;
    }
    if (a === b || b === c || c === a) {
      degenerateTriangles += 1;
      continue;
    }
    const sorted = [a, b, c].sort((left, right) => left - right).join(',');
    if (seenTriangles.has(sorted)) duplicateTriangles += 1;
    seenTriangles.add(sorted);
    valid.push(t);
    referenced[a] = 1;
    referenced[b] = 1;
    referenced[c] = 1;

    for (const [from, to] of [[a, b], [b, c], [c, a]] as const) {
      const key = edgeKey(from, to, vertexCount);
      undirected.set(key, (undirected.get(key) ?? 0) + 1);
      const arrow = `${from}>${to}`;
      directed.set(arrow, (directed.get(arrow) ?? 0) + 1);
    }

    const ax = positions[a * 3] ?? 0, ay = positions[a * 3 + 1] ?? 0, az = positions[a * 3 + 2] ?? 0;
    const bx = positions[b * 3] ?? 0, by = positions[b * 3 + 1] ?? 0, bz = positions[b * 3 + 2] ?? 0;
    const cx = positions[c * 3] ?? 0, cy = positions[c * 3 + 1] ?? 0, cz = positions[c * 3 + 2] ?? 0;
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const doubleArea = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (doubleArea === 0) zeroAreaTriangles += 1;
    surfaceArea += doubleArea / 2;
    signedVolume += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
  }

  let boundaryEdges = 0;
  let nonManifoldEdges = 0;
  let inconsistentEdges = 0;
  for (const [key, count] of undirected) {
    if (count === 1) boundaryEdges += 1;
    else if (count > 2) nonManifoldEdges += 1;
    else {
      const low = Math.floor(key / vertexCount);
      const high = key - low * vertexCount;
      if ((directed.get(`${low}>${high}`) ?? 0) !== 1 || (directed.get(`${high}>${low}`) ?? 0) !== 1) {
        inconsistentEdges += 1;
      }
    }
  }

  // Vertex link: for each corner, the opposite edge. A manifold vertex has a link
  // that is one cycle (interior) or one simple path (boundary).
  const links = new Map<number, number[]>();
  for (const t of valid) {
    const corners = [triangles[t * 3] ?? 0, triangles[t * 3 + 1] ?? 0, triangles[t * 3 + 2] ?? 0];
    for (let k = 0; k < 3; k += 1) {
      const vertex = corners[k] ?? 0;
      let link = links.get(vertex);
      if (link === undefined) {
        link = [];
        links.set(vertex, link);
      }
      link.push(corners[(k + 1) % 3] ?? 0, corners[(k + 2) % 3] ?? 0);
    }
  }
  let nonManifoldVertices = 0;
  for (const link of links.values()) {
    const degree = new Map<number, number>();
    const parent = new Map<number, number>();
    const root = (node: number): number => {
      let current = node;
      while ((parent.get(current) ?? current) !== current) current = parent.get(current) ?? current;
      return current;
    };
    for (const node of link) {
      degree.set(node, (degree.get(node) ?? 0) + 1);
      if (!parent.has(node)) parent.set(node, node);
    }
    for (let k = 0; k < link.length; k += 2) {
      const left = root(link[k] ?? 0);
      const right = root(link[k + 1] ?? 0);
      if (left !== right) parent.set(Math.max(left, right), Math.min(left, right));
    }
    const roots = new Set([...parent.keys()].map(root));
    const ends = [...degree.values()].filter((value) => value === 1).length;
    const simple = [...degree.values()].every((value) => value === 1 || value === 2);
    if (roots.size !== 1 || !simple || (ends !== 0 && ends !== 2)) nonManifoldVertices += 1;
  }

  const parent = new Int32Array(vertexCount).map((_, index) => index);
  for (const t of valid) {
    const a = find(parent, triangles[t * 3] ?? 0);
    const b = find(parent, triangles[t * 3 + 1] ?? 0);
    const c = find(parent, triangles[t * 3 + 2] ?? 0);
    const low = Math.min(a, b, c);
    parent[a] = low;
    parent[b] = low;
    parent[c] = low;
  }
  const order: number[] = [];
  const perRoot = new Map<number, { v: number; e: number; f: number }>();
  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    if (!referenced[vertex]) continue;
    const rootVertex = find(parent, vertex);
    let entry = perRoot.get(rootVertex);
    if (entry === undefined) {
      entry = { v: 0, e: 0, f: 0 };
      perRoot.set(rootVertex, entry);
      order.push(rootVertex);
    }
    entry.v += 1;
  }
  for (const key of undirected.keys()) {
    const entry = perRoot.get(find(parent, Math.floor(key / vertexCount)));
    if (entry) entry.e += 1;
  }
  for (const t of valid) {
    const entry = perRoot.get(find(parent, triangles[t * 3] ?? 0));
    if (entry) entry.f += 1;
  }
  const componentEuler = order.map((rootVertex) => {
    const entry = perRoot.get(rootVertex) ?? { v: 0, e: 0, f: 0 };
    return entry.v - entry.e + entry.f;
  });

  const unreferencedVertices = referenced.reduce((sum, flag) => sum + (flag ? 0 : 1), 0);
  const closedManifold = invalidIndices === 0 && degenerateTriangles === 0 && duplicateTriangles === 0
    && boundaryEdges === 0 && nonManifoldEdges === 0 && nonManifoldVertices === 0;

  return Object.freeze({
    vertices: vertexCount,
    triangles: triangleCount,
    edges: undirected.size,
    invalidIndices,
    degenerateTriangles,
    duplicateTriangles,
    boundaryEdges,
    nonManifoldEdges,
    inconsistentEdges,
    nonManifoldVertices,
    unreferencedVertices,
    zeroAreaTriangles,
    components: order.length,
    componentEuler: Object.freeze(componentEuler),
    genus: componentEuler.reduce((sum, chi) => sum + (2 - chi) / 2, 0),
    surfaceArea,
    signedVolume,
    closedManifold,
    consistentlyOriented: closedManifold && inconsistentEdges === 0,
  });
}
