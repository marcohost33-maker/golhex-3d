// Reproducible L1 evidence: the first "object from the field" (ROADMAP-#6/#7).
// The odd number field v2(3n + 1) on a 12x12 axial layer, extruded to hex
// columns, gated and exported. The GLB is meant for the visual gate (Marco):
// any glTF viewer opens it. Bytes are pinned by SHA-256, so the evidence is
// regenerated, never hand-edited.
import { createHash } from 'node:crypto';
import { numberFieldValuations, ODD_NUMBER_FIELD } from '../fields/number-field.js';
import { checkedBake } from '../mesh/checked-bake.js';
import { inspectMesh } from '../mesh/manifold.js';
import { findSelfIntersections } from '../mesh/self-intersection.js';
import { meshHash } from '../mesh/surface-nets.js';
import { buildColumnMesh } from './hex-columns.js';

export const OBJECT_EVIDENCE_SCHEMA = 'golhex-l1-number-field-object-v1';
export const OBJECT_EVIDENCE_PATH = 'evidence/object/number-field-12x12.json';
export const OBJECT_GLB_PATH = 'evidence/object/number-field-12x12.glb';

export function buildNumberFieldObjectEvidence(): { readonly json: Record<string, unknown>; readonly glb: Uint8Array } {
  const shape = { width: 12, height: 12, depth: 1 } as const;
  const geometry = { edgeLength: 1 } as const;
  const valuations = numberFieldValuations(shape, ODD_NUMBER_FIELD);
  const mesh = buildColumnMesh(Float64Array.from(valuations), shape, geometry);
  const report = inspectMesh(mesh.positions, mesh.triangles);
  const contact = findSelfIntersections(mesh.positions, mesh.triangles);
  const baked = checkedBake(mesh, 'golhex-3d hex-columns (L1 number field)');
  if (!baked.ok) throw new Error(`number-field object failed the float32 bake: ${baked.reason} ${baked.detail}`);
  if (!report.closedManifold || !report.consistentlyOriented) {
    throw new Error('number-field object is not a closed, consistently oriented manifold');
  }
  const histogram: Record<string, number> = {};
  for (const v of valuations) histogram[String(v)] = (histogram[String(v)] ?? 0) + 1;
  return {
    glb: baked.glb,
    json: {
      schema: OBJECT_EVIDENCE_SCHEMA,
      input: {
        field: 'v2(3n+1)',
        numbers: 'n(I) = 1 + 2 I, I = r*W + q (ADR-002 index)',
        shape,
        geometry,
        height: 'h = v2(3n+1) (unit 1); every cell occupied',
      },
      valuationHistogram: histogram,
      mesh: {
        columns: mesh.columns,
        vertices: report.vertices,
        triangles: report.triangles,
        closedManifold: report.closedManifold,
        consistentlyOriented: report.consistentlyOriented,
        components: report.components,
        genus: report.genus,
        selfIntersectingPairs: contact.intersectingPairs,
        coincidentVertices: contact.coincidentVertices,
        signedVolume: report.signedVolume,
        meshHash: meshHash(mesh),
      },
      glb: {
        path: OBJECT_GLB_PATH,
        bytes: baked.glb.byteLength,
        sha256: createHash('sha256').update(baked.glb).digest('hex'),
        gate: baked.gate,
        frame: '+Y up (simulation +Z rotated by -90 deg about X)',
      },
      claimBoundary: 'Geometry/topology evidence only: no dynamics and no printability claim. Self-intersection is decided exactly on float64 (here) and on the exported float32 coordinates (checkedBake).',
    },
  };
}
