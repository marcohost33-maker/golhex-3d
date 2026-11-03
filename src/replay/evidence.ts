// Reproducible ROADMAP-#10 evidence: three committed event logs over the
// production FVM and their A/B reports. The logs are the event-sourcing
// artefacts (canonical text, bit patterns for floats); the JSON report is
// regenerated from them, never hand-edited, and compared byte for byte (R3
// within the Node/V8 backend, ADR-001).
import { createHash } from 'node:crypto';
import { maxStableTimeStep } from '../core/fvm.js';
import { binary64Units } from '../audit/binary64-exact.js';
import { compareExactMass } from '../audit/float64-mass-ledger.js';
import { compareEventLogs, differenceField, type AbReport } from './ab-replay.js';
import { differenceFieldSvg } from '../view/difference-svg.js';
import {
  applyFvmCommand, encodeEventLog, eventLogHash, initialField, replayEventLog, type FvmEventLog, type FvmLogHeader,
} from './event-log.js';

export const REPLAY_EVIDENCE_SCHEMA = 'golhex-fvm-ab-replay-evidence-v1';
export const REPLAY_EVIDENCE_DIR = 'evidence/replay';
export const REPLAY_EVIDENCE_PATH = `${REPLAY_EVIDENCE_DIR}/fvm-ab-v1.json`;

export const REFERENCE_HEADER: FvmLogHeader = Object.freeze({
  shape: Object.freeze({ width: 6, height: 6, depth: 4 }),
  geometry: Object.freeze({ edgeLength: 1, height: 1 }),
  diffusivity: 1,
  initial: Object.freeze({ kind: 'zero' as const }),
});

/** Cell index I = z*W*H + r*W + q (ADR-002). */
function cell(q: number, r: number, z: number): number {
  const { width, height } = REFERENCE_HEADER.shape;
  return z * width * height + r * width + q;
}

/**
 * Reference log A: an impulse, diffusion at the exact CFL bound, a second
 * impulse, more diffusion. B perturbs the first impulse by 2^-30 (a forcing
 * difference before any dynamics). C differs from A only in the LAST event,
 * so no dynamics ever sees the difference.
 */
export function referenceLogs(): { readonly a: FvmEventLog; readonly b: FvmEventLog; readonly c: FvmEventLog } {
  const dt = maxStableTimeStep(REFERENCE_HEADER.geometry, REFERENCE_HEADER.diffusivity);
  const events = (firstAmount: number, lastAmount: number): FvmEventLog['events'] => [
    { kind: 'inject', cell: cell(2, 2, 1), amount: firstAmount },
    { kind: 'diffuse', dt, steps: 10 },
    { kind: 'inject', cell: cell(4, 1, 3), amount: 0.5 },
    { kind: 'diffuse', dt, steps: 20 },
    { kind: 'inject', cell: cell(0, 5, 0), amount: lastAmount },
  ];
  return {
    a: { header: REFERENCE_HEADER, events: events(1, 0.25) },
    b: { header: REFERENCE_HEADER, events: events(1 + 2 ** -30, 0.25) },
    c: { header: REFERENCE_HEADER, events: events(1, 0.25 + 2 ** -20) },
  };
}

function summary(report: AbReport): Record<string, unknown> {
  return {
    label: report.label,
    decision: report.decision,
    contractionHolds: report.contractionHolds,
    maxBudgetRatio: report.maxBudgetRatio,
    selfReplayReproducible: report.selfReplayReproducible,
    firstDivergentIndex: report.firstDivergentIndex,
    lastAgreeingIndex: report.lastAgreeingIndex,
    maxAmplification: report.maxAmplification,
    amplifiedSteps: report.amplifiedSteps,
    finalLinf: report.finalDistance.linf,
    finalArgmax: report.finalDistance.argmax,
    linfByCheckpoint: report.checkpoints.map((c) => c.distance.linf),
  };
}

export function buildReplayEvidence(): { readonly json: Record<string, unknown>; readonly logs: Record<string, string> } {
  const { a, b, c } = referenceLogs();
  const replayA = replayEventLog(a);
  const replayB = replayEventLog(b);
  const svg = differenceFieldSvg(differenceField(replayA.final, replayB.final), a.header.shape, {
    title: 'Differenzfeld A - B nach dem letzten Event (Impuls +2^-30, FVM, 6x6x4)',
  });
  const logs = {
    'log-a.json': encodeEventLog(a), 'log-b.json': encodeEventLog(b), 'log-c.json': encodeEventLog(c), 'diff-a-vs-b.svg': svg,
  };
  // Exact stored-mass ledger after every event of A (units of 2^-1074).
  let field = initialField(a.header);
  const massLedger = a.events.map((event, k) => {
    const before = field;
    field = applyFvmCommand(field, a.header, event);
    const mass = compareExactMass(before, field);
    if (event.kind === 'diffuse') {
      return {
        event: k, kind: event.kind, exactlyConserved: mass.exactlyConserved,
        relativeDrift: mass.relativeDrift, relativeDriftStatus: mass.relativeDriftStatus,
      };
    }
    const expected = event.kind === 'inject' ? binary64Units(event.amount) : binary64Units(event.value) - binary64Units(before[event.cell]!);
    return { event: k, kind: event.kind, forcingStoredExactly: BigInt(mass.deltaUnits) === expected };
  });
  return {
    logs,
    json: {
      schema: REPLAY_EVIDENCE_SCHEMA,
      backend: 'TypeScript on Node/V8, binary64 (R3 within this backend only; ADR-001)',
      header: {
        shape: REFERENCE_HEADER.shape,
        geometry: REFERENCE_HEADER.geometry,
        diffusivity: REFERENCE_HEADER.diffusivity,
        initial: 'zero',
        dt: maxStableTimeStep(REFERENCE_HEADER.geometry, REFERENCE_HEADER.diffusivity),
      },
      artifacts: Object.fromEntries(Object.entries(logs).map(([name, text]) => [name, {
        path: `${REPLAY_EVIDENCE_DIR}/${name}`,
        sha256: createHash('sha256').update(text, 'utf8').digest('hex'),
      }])),
      logA: {
        logHash: eventLogHash(a),
        checkpointHashes: replayA.checkpoints.map((cp) => cp.hash),
        // Stored-mass ledger per event, exact in units of 2^-1074 (src/audit/).
        massLedger,
      },
      ab: {
        'a-vs-a': summary(compareEventLogs(a, a)),
        'a-vs-b (first impulse +2^-30)': summary(compareEventLogs(a, b)),
        'a-vs-c (last impulse +2^-20)': summary(compareEventLogs(a, c)),
      },
      claimBoundary: 'Event-sourcing and A/B evidence for the explicit no-flux FVM diffusion only. The labels measure finite-time L-infinity amplification of a perturbation; no chaos claim. The CA step() is PLACEHOLDER and not covered.',
    },
  };
}
