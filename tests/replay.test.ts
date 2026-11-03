// ROADMAP-#10 Event-Sourcing + A/B-Replay. Gates: canonical log encoding,
// fail-closed validation, R3 replay within this backend, the contraction
// premise of the FVM (checked on the explicit step matrix), a fuzz corpus of
// perturbed A/B pairs, and negative controls that must turn each label on.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { applyLaplacian, diffusionStep, maxStableTimeStep } from '../src/core/fvm.js';
import { withinRelativeMassTolerance } from '../src/audit/float64-mass-ledger.js';
import {
  compareEventLogs, compareReplays, differenceField, fieldDistance, fvmReplayDynamics, type ReplayDynamics,
} from '../src/replay/ab-replay.js';
import {
  MAX_REPLAY_CELL_STEPS, decodeEventLog, encodeEventLog, eventLogHash, float64ToHex, fvmStateHash, hexToFloat64,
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
  assert.throws(() => decodeEventLog(text.replace('\n', ' \n')), TypeError, 'trailing whitespace');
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
  const steps = Math.floor(MAX_REPLAY_CELL_STEPS / cells / 2) + 1;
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
  assert.equal(report.contractionHolds, true);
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

/** The production FVM with its CFL guard removed: dt = 2x the bound (negative centre weight). */
function unguardedMutant(h: FvmLogHeader): ReplayDynamics<Float64Array, FvmCommand> {
  const production = fvmReplayDynamics(h);
  return {
    ...production,
    id: 'mutant-unguarded-2xcfl',
    apply: (state, command) => {
      if (command.kind !== 'diffuse') return production.apply(state, command);
      let u: Float64Array = state;
      for (let s = 0; s < command.steps; s += 1) {
        const lap = applyLaplacian(u, h.shape, h.geometry);
        const next = new Float64Array(u.length);
        for (let i = 0; i < u.length; i += 1) next[i] = u[i]! + 2 * command.dt * h.diffusivity * lap[i]!;
        u = next;
      }
      return u;
    },
  };
}

test('negative control: an unguarded 2xCFL step is labelled sensitive, then unstable', () => {
  const events: FvmCommand[] = [{ kind: 'inject', cell: 27, amount: 1 }, { kind: 'diffuse', dt: DT, steps: 3 }];
  const eventsB: FvmCommand[] = [{ kind: 'inject', cell: 27, amount: 1.001 }, { kind: 'diffuse', dt: DT, steps: 3 }];
  const short = compareReplays(unguardedMutant(header), events, eventsB, { growthLimit: 1e12 });
  assert.equal(short.label, 'sensitive');
  assert.equal(short.contractionHolds, false);
  assert.ok(short.maxAmplification !== null && short.maxAmplification > 1);
  // The production dynamics on the same pair are contractive.
  assert.equal(compareReplays(fvmReplayDynamics(header), events, eventsB).label, 'damped');

  const long = [{ kind: 'inject', cell: 27, amount: 1 }, ...Array.from({ length: 12 }, () => ({ kind: 'diffuse', dt: DT, steps: 4 }))] as FvmCommand[];
  const longB = [{ kind: 'inject', cell: 27, amount: 1.001 }, ...long.slice(1)];
  const blowUp = compareReplays(unguardedMutant(header), long, longB, { growthLimit: 1e6 });
  assert.equal(blowUp.label, 'unstable');
  assert.ok(blowUp.cumulativeAmplification > 1e6);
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
    assert.equal(encodeEventLog(decodeEventLog(committed)), committed, `${name} is canonical`);
  }
  const ab = (json.ab as Record<string, { label: string }>);
  assert.deepEqual(Object.values(ab).map((r) => r.label), ['identical', 'damped', 'undetermined']);
});
