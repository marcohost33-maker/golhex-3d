// Reproducible evidence for the L1 viewer data contract (ROADMAP-#6): the odd
// number field v2(3n+1) on a 12x12 layer as the initial column heights, then
// the verified FVM diffusion ticks it. Per checkpoint: state hash, frame hash
// (matrices + colours, explicit little-endian), exact binary64 mass ledger.
// Node-only (hashing); the engine itself is browser-safe.
import { createHash } from 'node:crypto';
import { compareExactMass } from '../audit/float64-mass-ledger.js';
import { numberFieldValuations, ODD_NUMBER_FIELD } from '../fields/number-field.js';
import { inspectMesh } from '../mesh/manifold.js';
import { fvmStateHash } from '../replay/event-log.js';
import { TICK_PROTOCOL, TickEngine, type TickFrame, type TickInit } from '../worker/tick-engine.js';
import { buildColumnMesh, hexagonArea } from './hex-columns.js';
import { INSTANCE_LAYOUT, MATRIX_STRIDE, prismTemplate } from './instances.js';

export const INSTANCE_EVIDENCE_SCHEMA = 'golhex-l1-instance-ticks-v1';
export const INSTANCE_EVIDENCE_PATH = 'evidence/object/instances-number-field-12x12.json';
export const INSTANCE_FRAME_HASH_SCHEMA = 'golhex-instance-frame-hash-v1';
export const INSTANCE_CHECKPOINTS = Object.freeze([0, 1, 10, 100, 1000]);

export function referenceTickInit(): TickInit {
  const shape = { width: 12, height: 12, depth: 1 } as const;
  return {
    width: shape.width,
    height: shape.height,
    edgeLength: 1,
    layerHeight: 1,
    diffusivity: 1,
    dt: 0.25, // dyadic, below the exact CFL/maximum-principle bound 0.3 (a = h = 1)
    heights: Float64Array.from(numberFieldValuations(shape, ODD_NUMBER_FIELD)),
    colorDomain: { min: 0, max: 8 },
  };
}

/** SHA-256 over a fixed header and the frame's matrices and colours, float32 little-endian. */
export function instanceFrameHash(frame: Pick<TickFrame, 'matrices' | 'colors'>, cells: number): string {
  if (frame.matrices.length !== cells * MATRIX_STRIDE || frame.colors.length !== cells * 3) {
    throw new RangeError('frame buffers do not match the cell count');
  }
  const bytes = new Uint8Array((frame.matrices.length + frame.colors.length) * 4);
  const view = new DataView(bytes.buffer);
  let offset = 0;
  for (const value of frame.matrices) { view.setFloat32(offset, value, true); offset += 4; }
  for (const value of frame.colors) { view.setFloat32(offset, value, true); offset += 4; }
  const header = JSON.stringify({ schema: INSTANCE_FRAME_HASH_SCHEMA, layout: INSTANCE_LAYOUT, cells, encoding: 'f32-le-matrix16-rgb3-v1' });
  return createHash('sha256').update(header, 'utf8').update('\0').update(bytes).digest('hex');
}

/** Sum of instance volumes: |a * h * a| per instance times the template volume. */
export function instanceVolume(matrices: Float32Array, templateVolume: number): number {
  let total = 0;
  for (let i = 0; i < matrices.length / MATRIX_STRIDE; i += 1) {
    const o = i * MATRIX_STRIDE;
    total += Math.abs(matrices[o]! * matrices[o + 5]! * matrices[o + 10]!) * templateVolume;
  }
  return total;
}

/** The exact ledger without the ~300-digit unit totals (they live in the audit, not the evidence). */
function massSummary(comparison: ReturnType<typeof compareExactMass>): Record<string, unknown> {
  return {
    exactlyConserved: comparison.exactlyConserved,
    relativeDrift: comparison.relativeDrift,
    relativeDriftStatus: comparison.relativeDriftStatus,
  };
}

export function buildInstanceEvidence(): Record<string, unknown> {
  const init = referenceTickInit();
  const engine = new TickEngine(init);
  const shape = engine.shape;
  const cells = shape.width * shape.height;
  const template = prismTemplate();
  const templateReport = inspectMesh(template.positions, template.triangles);
  const columns = buildColumnMesh(init.heights, shape, { edgeLength: init.edgeLength });
  const columnReport = inspectMesh(columns.positions, columns.triangles);

  const checkpoints: Record<string, unknown>[] = [];
  let frame = engine.frame();
  const initialField = frame.field;
  for (const target of INSTANCE_CHECKPOINTS) {
    if (target > engine.tick) frame = engine.advance(target - engine.tick);
    let min = Infinity;
    let max = -Infinity;
    for (const v of frame.field) { min = Math.min(min, v); max = Math.max(max, v); }
    checkpoints.push({
      tick: frame.tick,
      stateHash: fvmStateHash(frame.field, shape),
      frameHash: instanceFrameHash(frame, cells),
      min,
      max,
      mass: massSummary(compareExactMass(initialField, frame.field)),
    });
  }
  const tick0 = new TickEngine(init).frame();
  return {
    schema: INSTANCE_EVIDENCE_SCHEMA,
    protocol: TICK_PROTOCOL,
    layout: INSTANCE_LAYOUT,
    input: {
      field: 'v2(3n+1), n = 1 + 2 I (as evidence/object/number-field-12x12)',
      shape,
      edgeLength: init.edgeLength,
      layerHeight: init.layerHeight,
      diffusivity: init.diffusivity,
      dt: init.dt,
      colorDomain: init.colorDomain,
      dynamics: 'explicit FVM diffusion (src/core/fvm.ts), one planar layer, no-flux boundary; NOT golhex CA/rval',
    },
    template: {
      vertices: templateReport.vertices,
      triangles: templateReport.triangles,
      closedManifold: templateReport.closedManifold,
      consistentlyOriented: templateReport.consistentlyOriented,
      signedVolume: templateReport.signedVolume,
      expectedVolume: hexagonArea(1),
    },
    tick0CrossCheck: {
      columnMeshVolume: columnReport.signedVolume,
      instanceVolume: instanceVolume(tick0.matrices, templateReport.signedVolume),
    },
    checkpoints,
    claimBoundary: 'Viewer data contract + worker tick loop only. Optics/screenshot gate = Marco; no golhex parity (ROADMAP-#5), no cross-browser R3 claim (ROADMAP-#14).',
  };
}
