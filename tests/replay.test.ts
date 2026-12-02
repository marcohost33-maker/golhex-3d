// ROADMAP-#10 Event-Sourcing + A/B-Replay. Gates: canonical log encoding,
// fail-closed validation, R3 replay within this backend, the contraction
// premise of the FVM (checked on the explicit step matrix), a fuzz corpus of
// perturbed A/B pairs, and negative controls that must turn each label on.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { applyLaplacian, diffusionStep, explicitStencilWeights, maxStableTimeStep } from '../src/core/fvm.js';
import { binary64Units } from '../src/audit/binary64-exact.js';
import { withinRelativeMassTolerance } from '../src/audit/float64-mass-ledger.js';
import {
  compareEventLogs, compareReplays, differenceField, fieldDistance, fvmReplayDynamics, type ReplayDynamics,
} from '../src/replay/ab-replay.js';
import {
  auditSubstep, certifyDiffuseCommand, dyadicAdd, dyadicCompare, dyadicOf, dyadicSub, dyadicToNumber, neighbourTable,
} from '../src/replay/fvm-certificate.js';
import { RDBU_7, differenceFieldSvg, divergingColour } from '../src/view/difference-svg.js';
import {
  MAX_EVENTS, MAX_LOG_TEXT_LENGTH, MAX_REPLAY_CELLS, MAX_REPLAY_WORK, decodeEventLog, encodeEventLog, eventLogHash, float64ToHex, fvmStateHash, hexToFloat64,
  replayEventLog, validateEventLog, type FvmCommand, type FvmEventLog, type FvmLogHeader,
} from '../src/replay/event-log.js';
import { REPLAY_EVIDENCE_DIR, REPLAY_EVIDENCE_PATH, buildReplayEvidence, referenceLogs } from '../src/replay/evidence.js';

const header: FvmLogHeader = {
  shape: { width: 5, height: 4, depth: 3 },
  geometry: { edgeLength: 1, height: 1 },
  diffusivity: 1,
  initial: { kind: 'zero' },
};
const DT = maxStableTimeStep(header.geometry, header.diffusivity);

// R3 anchor (Node/V8 binary64): final state of the reference log A. Changes to
// the state encoding, the log semantics or diffusionStep() flip it on purpose.
const GOLDEN_FINAL_HASH_LOG_A = 'dc5b832e476c6d19a3515cfa342443235d67d010daef3e79d1aa576068961283';

function rng(seed: number): () => number {
  let x = seed >>> 0 || 0x9e3779b9;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 0x1_0000_0000;
  };
}

function baseLog(): FvmEventLog {
  return {
    header,
    events: [
      { kind: 'inject', cell: 27, amount: 1 },
      { kind: 'diffuse', dt: DT, steps: 5 },
      { kind: 'set', cell: 0, value: 0.75 },
      { kind: 'diffuse', dt: DT / 2, steps: 7 },
    ],
  };
}

test('float bit encoding round-trips -0, subnormals and extremes', () => {
  for (const x of [0, -0, 1, -1, Number.MIN_VALUE, -Number.MIN_VALUE, Number.MAX_VALUE, 0.1, 2 ** -1022, Math.PI]) {
    assert.ok(Object.is(hexToFloat64(float64ToHex(x)), x), String(x));
  }
  assert.equal(float64ToHex(1), '3ff0000000000000');
  assert.equal(float64ToHex(-0), '8000000000000000');
  for (const bad of ['3FF0000000000000', '3ff000000000000', '0x3ff0000000000000', 1 as unknown as string]) {
    assert.throws(() => hexToFloat64(bad), TypeError);
  }
});

test('canonical log: encode/decode is the identity and non-canonical text is rejected', () => {
  const log = baseLog();
  const text = encodeEventLog(log);
  assert.equal(encodeEventLog(decodeEventLog(text)), text);
  assert.deepEqual(decodeEventLog(text), validateEventLog(log));
  // -0 survives (a JSON number would not).
  const negZero = encodeEventLog({ header, events: [{ kind: 'set', cell: 1, value: -0 }] });
  const decoded = decodeEventLog(negZero).events[0];
  assert.ok(decoded?.kind === 'set' && Object.is(decoded.value, -0));
  assert.throws(() => decodeEventLog(text.replaceAll('\n', ' \n')), TypeError, 'trailing whitespace');
  assert.throws(() => decodeEventLog(JSON.stringify(JSON.parse(text), null, 1)), TypeError, 'pretty-printed');
  assert.throws(() => decodeEventLog(text.replace('golhex-fvm-event-log-v1', 'golhex-fvm-event-log-v2')), TypeError);
  assert.throws(() => decodeEventLog(text.replace('3ff0000000000000', '3FF0000000000000')), TypeError);
  // NaN bit pattern decodes, then fails the finiteness gate.
  assert.throws(() => decodeEventLog(text.replace('"amount":"3ff0000000000000"', '"amount":"7ff8000000000000"')), RangeError);
});

test('validation fails closed on unknown kinds, extra keys, bad cells, steps and budgets', () => {
  const withEvent = (event: unknown): FvmEventLog => ({ header, events: [event as FvmCommand] });
  const cells = 5 * 4 * 3;
  const bad: Array<[unknown, ErrorConstructor]> = [
    [{ kind: 'teleport', cell: 0 }, TypeError],
    [{ kind: 'inject', cell: 0, amount: 1, note: 'x' }, TypeError],
    [{ kind: 'inject', cell: 0 }, TypeError],
    [{ kind: 'inject', cell: cells, amount: 1 }, RangeError],
    [{ kind: 'inject', cell: -1, amount: 1 }, RangeError],
    [{ kind: 'inject', cell: 1.5, amount: 1 }, RangeError],
    [{ kind: 'inject', cell: 0, amount: Number.POSITIVE_INFINITY }, RangeError],
    [{ kind: 'set', cell: 0, value: Number.NaN }, RangeError],
    [{ kind: 'diffuse', dt: DT, steps: 0 }, RangeError],
    [{ kind: 'diffuse', dt: DT, steps: 2.5 }, RangeError],
    [{ kind: 'diffuse', dt: -DT, steps: 1 }, RangeError],
    [null, TypeError],
  ];
  for (const [event, kind] of bad) assert.throws(() => validateEventLog(withEvent(event)), kind, JSON.stringify(event));
  assert.throws(() => validateEventLog({ header: { ...header, diffusivity: -1 }, events: [] }), RangeError);
  assert.throws(() => validateEventLog({ header: { ...header, initial: { kind: 'random' } as never }, events: [] }), TypeError);
  assert.throws(() => validateEventLog({ header: { ...header, extra: 1 } as never, events: [] }), TypeError);
  const steps = Math.floor(MAX_REPLAY_WORK / cells / 2) + 1;
  assert.throws(() => validateEventLog({
    header, events: [{ kind: 'diffuse', dt: DT, steps }, { kind: 'diffuse', dt: DT, steps }],
  }), RangeError, 'replay budget');
});

test('log hash: identical command lists agree, every single-field change disagrees', () => {
  const reference = eventLogHash(baseLog());
  assert.equal(eventLogHash(baseLog()), reference);
  const variants: FvmEventLog[] = [
    { ...baseLog(), events: baseLog().events.slice(0, 3) },
    { ...baseLog(), events: [...baseLog().events].reverse() },
    { header: { ...header, diffusivity: 0.5 }, events: baseLog().events },
    { header: { ...header, initial: { kind: 'constant', value: 0 } }, events: baseLog().events },
    { ...baseLog(), events: baseLog().events.map((e, i) => (i === 0 ? { ...e, amount: 1 + Number.EPSILON } : e)) },
    { ...baseLog(), events: baseLog().events.map((e, i) => (i === 2 ? { ...e, value: -0 } : e)) },
    { ...baseLog(), events: baseLog().events.map((e, i) => (i === 1 ? { ...e, steps: 6 } : e)) },
  ];
  const hashes = new Set([reference, ...variants.map(eventLogHash)]);
  assert.equal(hashes.size, variants.length + 1);
});

test('state hash commits to explicit little-endian bytes and distinguishes -0', () => {
  const shape = { width: 2, height: 1, depth: 1 };
  const field = Float64Array.from([1.5, -2]);
  const bytes = Buffer.alloc(16);
  bytes.writeDoubleLE(1.5, 0);
  bytes.writeDoubleLE(-2, 8);
  const manual = createHash('sha256')
    .update(JSON.stringify({ schema: 'golhex-fvm-state-hash-v1', shape, encoding: 'f64-le-v1' }), 'utf8')
    .update('\0').update(bytes).digest('hex');
  assert.equal(fvmStateHash(field, shape), manual);
  assert.notEqual(fvmStateHash(Float64Array.from([0, 0]), shape), fvmStateHash(Float64Array.from([-0, 0]), shape));
  assert.throws(() => fvmStateHash(new Float64Array(3), shape), RangeError);
});

test('replay is R3-deterministic and pinned; replay equals the direct solver loop', () => {
  const first = replayEventLog(baseLog());
  const second = replayEventLog(decodeEventLog(encodeEventLog(baseLog())));
  assert.deepEqual(first.checkpoints, second.checkpoints);
  assert.equal(first.checkpoints.length, baseLog().events.length + 1);

  let field: Float64Array = new Float64Array(60);
  field[27] = 1;
  for (let i = 0; i < 5; i += 1) field = diffusionStep(field, header.shape, { ...header.geometry, diffusivity: 1, dt: DT });
  field[0] = 0.75;
  for (let i = 0; i < 7; i += 1) field = diffusionStep(field, header.shape, { ...header.geometry, diffusivity: 1, dt: DT / 2 });
  assert.equal(fvmStateHash(field, header.shape), first.checkpoints.at(-1)!.hash);

  const { a } = referenceLogs();
  assert.equal(replayEventLog(a).checkpoints.at(-1)!.hash, GOLDEN_FINAL_HASH_LOG_A);
});

test('a diffuse command beyond the CFL bound fails closed during replay', () => {
  const log: FvmEventLog = { header, events: [{ kind: 'inject', cell: 3, amount: 1 }, { kind: 'diffuse', dt: DT * 1.01, steps: 1 }] };
  assert.throws(() => replayEventLog(log), /stability bound/);
  assert.throws(() => replayEventLog({ header, events: [{ kind: 'set', cell: 0, value: Number.MAX_VALUE }, { kind: 'inject', cell: 0, amount: Number.MAX_VALUE }] }), /overflows/);
});

test('contraction premise: the explicit step matrix is nonnegative, symmetric and doubly stochastic', () => {
  const shape = { width: 3, height: 3, depth: 2 };
  for (const geometry of [{ edgeLength: 1, height: 1 }, { edgeLength: 0.7, height: 1.9 }]) {
    const dt = maxStableTimeStep(geometry, 1);
    const n = 18;
    const columns: Float64Array[] = [];
    for (let j = 0; j < n; j += 1) {
      const unit = new Float64Array(n);
      unit[j] = 1;
      columns.push(diffusionStep(unit, shape, { ...geometry, diffusivity: 1, dt }));
    }
    for (let i = 0; i < n; i += 1) {
      let row = 0;
      let column = 0;
      for (let j = 0; j < n; j += 1) {
        const tij = columns[j]![i]!;
        assert.ok(tij >= 0, `T[${i}][${j}] = ${tij} < 0`);
        assert.ok(Math.abs(tij - columns[i]![j]!) <= 2 * Number.EPSILON, `asymmetric at ${i},${j}`);
        row += tij;
        column += columns[i]![j]!;
      }
      assert.ok(Math.abs(row - 1) <= 16 * Number.EPSILON, `row ${i} sums to ${row}`);
      assert.ok(Math.abs(column - 1) <= 16 * Number.EPSILON, `column ${i} sums to ${column}`);
    }
  }
});

test('A/B: identical, damped and undetermined on hand-built perturbations', () => {
  const log = baseLog();
  const same = compareEventLogs(log, log);
  assert.equal(same.label, 'identical');
  assert.equal(same.firstDivergentIndex, null);
  assert.equal(same.lastAgreeingIndex, log.events.length);

  const perturbed: FvmEventLog = { ...log, events: log.events.map((e, i) => (i === 0 ? { ...e, amount: 1 + 2 ** -20 } : e)) };
  const damped = compareEventLogs(log, perturbed);
  assert.equal(damped.label, 'damped');
  assert.equal(damped.contractionHolds, true);
  assert.equal(damped.firstDivergentIndex, 1);
  assert.equal(damped.lastAgreeingIndex, 0);
  assert.equal(damped.checkpoints[1]!.step, 'forcing');
  assert.equal(damped.checkpoints[2]!.step, 'shared-dynamic');
  assert.ok(damped.maxAmplification !== null && damped.maxAmplification < 1);
  assert.ok(damped.finalDistance.linf < 2 ** -20);

  const lateOnly: FvmEventLog = { ...log, events: [...log.events, { kind: 'inject', cell: 5, amount: 1 }] };
  const padded: FvmEventLog = { ...log, events: [...log.events, { kind: 'inject', cell: 5, amount: 0.5 }] };
  const undetermined = compareEventLogs(lateOnly, padded);
  assert.equal(undetermined.label, 'undetermined');
  assert.equal(undetermined.firstDivergentIndex, log.events.length + 1);

  // Unshared dynamics (different dt) are reported, not used as contraction evidence.
  const otherDt: FvmEventLog = { ...log, events: log.events.map((e, i) => (i === 1 ? { ...e, dt: DT / 3 } : e)) };
  const report = compareEventLogs(log, otherDt);
  assert.equal(report.checkpoints[2]!.step, 'unshared-dynamic');
  assert.equal(report.checkpoints[2]!.amplification, null);
});

test('A/B input contract: equal length and one shared header', () => {
  const log = baseLog();
  assert.throws(() => compareEventLogs(log, { ...log, events: log.events.slice(1) }), /equal length/);
  assert.throws(() => compareEventLogs(log, { ...log, header: { ...header, diffusivity: 0.5 } }), /share one header/);
  assert.throws(() => compareReplays(fvmReplayDynamics(header), [], [], { selfReplays: 1 }), RangeError);
  assert.throws(() => compareReplays(fvmReplayDynamics(header), [], [], { growthLimit: 0.5 }), RangeError);
});

test('fuzz: 80 random perturbed A/B pairs on the production FVM never amplify (contraction gate)', () => {
  const random = rng(20261103);
  let sharedSteps = 0;
  let maxRatio = 0;
  for (let trial = 0; trial < 80; trial += 1) {
    const shape = { width: 2 + Math.floor(random() * 4), height: 2 + Math.floor(random() * 4), depth: 1 + Math.floor(random() * 3) };
    const geometry = { edgeLength: 0.5 + random() * 1.5, height: 0.5 + random() * 1.5 };
    const diffusivity = 0.1 + random() * 2;
    const h: FvmLogHeader = { shape, geometry, diffusivity, initial: { kind: 'constant', value: random() } };
    const cells = shape.width * shape.height * shape.depth;
    const maxDt = maxStableTimeStep(geometry, diffusivity);
    const events: FvmCommand[] = [];
    for (let k = 0; k < 8; k += 1) {
      const u = random();
      if (u < 0.35) events.push({ kind: 'inject', cell: Math.floor(random() * cells), amount: (random() - 0.3) * 10 });
      else if (u < 0.45) events.push({ kind: 'set', cell: Math.floor(random() * cells), value: random() * 1e3 });
      else events.push({ kind: 'diffuse', dt: random() < 0.3 ? maxDt : random() * maxDt, steps: 1 + Math.floor(random() * 6) });
    }
    const k = Math.floor(random() * events.length);
    const target = events[k]!;
    const perturbedEvent: FvmCommand = target.kind === 'diffuse'
      ? { kind: 'inject', cell: 0, amount: 1e-9 }
      : target.kind === 'inject' ? { ...target, amount: target.amount * (1 + 1e-6) + 1e-12 } : { ...target, value: target.value + 1e-3 };
    const eventsB = events.map((e, i) => (i === k ? perturbedEvent : e));
    const report = compareEventLogs({ header: h, events }, { header: h, events: eventsB });
    assert.ok(['identical', 'damped', 'undetermined'].includes(report.label), `trial ${trial}: ${report.label}`);
    assert.equal(report.contractionHolds, true, `trial ${trial}`);
    for (const c of report.checkpoints) {
      if (c.amplification !== null) {
        sharedSteps += 1;
        maxRatio = Math.max(maxRatio, c.amplification);
      }
    }
  }
  assert.ok(sharedSteps > 100, `fuzz must exercise shared dynamics (got ${sharedSteps})`);
  assert.ok(maxRatio <= 1 + 1e-12, `max measured amplification ${maxRatio}`);
});

// Found by an own 3000-pair probe (seed 12345, trial 180): 14 of 16257 shared
// steps grew the measured difference by rounding alone, here 1 ULP -> 2 ULP of
// M ~ 50 (ratio 2). Without the rounding allowance this would be mislabelled
// 'sensitive'; the 80-pair fuzz above never reaches this regime.
const ULP_GROWTH_A = '{"schema":"golhex-fvm-event-log-v1","header":{"shape":{"width":4,"height":2,"depth":3},"geometry":{"edgeLength":"4000f3ad62466666","height":"3ffcf6d3e6accccd"},"diffusivity":"3fcda49036e66666","initial":{"kind":"constant","value":"402ad3805be00000"}},"events":[{"kind":"inject","cell":5,"amount":"404066de64280000"},{"kind":"diffuse","dt":"401309b765990410","steps":2},{"kind":"diffuse","dt":"401309b765990410","steps":2},{"kind":"diffuse","dt":"40093d538fa73c2c","steps":2},{"kind":"diffuse","dt":"4011c6ea0ba3b09a","steps":1},{"kind":"diffuse","dt":"401309b765990410","steps":1},{"kind":"diffuse","dt":"4011b5166e0f33e0","steps":4}]}\n';
const ULP_GROWTH_B = ULP_GROWTH_A.replace('"amount":"404066de64280000"', '"amount":"404066de64280005"');

test('rounding regime: a ULP-level growth of the difference is damped, not sensitive', () => {
  const report = compareEventLogs(decodeEventLog(ULP_GROWTH_A), decodeEventLog(ULP_GROWTH_B));
  assert.equal(report.label, 'damped');
  assert.equal(report.decision, 'certified');
  assert.equal(report.contractionHolds, true);
  // The growing step is PROVEN to be rounding: its exact slack covers the growth.
  for (let i = 1; i < report.checkpoints.length; i += 1) {
    const c = report.checkpoints[i]!;
    if (!c.certificate) continue;
    assert.equal(c.certificate.reason, 'certified');
    assert.ok(c.distance.linf <= report.checkpoints[i - 1]!.distance.linf + c.certificate.certifiedSlack * (1 + 1e-9));
  }
  // The heuristic fallback agrees on this fixture.
  assert.equal(compareEventLogs(decodeEventLog(ULP_GROWTH_A), decodeEventLog(ULP_GROWTH_B), { decision: 'heuristic' }).label, 'damped');
  const grew = report.checkpoints.filter((c, i) => i > 0 && c.amplification !== null
    && c.distance.linf > report.checkpoints[i - 1]!.distance.linf);
  assert.ok(grew.length >= 1, 'fixture must contain a step where rounding grows the measured difference');
  assert.equal(report.maxAmplification, 2);
  assert.ok(report.finalDistance.linf < 64 * Number.EPSILON * 50);
});

test('diffuse commands conserve stored mass to the documented R2 tolerance', () => {
  let field: Float64Array = new Float64Array(60).fill(0.25);
  field[17] = 3;
  for (const dt of [DT, DT / 7, DT * 0.999]) {
    const next = diffusionStep(field, header.shape, { ...header.geometry, diffusivity: 1, dt });
    assert.ok(withinRelativeMassTolerance(field, next, 1e-12));
    field = next;
  }
});

/** Explicit step u + k dt D L(u) WITHOUT the CFL guard or hull clamp (k = 2: negative centre weight). */
function scaledStep(k: number) {
  return (u: Float64Array, shape: FvmLogHeader['shape'], p: { edgeLength: number; height: number; diffusivity: number; dt: number }): Float64Array => {
    const lap = applyLaplacian(u, shape, p);
    const next = new Float64Array(u.length);
    for (let i = 0; i < u.length; i += 1) next[i] = u[i]! + k * p.dt * p.diffusivity * lap[i]!;
    return next;
  };
}

test('negative control: an unguarded 2xCFL step fails the certificate (sensitive, then unstable)', () => {
  const events: FvmCommand[] = [{ kind: 'inject', cell: 27, amount: 1 }, { kind: 'diffuse', dt: DT, steps: 3 }];
  const eventsB: FvmCommand[] = [{ kind: 'inject', cell: 27, amount: 1.001 }, { kind: 'diffuse', dt: DT, steps: 3 }];
  const mutant = fvmReplayDynamics(header, { step: scaledStep(2) });
  const short = compareReplays(mutant, events, eventsB, { growthLimit: 1e12 });
  assert.equal(short.label, 'sensitive');
  assert.equal(short.decision, 'certified');
  assert.equal(short.contractionHolds, false);
  assert.equal(short.checkpoints[2]!.certificate?.reason, 'fidelity');
  assert.ok(short.maxBudgetRatio !== null && short.maxBudgetRatio > 1e10, 'deviation is far outside rounding');
  // The production dynamics on the same pair are certified contractive.
  const production = compareReplays(fvmReplayDynamics(header), events, eventsB);
  assert.equal(production.label, 'damped');
  assert.equal(production.decision, 'certified');

  const long = [{ kind: 'inject', cell: 27, amount: 1 }, ...Array.from({ length: 12 }, () => ({ kind: 'diffuse', dt: DT, steps: 4 }))] as FvmCommand[];
  const longB = [{ kind: 'inject', cell: 27, amount: 1.001 }, ...long.slice(1)];
  const blowUp = compareReplays(fvmReplayDynamics(header, { step: scaledStep(2) }), long, longB, { growthLimit: 1e6 });
  assert.equal(blowUp.label, 'unstable');
  assert.ok(blowUp.cumulativeAmplification > 1e6);
});

test('negative control: a DAMPING but wrong operator is caught by fidelity, not by growth', () => {
  // k = 0.5: half the diffusion. Still contractive, the difference shrinks, but it
  // is not T_w: a growth-only check (the former heuristic) cannot see this.
  const events: FvmCommand[] = [{ kind: 'inject', cell: 27, amount: 1 }, { kind: 'diffuse', dt: DT, steps: 2 }];
  const eventsB: FvmCommand[] = [{ kind: 'inject', cell: 27, amount: 1.001 }, { kind: 'diffuse', dt: DT, steps: 2 }];
  const certified = compareReplays(fvmReplayDynamics(header, { step: scaledStep(0.5) }), events, eventsB);
  assert.equal(certified.label, 'sensitive');
  assert.equal(certified.checkpoints[2]!.certificate?.reason, 'fidelity');
  assert.ok(certified.maxAmplification! < 1, 'the measured difference did shrink');
  const heuristic = compareReplays(fvmReplayDynamics(header, { step: scaledStep(0.5), decision: 'heuristic' }), events, eventsB);
  assert.equal(heuristic.label, 'damped', 'documented blind spot of the heuristic path');
  assert.equal(heuristic.decision, 'heuristic');
});

test('certificate reasons: inadmissible dt and inconsistent recomputation', () => {
  const field = new Float64Array(60).fill(1);
  field[3] = 2;
  const params = { ...header.geometry, diffusivity: 1 };
  const inadmissible = certifyDiffuseCommand(field, field, field, field, header.shape, { ...params, dt: DT * 1.5 }, 1, diffusionStep);
  assert.equal(inadmissible.reason, 'inadmissible');
  assert.equal(inadmissible.holds, false);
  const next = diffusionStep(field, header.shape, { ...params, dt: DT });
  const tampered = next.slice();
  tampered[7] = tampered[7]! + 2 ** -50;
  assert.equal(certifyDiffuseCommand(field, field, next, tampered, header.shape, { ...params, dt: DT }, 1, diffusionStep).reason, 'inconsistent');
  const ok = certifyDiffuseCommand(field, field, next, next, header.shape, { ...params, dt: DT }, 1, diffusionStep);
  assert.equal(ok.reason, 'certified');
  assert.equal(ok.certifiedSlack, 0);
});

test('negative control: hidden state makes a log irreproducible and is labelled stochastic', () => {
  const production = fvmReplayDynamics(header);
  let calls = 0;
  const leaky: ReplayDynamics<Float64Array, FvmCommand> = {
    ...production,
    id: 'mutant-hidden-counter',
    apply: (state, command) => {
      const next = production.apply(state, command);
      calls += 1;
      if (calls % 7 === 0) next[0] = next[0]! + 2 ** -40;
      return next;
    },
  };
  const report = compareReplays(leaky, baseLog().events, baseLog().events);
  assert.equal(report.label, 'stochastic');
  assert.ok(!report.selfReplayReproducible.a || !report.selfReplayReproducible.b);
});

test('negative control: non-finite states are unstable; overflowing distances fail closed', () => {
  const production = fvmReplayDynamics(header);
  const exploding: ReplayDynamics<Float64Array, FvmCommand> = {
    ...production,
    id: 'mutant-nonfinite',
    apply: (state, command) => {
      const next = production.apply(state, command);
      if (command.kind === 'diffuse' && next[27]! !== 0.5) next[27] = Number.POSITIVE_INFINITY;
      return next;
    },
  };
  const events: FvmCommand[] = [{ kind: 'inject', cell: 27, amount: 1 }, { kind: 'diffuse', dt: DT, steps: 1 }];
  const eventsB: FvmCommand[] = [{ kind: 'inject', cell: 27, amount: 0.5 }, { kind: 'diffuse', dt: 0, steps: 1 }];
  assert.equal(compareReplays(exploding, events, eventsB).label, 'unstable');
  assert.throws(() => fieldDistance(Float64Array.from([Number.MAX_VALUE]), Float64Array.from([-Number.MAX_VALUE])), RangeError);
});

test('difference field is a - b and vanishes exactly for identical replays', () => {
  const log = baseLog();
  const a = replayEventLog(log).final;
  assert.ok(differenceField(a, replayEventLog(log).final).every((d) => d === 0));
  const b = a.slice();
  b[4] = b[4]! + 0.125;
  const d = differenceField(a, b);
  assert.equal(d[4], a[4]! - b[4]!);
  assert.deepEqual(fieldDistance(a, b), { linf: Math.abs(d[4]!), l1: Math.abs(d[4]!), argmax: 4 });
});

test('committed replay evidence and logs reproduce byte for byte', () => {
  const { json, logs } = buildReplayEvidence();
  assert.equal(readFileSync(REPLAY_EVIDENCE_PATH, 'utf8'), `${JSON.stringify(json, null, 2)}\n`);
  for (const [name, text] of Object.entries(logs)) {
    const committed = readFileSync(`${REPLAY_EVIDENCE_DIR}/${name}`, 'utf8');
    assert.equal(committed, text, name);
    if (name.endsWith('.json')) assert.equal(encodeEventLog(decodeEventLog(committed)), committed, `${name} is canonical`);
  }
  assert.ok(Object.keys(logs).includes('diff-a-vs-b.svg'));
  const ab = (json.ab as Record<string, { label: string; decision: string }>);
  assert.deepEqual(Object.values(ab).map((r) => r.label), ['identical', 'damped', 'undetermined']);
  assert.equal(ab['a-vs-b (first impulse +2^-30)']!.decision, 'certified');
});

/** Independent reference: e_i in global units of 2^-2148 (the first, slower implementation). */
function referenceErrors(before: Float64Array, after: Float64Array, shape: FvmLogHeader['shape'], params: { edgeLength: number; height: number; diffusivity: number; dt: number }): bigint[] {
  const w = explicitStencilWeights(params)!;
  const wl = binary64Units(w.lateral);
  const wz = binary64Units(w.vertical);
  const table = neighbourTable(shape);
  return Array.from(before, (_, i) => {
    const ui = binary64Units(before[i]!);
    let ref = ui << 1074n;
    for (const j of table.lateral[i]!) ref += wl * (binary64Units(before[j]!) - ui);
    for (const j of table.vertical[i]!) ref += wz * (binary64Units(before[j]!) - ui);
    return (binary64Units(after[i]!) << 1074n) - ref;
  });
}

test('certificate arithmetic: dyadic audit equals an independent global-unit implementation', () => {
  const random = rng(77);
  let compared = 0;
  for (let trial = 0; trial < 40; trial += 1) {
    const shape = { width: 2 + Math.floor(random() * 4), height: 2 + Math.floor(random() * 3), depth: 1 + Math.floor(random() * 3) };
    const geometry = { edgeLength: 0.4 + random() * 2, height: 0.4 + random() * 2 };
    const diffusivity = 0.1 + random() * 3;
    const params = { ...geometry, diffusivity, dt: maxStableTimeStep(geometry, diffusivity) * (random() < 0.5 ? 1 : random()) };
    const scale = 10 ** (Math.floor(random() * 40) - 20);
    const before = Float64Array.from({ length: shape.width * shape.height * shape.depth }, () => (random() - 0.2) * scale);
    // Mix production steps and arbitrary "after" fields so large errors are compared too.
    const after = random() < 0.6 ? diffusionStep(before, shape, params) : Float64Array.from(before, (x) => x * (1 + (random() - 0.5) * 1e-3));
    const expected = referenceErrors(before, after, shape, params);
    const audit = auditSubstep(before, after, shape, params);
    audit.errors.forEach((e, i) => {
      const asUnits = e.m === 0n ? 0n : e.m << BigInt(e.e + 2148);
      assert.equal(asUnits, expected[i], `trial ${trial} cell ${i}`);
      compared += 1;
    });
  }
  assert.ok(compared > 500);
});

test('dyadic helpers: exact decomposition, comparison and display rounding', () => {
  for (const x of [1, -1, 0.1, 2 ** -1074, -(2 ** -1022), Number.MAX_VALUE, 3 * 2 ** -60, 1e300, -0]) {
    const d = dyadicOf(x);
    assert.equal(dyadicToNumber(d), Object.is(x, -0) ? 0 : x, String(x));
  }
  assert.throws(() => dyadicOf(Number.NaN), RangeError);
  assert.equal(dyadicCompare(dyadicOf(0.1), dyadicOf(0.1 + 2 ** -56)), -1);
  assert.equal(dyadicCompare(dyadicAdd(dyadicOf(2 ** -1074), dyadicOf(1)), dyadicOf(1)), 1, 'no absorption');
  assert.equal(dyadicCompare(dyadicSub(dyadicOf(1), dyadicOf(1)), dyadicOf(0)), 0);
});

test('fidelity budget has teeth in both directions and the solver constant is benchmarked', () => {
  const shape = header.shape;
  const params = { ...header.geometry, diffusivity: 1, dt: DT };
  const random = rng(5);
  const before = Float64Array.from({ length: 60 }, () => random() * 10);
  const after = diffusionStep(before, shape, params);
  const audit = auditSubstep(before, after, shape, params);
  assert.equal(audit.withinBudget, true);
  assert.ok(audit.maxErrorInUnitsOfUM > 0, 'production rounding is nonzero here (budget 0 would reject it)');
  const cellMax = (i: number): number => Math.max(Math.abs(before[i]!), ...neighbourTable(shape).lateral[i]!.concat(neighbourTable(shape).vertical[i]!).map((j) => Math.abs(before[j]!)));
  const u = 2 ** -53;
  for (const [factor, expected] of [[8, true], [64, false]] as const) {
    const moved = after.slice();
    moved[17] = moved[17]! + factor * u * cellMax(17);
    assert.equal(auditSubstep(before, moved, shape, params).withinBudget, expected, `perturbation ${factor} u M`);
  }
});

test('fidelity across magnitudes: production steps certify from subnormal to 1e300 fields', () => {
  const random = rng(4242);
  let worst = 0;
  for (const scale of [2 ** -1074 * 1e3, 1e-300, 1e-150, 1e-8, 1, 1e8, 1e150, 1e300]) {
    for (let trial = 0; trial < 6; trial += 1) {
      const geometry = { edgeLength: 0.5 + random(), height: 0.5 + random() };
      const params = { ...geometry, diffusivity: 0.3 + random(), dt: 0 };
      const dt = maxStableTimeStep(geometry, params.diffusivity) * (trial % 2 === 0 ? 1 : random());
      const before = Float64Array.from({ length: 60 }, () => random() * scale);
      const after = diffusionStep(before, header.shape, { ...params, dt });
      const audit = auditSubstep(before, after, header.shape, { ...params, dt });
      assert.equal(audit.withinBudget, true, `scale ${scale} trial ${trial}`);
      if (scale >= 1e-300) worst = Math.max(worst, audit.maxErrorInUnitsOfUM);
    }
  }
  // Benchmark gate: the derived budget is 32 u M; the solver uses a small fraction.
  assert.ok(worst <= 4, `measured rounding constant ${worst} u M`);
});

test('hardening: cell, event and text-size limits fail closed', () => {
  assert.throws(() => validateEventLog({ header: { ...header, shape: { width: 1024, height: 1024, depth: 2 } }, events: [] }), /cells/);
  assert.ok(MAX_REPLAY_CELLS >= 1 << 20);
  const many = Array.from({ length: MAX_EVENTS + 1 }, () => ({ kind: 'inject', cell: 0, amount: 0 }) as FvmCommand);
  assert.throws(() => validateEventLog({ header, events: many }), /events/);
  assert.throws(() => decodeEventLog(' '.repeat(MAX_LOG_TEXT_LENGTH + 1)), /exceeds/);
  assert.throws(() => decodeEventLog(42 as unknown as string), TypeError);
});

test('difference view: deterministic SVG, symmetric diverging scale, argmax outlined', () => {
  const d = new Float64Array(60);
  d[7] = 2;
  d[30] = -1;
  const svg = differenceFieldSvg(d, header.shape, { title: 'T <&>' });
  assert.equal(svg, differenceFieldSvg(d, header.shape, { title: 'T <&>' }));
  assert.equal((svg.match(/<polygon /g) ?? []).length, 60);
  assert.ok(svg.includes('T &lt;&amp;&gt;'), 'title is escaped');
  assert.ok(svg.includes(`fill="${RDBU_7[6]}" stroke="#000"`), 'the maximum is the red end and outlined');
  assert.ok(svg.includes(`fill="${divergingColour(-0.5)}"`), 'the symmetric scale maps -1 to t = -0.5');
  assert.equal(divergingColour(0), RDBU_7[3]);
  assert.equal(divergingColour(-1), RDBU_7[0]);
  const zero = differenceFieldSvg(new Float64Array(60), header.shape);
  assert.equal((zero.match(new RegExp(`fill="${RDBU_7[3]}"`, 'g')) ?? []).length, 60 + 1, 'all cells neutral (+ legend midpoint)');
  assert.throws(() => differenceFieldSvg(new Float64Array(5), header.shape), RangeError);
  assert.throws(() => differenceFieldSvg(Float64Array.from({ length: 60 }, () => Number.NaN), header.shape), RangeError);
  assert.throws(() => divergingColour(1.5), RangeError);
});

test('negative control: hidden dependence on the command object (not the state) is stochastic', () => {
  // Deterministic per list (self-replay passes), but equal input + equal command
  // values give unequal outputs between A and B: only the equal-input check sees it.
  const eventsA = baseLog().events.map((e) => ({ ...e }));
  const eventsB = baseLog().events.map((e) => ({ ...e }));
  const marked = new WeakSet<object>(eventsB);
  const production = fvmReplayDynamics(header, { decision: 'heuristic' });
  const leaky: ReplayDynamics<Float64Array, FvmCommand> = {
    ...production,
    id: 'mutant-command-identity',
    apply: (state, command) => {
      const next = production.apply(state, command);
      if (marked.has(command) && command.kind === 'diffuse') next[0] = next[0]! + 2 ** -40;
      return next;
    },
  };
  const report = compareReplays(leaky, eventsA, eventsB);
  assert.deepEqual(report.selfReplayReproducible, { a: true, b: true });
  assert.equal(report.label, 'stochastic');
});

test('heuristic fallback still detects real amplification (2xCFL mutant without certifier)', () => {
  const events: FvmCommand[] = [{ kind: 'inject', cell: 27, amount: 1 }, { kind: 'diffuse', dt: DT, steps: 3 }];
  const eventsB: FvmCommand[] = [{ kind: 'inject', cell: 27, amount: 1.001 }, { kind: 'diffuse', dt: DT, steps: 3 }];
  const report = compareReplays(fvmReplayDynamics(header, { step: scaledStep(2), decision: 'heuristic' }), events, eventsB, { growthLimit: 1e12 });
  assert.equal(report.decision, 'heuristic');
  assert.equal(report.label, 'sensitive');
  assert.ok(report.checkpoints.every((c) => c.certificate === null));
});

test('budget counts forcing work: checkpoints copy and hash the whole field (Codex review, PR #36)', () => {
  const big: FvmLogHeader = { ...header, shape: { width: 1024, height: 1024, depth: 1 } };
  const sets = (n: number): FvmCommand[] => Array.from({ length: n }, () => ({ kind: 'set', cell: 0, value: 1 }) as FvmCommand);
  // 2^20 cells: (n + 1) checkpoints must fit 1e7 visits -> n <= 8.
  assert.doesNotThrow(() => validateEventLog({ header: big, events: sets(8) }));
  assert.throws(() => validateEventLog({ header: big, events: sets(9) }), /budget/);
  assert.throws(() => validateEventLog({ header: big, events: sets(100_000) }), /budget/);
  // Forcing and diffusion share one budget.
  const small = header.shape.width * header.shape.height * header.shape.depth;
  const fill = Math.floor(MAX_REPLAY_WORK / small) - 2; // checkpoints for 1 diffuse event + initial = 2 * small
  assert.doesNotThrow(() => validateEventLog({ header, events: [{ kind: 'diffuse', dt: DT, steps: fill }] }));
  assert.throws(() => validateEventLog({ header, events: [{ kind: 'diffuse', dt: DT, steps: fill + 1 }] }), /budget/);
});

test('certificate: scaled intermediate underflow is rounding, not a different operator (Codex review, PR #36)', () => {
  // Geometry 1e150 -> coefficients ~1e-301, s = dt D ~ 3e299: the Laplacian
  // intermediate underflows and its absolute error is multiplied by s.
  const geometry = { edgeLength: 1e150, height: 1e150 };
  const dt = maxStableTimeStep(geometry, 1);
  const h: FvmLogHeader = { shape: { width: 2, height: 1, depth: 1 }, geometry, diffusivity: 1, initial: { kind: 'zero' } };
  const a: FvmEventLog = { header: h, events: [{ kind: 'inject', cell: 1, amount: 1e-20 }, { kind: 'diffuse', dt, steps: 1 }] };
  const b: FvmEventLog = { header: h, events: [{ kind: 'inject', cell: 1, amount: 1.001e-20 }, { kind: 'diffuse', dt, steps: 1 }] };
  const report = compareEventLogs(a, b);
  assert.equal(report.decision, 'certified');
  assert.equal(report.contractionHolds, true);
  assert.notEqual(report.label, 'sensitive');
  // Fuzz the regime: huge geometry, tiny and ordinary fields, production steps certify.
  const random = rng(31337);
  for (let trial = 0; trial < 30; trial += 1) {
    const g = { edgeLength: 10 ** (100 + random() * 50), height: 10 ** (100 + random() * 50) };
    const params = { ...g, diffusivity: 0.5 + random(), dt: 0 };
    params.dt = maxStableTimeStep(g, params.diffusivity) * (trial % 2 === 0 ? 1 : random());
    const before = Float64Array.from({ length: 60 }, () => random() * 10 ** (-30 + Math.floor(random() * 40)));
    const after = diffusionStep(before, header.shape, params);
    assert.equal(auditSubstep(before, after, header.shape, params).withinBudget, true, `trial ${trial}`);
  }
  // Teeth stay: the 2xCFL mutant in this regime still fails.
  const mutant = compareReplays(fvmReplayDynamics(h, { step: scaledStep(2) }), a.events, b.events);
  assert.equal(mutant.contractionHolds, false);
});
