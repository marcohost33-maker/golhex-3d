import { axialToCartesian, type GridShape } from '../hex/grid.js';
import type { PrismGeometry } from '../core/fvm.js';
import { inspectMesh } from './manifold.js';
import { findSelfIntersections } from './self-intersection.js';
import { observedOrder, vertexSurfaceDistance, type SignedDistance } from './metrics.js';
import { extractSurfaceNets, meshHash, type VertexMode } from './surface-nets.js';

/**
 * Reproducible evidence for the Surface Nets bake (ADR-001 provenance, ADR-003 E3).
 * The `results` block is deterministic and is re-derived by the test suite, so the
 * committed JSON cannot silently go stale. `runtime` is informational only.
 */
export const MESH_EVIDENCE_SCHEMA = 'golhex-surface-nets-evidence-v1';

export interface FieldCase {
  readonly shape: GridShape;
  readonly geometry: PrismGeometry;
  readonly field: Float64Array;
}

export function sampleField(shape: GridShape, geometry: PrismGeometry, fn: SignedDistance): Float64Array {
  const field = new Float64Array(shape.width * shape.height * shape.depth);
  for (let z = 0; z < shape.depth; z += 1) {
    for (let r = 0; r < shape.height; r += 1) {
      for (let q = 0; q < shape.width; q += 1) {
        const [x, y] = axialToCartesian(q, r, geometry.edgeLength);
        field[(z * shape.height + r) * shape.width + q] = fn(x, y, z * geometry.height);
      }
    }
  }
  return field;
}

/** Cartesian centre of the axial parallelogram q in [0, w), r in [0, h). */
export function domainCentre(shape: GridShape, geometry: PrismGeometry): readonly [number, number, number] {
  const [x, y] = axialToCartesian((shape.width - 1) / 2, (shape.height - 1) / 2, geometry.edgeLength);
  return [x, y, ((shape.depth - 1) / 2) * geometry.height];
}

function nextRandom(state: number): number {
  let x = state | 0;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  return x >>> 0;
}

/**
 * Deterministic adversarial corpus: continuous noise, half-integer and integer
 * levels (exact ties with iso 0) and binary +-1 fields on small anisotropic grids.
 */
export function fuzzCorpus(count: number, seed: number): FieldCase[] {
  let state = seed >>> 0 || 0x9e3779b9;
  const unit = (): number => {
    state = nextRandom(state);
    return state / 0x1_0000_0000;
  };
  const generators: readonly (() => number)[] = [
    () => unit() * 2 - 1,
    () => Math.round(unit() * 4 - 2) / 2,
    () => (unit() < 0.5 ? -1 : 1),
    () => Math.round(unit() * 2 - 1),
  ];
  const cases: FieldCase[] = [];
  for (let index = 0; index < count; index += 1) {
    const shape = { width: 1 + Math.floor(unit() * 6), height: 1 + Math.floor(unit() * 6), depth: 1 + Math.floor(unit() * 5) };
    const generate = generators[index % generators.length] ?? generators[0];
    const field = Float64Array.from({ length: shape.width * shape.height * shape.depth }, () => generate?.() ?? 0);
    const geometry = { edgeLength: 0.5 + unit(), height: 0.5 + unit() };
    cases.push({ shape, geometry, field });
  }
  return cases;
}

function topology(fieldCase: FieldCase, vertexMode: VertexMode = 'per-component') {
  const mesh = extractSurfaceNets(fieldCase.field, fieldCase.shape, fieldCase.geometry, { vertexMode });
  const report = inspectMesh(mesh.positions, mesh.triangles);
  return { mesh, report };
}

function sphereStudy() {
  const radius = 4.5;
  const levels = [1, 2, 4].map((refinement) => {
    const geometry = { edgeLength: 1 / refinement, height: 1.5 / refinement };
    const shape = { width: 16 * refinement, height: 16 * refinement, depth: 10 * refinement };
    const [cx, cy, cz] = domainCentre({ width: 16, height: 16, depth: 10 }, { edgeLength: 1, height: 1.5 });
    const sdf: SignedDistance = (x, y, z) => Math.hypot(x - cx, y - cy, z - cz) - radius;
    const { mesh, report } = topology({ shape, geometry, field: sampleField(shape, geometry, sdf) });
    const distance = vertexSurfaceDistance(mesh.positions, sdf);
    const exactVolume = (4 / 3) * Math.PI * radius ** 3;
    const exactArea = 4 * Math.PI * radius ** 2;
    return {
      refinement,
      shape,
      geometry,
      vertices: report.vertices,
      triangles: report.triangles,
      closedManifold: report.closedManifold,
      consistentlyOriented: report.consistentlyOriented,
      componentEuler: report.componentEuler,
      ...geometricContact(mesh),
      vertexDistanceMax: distance.max,
      vertexDistanceRms: distance.rms,
      volumeRelError: Math.abs(report.signedVolume - exactVolume) / exactVolume,
      areaRelError: Math.abs(report.surfaceArea - exactArea) / exactArea,
    };
  });
  const orders = levels.slice(1).map((fine, index) => {
    const coarse = levels[index];
    if (coarse === undefined) throw new Error('internal: missing coarse level');
    return {
      from: coarse.refinement,
      to: fine.refinement,
      vertexDistanceMax: observedOrder(coarse.vertexDistanceMax, fine.vertexDistanceMax, 2),
      vertexDistanceRms: observedOrder(coarse.vertexDistanceRms, fine.vertexDistanceRms, 2),
      volumeRelError: observedOrder(coarse.volumeRelError, fine.volumeRelError, 2),
      areaRelError: observedOrder(coarse.areaRelError, fine.areaRelError, 2),
    };
  });
  return { radius, levels, orders };
}

/** Exact geometric self-contact of a mesh (src/mesh/self-intersection.ts). */
function geometricContact(mesh: { readonly positions: Float64Array; readonly triangles: Uint32Array }) {
  const report = findSelfIntersections(mesh.positions, mesh.triangles);
  return { selfIntersectingPairs: report.intersectingPairs, coincidentVertices: report.coincidentVertices };
}

function topologyCase(name: string, shape: GridShape, geometry: PrismGeometry, fn: SignedDistance) {
  const { mesh, report } = topology({ shape, geometry, field: sampleField(shape, geometry, fn) });
  return {
    name,
    shape,
    geometry,
    vertices: report.vertices,
    triangles: report.triangles,
    components: report.components,
    componentEuler: report.componentEuler,
    genus: report.genus,
    closedManifold: report.closedManifold,
    consistentlyOriented: report.consistentlyOriented,
    signedVolumePositive: report.signedVolume > 0,
    ambiguousFaces: mesh.ambiguousFaces,
    ...geometricContact(mesh),
  };
}

export function goldenQuadricCase() {
  // Implicit sphere x^2 + y^2 + z^2 - R^2: only +, -, *, sqrt(3) -> R3 within a backend.
  const shape = { width: 12, height: 12, depth: 8 };
  const geometry = { edgeLength: 1, height: 1.25 };
  const [cx, cy, cz] = domainCentre(shape, geometry);
  return {
    shape,
    geometry,
    field: sampleField(shape, geometry, (x, y, z) => (x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2 - 12.25),
  };
}

/**
 * Structural comparison for evidence drift: strings, booleans and integers must
 * match exactly; non-integer numbers within a relative tolerance (R2 values).
 * Returns the JSON paths that differ.
 */
export function evidenceDrift(expected: unknown, actual: unknown, relTol = 1e-9, path = '$'): string[] {
  if (typeof expected === 'number' && typeof actual === 'number') {
    if (Number.isInteger(expected) && Number.isInteger(actual)) return expected === actual ? [] : [path];
    const scale = Math.max(Math.abs(expected), Math.abs(actual), Number.MIN_VALUE);
    return Math.abs(expected - actual) <= relTol * scale ? [] : [path];
  }
  if (Array.isArray(expected) && Array.isArray(actual)) {
    if (expected.length !== actual.length) return [`${path}.length`];
    return expected.flatMap((item, index) => evidenceDrift(item, actual[index], relTol, `${path}[${index}]`));
  }
  if (expected !== null && actual !== null && typeof expected === 'object' && typeof actual === 'object') {
    const keys = [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort();
    return keys.flatMap((key) => evidenceDrift(
      (expected as Record<string, unknown>)[key],
      (actual as Record<string, unknown>)[key],
      relTol,
      `${path}.${key}`,
    ));
  }
  return Object.is(expected, actual) ? [] : [path];
}

export function buildSurfaceNetsEvidence() {
  const singleShape = { width: 3, height: 3, depth: 3 };
  const singleField = new Float64Array(27).fill(1);
  singleField[13] = -1;
  const singleMesh = extractSurfaceNets(singleField, singleShape, { edgeLength: 1, height: 1 });
  const singleReport = inspectMesh(singleMesh.positions, singleMesh.triangles);

  const torusShape = { width: 20, height: 20, depth: 10 };
  const torusGeometry = { edgeLength: 1, height: 1 };
  const [tx, ty, tz] = domainCentre(torusShape, torusGeometry);
  const twinShape = { width: 22, height: 14, depth: 9 };
  const twinGeometry = { edgeLength: 1, height: 1.25 };
  const [wx, wy, wz] = domainCentre(twinShape, twinGeometry);

  const corpus = fuzzCorpus(400, 0x2026_1019);
  const fuzz = {
    cases: corpus.length, perComponentDefects: 0, perCellDefects: 0, ambiguousFaces: 0, splitCells: 0, bridgedFaces: 0, zeroAreaTriangles: 0,
    // Geometric self-contact of the per-component meshes (closed sets, exact):
    // meshes with any intersecting triangle pair, and of those how many have
    // distinct vertices at identical coordinates (clamped component vertices).
    selfIntersectingMeshes: 0, selfIntersectingWithCoincidentVertices: 0,
  };
  for (const fieldCase of corpus) {
    const { mesh, report } = topology(fieldCase);
    fuzz.ambiguousFaces += mesh.ambiguousFaces;
    fuzz.splitCells += mesh.splitCells;
    fuzz.bridgedFaces += mesh.bridgedFaces;
    fuzz.zeroAreaTriangles += report.zeroAreaTriangles;
    if (mesh.triangles.length > 0) {
      const contact = geometricContact(mesh);
      if (contact.selfIntersectingPairs > 0) {
        fuzz.selfIntersectingMeshes += 1;
        if (contact.coincidentVertices > 0) fuzz.selfIntersectingWithCoincidentVertices += 1;
      }
    }
    const sound = report.triangles === 0
      || (report.consistentlyOriented && report.signedVolume > 0 && report.componentEuler.every((chi) => chi % 2 === 0));
    if (!sound) fuzz.perComponentDefects += 1;
    if (!topology(fieldCase, 'per-cell').report.closedManifold) fuzz.perCellDefects += 1;
  }

  const golden = goldenQuadricCase();
  const goldenMesh = extractSurfaceNets(golden.field, golden.shape, golden.geometry);

  return {
    schema: MESH_EVIDENCE_SCHEMA,
    claimBoundary: [
      'Topology (closed, edge/vertex-manifold, consistently oriented) is checked combinatorially by an independent gate.',
      'Geometric self-intersection/contact is decided exactly (src/mesh/self-intersection.ts) and gated at zero for these cases and the fuzz corpus. Before CROSSING_INSET, samples on the iso level put crossings on shared lattice corners: 64/400 fuzz meshes and the finest sphere touched themselves at coincident vertices although combinatorially manifold.',
      'Vertex distance is one-sided and vertex-sampled (a lower bound of Hausdorff distance).',
      'Crossing fractions are clamped to [2^-12, 1 - 2^-12] (CROSSING_INSET): a vertex is a strict convex combination of edge-interior points, i.e. inside the open dual cell; positions move by at most 2^-12 of an edge, only where a sample is (near) the iso level.',
      'golden-quadric hash is R3 within one backend (only +,-,*,/,sqrt); SDF/metric values use Math.hypot/Math.log and are R2.',
    ],
    results: {
      singleCell: {
        polygons: singleMesh.polygons,
        vertices: singleReport.vertices,
        triangles: singleReport.triangles,
        componentEuler: singleReport.componentEuler,
        closedManifold: singleReport.closedManifold,
        consistentlyOriented: singleReport.consistentlyOriented,
      },
      sphereRefinement: sphereStudy(),
      topology: [
        topologyCase('torus', torusShape, torusGeometry, (x, y, z) => Math.hypot(Math.hypot(x - tx, y - ty) - 6, z - tz) - 2.2),
        topologyCase('two-spheres', twinShape, twinGeometry, (x, y, z) => Math.min(
          Math.hypot(x - wx + 9, y - wy, z - wz) - 4,
          Math.hypot(x - wx - 9, y - wy, z - wz) - 4,
        )),
      ],
      fuzz,
      goldenQuadric: { shape: golden.shape, geometry: golden.geometry, meshHash: meshHash(goldenMesh) },
    },
  };
}
