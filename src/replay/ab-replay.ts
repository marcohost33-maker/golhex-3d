// ROADMAP-#10 A/B-Replay: two command lists over the same dynamics, compared
// checkpoint by checkpoint. The result names the first divergent checkpoint
// (as lockstep desync tooling does) and labels the response of the dynamics to
// the perturbation. The labels describe measured finite-time amplification of
// the L-infinity difference; none of them is a "chaos" claim (ROADMAP-#10).
//
// Why the FVM is gated as contractive (own derivation, docs/EVENT_REPLAY.md):
// an accepted explicit step is u' = T u with T_ij = w_ij >= 0 off the diagonal,
// T_ii = 1 - sum_j w_ij >= 0 (the exact CFL predicate of src/core/fvm.ts) and
// row sums 1. Then |(T a - T b)_i| <= sum_j T_ij |a_j - b_j| <= ||a - b||_inf,
// so the difference of two runs cannot grow except by rounding.
import { applyFvmCommand, fvmStateHash, initialField, validateEventLog, encodeEventLog } from './event-log.js';
import type { FvmCommand, FvmEventLog, FvmLogHeader } from './event-log.js';

export interface StateDistance {
  /** max_i |a_i - b_i|; +Infinity when either state is non-finite. */
  readonly linf: number;
  /** sum_i |a_i - b_i| (diagnostic, float-summed). */
  readonly l1: number;
  /** Cell index of the L-infinity maximum, or -1 when the states agree. */
  readonly argmax: number;
}

export interface ReplayDynamics<S, C> {
  readonly id: string;
  /** True when theory guarantees shared dynamic steps never increase linf beyond the rounding allowance. */
  readonly contractive: boolean;
  initial(): S;
  apply(state: S, command: C): S;
  hash(state: S): string;
  /** True for commands that only evolve the state (no forcing). */
  isDynamic(command: C): boolean;
  sameCommand(a: C, b: C): boolean;
  distance(a: S, b: S): StateDistance;
  /** Admissible absolute linf growth from rounding for one shared dynamic command. */
  roundingAllowance(a: S, b: S, command: C): number;
}

export type ReplayLabel =
  | 'identical' // every checkpoint is bit-identical (R3)
  | 'damped' // runs differ; no shared dynamic step amplified the difference
  | 'sensitive' // some shared dynamic step amplified the difference beyond rounding
  | 'unstable' // non-finite state, or cumulative amplification above the growth limit
  | 'stochastic' // a log does not reproduce itself, or equal input + equal command gave unequal output
  | 'undetermined'; // runs differ, but no shared dynamic step ever saw a nonzero difference

export type StepClass = 'initial' | 'forcing' | 'shared-dynamic' | 'unshared-dynamic';

export interface AbCheckpoint {
  readonly index: number;
  readonly hashA: string;
  readonly hashB: string;
  readonly equal: boolean;
  readonly step: StepClass;
  readonly distance: StateDistance;
  /** linf_after / linf_before for shared dynamic steps with linf_before > 0, else null. */
  readonly amplification: number | null;
  /** True when linf_after exceeded linf_before + rounding allowance on a shared dynamic step. */
  readonly amplified: boolean;
}

export interface AbReport {
  readonly dynamics: string;
  readonly label: ReplayLabel;
  readonly selfReplayReproducible: { readonly a: boolean; readonly b: boolean };
  /** First checkpoint whose hashes differ (0 = initial state), or null. */
  readonly firstDivergentIndex: number | null;
  readonly lastAgreeingIndex: number | null;
  readonly maxAmplification: number | null;
  readonly cumulativeAmplification: number;
  readonly amplifiedSteps: number;
  readonly finalDistance: StateDistance;
  /** For contractive dynamics: did the measured run respect the theorem? null otherwise. */
  readonly contractionHolds: boolean | null;
  readonly checkpoints: readonly AbCheckpoint[];
}

export interface AbOptions {
  /** Independent replays of each log for the self-reproducibility check (>= 2). */
  readonly selfReplays?: number;
  /** Cumulative amplification above which the label is 'unstable'. */
  readonly growthLimit?: number;
}

function replayHashes<S, C>(dynamics: ReplayDynamics<S, C>, events: readonly C[]): string[] {
  let state = dynamics.initial();
  const hashes = [dynamics.hash(state)];
  for (const command of events) {
    state = dynamics.apply(state, command);
    hashes.push(dynamics.hash(state));
  }
  return hashes;
}

function sameHashes(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((hash, index) => hash === b[index]);
}

/**
 * Compares two equally long command lists. Unequal lengths are rejected:
 * aligning by index is the only alignment that does not invent a matching, so
 * an explicit no-op (e.g. diffuse with dt = 0) must pad the shorter list.
 */
export function compareReplays<S, C>(
  dynamics: ReplayDynamics<S, C>,
  eventsA: readonly C[],
  eventsB: readonly C[],
  options: AbOptions = {},
): AbReport {
  if (eventsA.length !== eventsB.length) {
    throw new RangeError(`A/B logs must have equal length (pad with an explicit no-op): ${eventsA.length} vs ${eventsB.length}`);
  }
  const selfReplays = options.selfReplays ?? 2;
  const growthLimit = options.growthLimit ?? 1e6;
  if (!Number.isSafeInteger(selfReplays) || selfReplays < 2) throw new RangeError('selfReplays must be an integer >= 2');
  if (!(Number.isFinite(growthLimit) && growthLimit >= 1)) throw new RangeError('growthLimit must be finite and >= 1');

  // Self-reproducibility first: a difference between A and B means nothing if
  // either side does not reproduce itself.
  const referenceA = replayHashes(dynamics, eventsA);
  const referenceB = replayHashes(dynamics, eventsB);
  let reproducibleA = true;
  let reproducibleB = true;
  for (let run = 1; run < selfReplays; run += 1) {
    reproducibleA &&= sameHashes(referenceA, replayHashes(dynamics, eventsA));
    reproducibleB &&= sameHashes(referenceB, replayHashes(dynamics, eventsB));
  }

  let stateA = dynamics.initial();
  let stateB = dynamics.initial();
  let hashA = dynamics.hash(stateA);
  let hashB = dynamics.hash(stateB);
  let distance = dynamics.distance(stateA, stateB);
  const checkpoints: AbCheckpoint[] = [{
    index: 0, hashA, hashB, equal: hashA === hashB, step: 'initial', distance, amplification: null, amplified: false,
  }];
  let determinismViolated = false;
  let nonFinite = !Number.isFinite(distance.linf);
  let sharedObserved = false;
  let maxAmplification: number | null = null;
  let cumulative = 1;
  let amplifiedSteps = 0;

  for (let k = 0; k < eventsA.length; k += 1) {
    const commandA = eventsA[k]!;
    const commandB = eventsB[k]!;
    const same = dynamics.sameCommand(commandA, commandB);
    const shared = same && dynamics.isDynamic(commandA);
    const before = distance;
    const allowance = shared ? dynamics.roundingAllowance(stateA, stateB, commandA) : 0;
    const inputsEqual = hashA === hashB;

    stateA = dynamics.apply(stateA, commandA);
    stateB = dynamics.apply(stateB, commandB);
    hashA = dynamics.hash(stateA);
    hashB = dynamics.hash(stateB);
    distance = dynamics.distance(stateA, stateB);
    if (!Number.isFinite(distance.linf)) nonFinite = true;
    if (same && inputsEqual && hashA !== hashB) determinismViolated = true;

    let amplification: number | null = null;
    let amplified = false;
    if (shared && before.linf > 0 && Number.isFinite(before.linf)) {
      sharedObserved = true;
      amplification = distance.linf / before.linf;
      amplified = !(distance.linf <= before.linf + allowance); // NaN-safe
      if (amplified) {
        amplifiedSteps += 1;
        cumulative *= Math.max(1, amplification);
      }
      maxAmplification = maxAmplification === null ? amplification : Math.max(maxAmplification, amplification);
    }
    checkpoints.push({
      index: k + 1,
      hashA,
      hashB,
      equal: hashA === hashB,
      step: dynamics.isDynamic(commandA) || dynamics.isDynamic(commandB) ? (shared ? 'shared-dynamic' : 'unshared-dynamic') : 'forcing',
      distance,
      amplification,
      amplified,
    });
  }

  const firstDivergent = checkpoints.find((c) => !c.equal)?.index ?? null;
  const lastAgreeing = firstDivergent === null ? checkpoints.length - 1 : firstDivergent === 0 ? null : firstDivergent - 1;
  const allEqual = firstDivergent === null;
  let label: ReplayLabel;
  if (!reproducibleA || !reproducibleB || determinismViolated) label = 'stochastic';
  else if (nonFinite || !(cumulative <= growthLimit)) label = 'unstable';
  else if (amplifiedSteps > 0) label = 'sensitive';
  else if (allEqual) label = 'identical';
  else if (!sharedObserved) label = 'undetermined';
  else label = 'damped';

  return {
    dynamics: dynamics.id,
    label,
    selfReplayReproducible: { a: reproducibleA, b: reproducibleB },
    firstDivergentIndex: firstDivergent,
    lastAgreeingIndex: lastAgreeing,
    maxAmplification,
    cumulativeAmplification: cumulative,
    amplifiedSteps,
    finalDistance: distance,
    contractionHolds: dynamics.contractive ? amplifiedSteps === 0 && !nonFinite : null,
    checkpoints,
  };
}

/** Pointwise difference a - b (the "Differenzfeld" of ROADMAP-#10). */
export function differenceField(a: Float64Array, b: Float64Array): Float64Array {
  if (a.length !== b.length) throw new RangeError('fields must have equal length');
  const out = new Float64Array(a.length);
  for (let i = 0; i < a.length; i += 1) {
    const d = a[i]! - b[i]!;
    if (!Number.isFinite(d) && Number.isFinite(a[i]!) && Number.isFinite(b[i]!)) {
      throw new RangeError(`difference at cell ${i} is not representable`);
    }
    out[i] = d;
  }
  return out;
}

export function fieldDistance(a: Float64Array, b: Float64Array): StateDistance {
  if (a.length !== b.length) throw new RangeError('fields must have equal length');
  let linf = 0;
  let l1 = 0;
  let argmax = -1;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i]!;
    const y = b[i]!;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return { linf: Number.POSITIVE_INFINITY, l1: Number.POSITIVE_INFINITY, argmax: i };
    const d = Math.abs(x - y);
    // Finite inputs whose difference overflows have no representable distance:
    // fail closed instead of reporting a false 'unstable'.
    if (!Number.isFinite(d)) throw new RangeError(`difference at cell ${i} is not representable`);
    l1 += d;
    if (d > linf) {
      linf = d;
      argmax = i;
    }
  }
  return { linf, l1, argmax };
}

function maxAbs(field: Float64Array): number {
  let m = 0;
  for (const v of field) {
    const a = Math.abs(v);
    if (a > m) m = a;
  }
  return m;
}

/**
 * Rounding allowance per substep of the explicit FVM, for BOTH runs together:
 * 32 eps M + 16 * 2^-1074, M = max(||a||_inf, ||b||_inf) before the command.
 * Derivation (standard gamma_n analysis, generous constant): one cell update
 * evaluates at most 8 terms w (u_j - u_i) with sum w <= 1, so its error is
 * below ~12 eps M; the hull guard of diffusionStep keeps M non-increasing. The
 * absolute term covers the subnormal fallback path (ENG06 R29-A).
 */
export function fvmRoundingAllowance(a: Float64Array, b: Float64Array, steps: number): number {
  const m = Math.max(maxAbs(a), maxAbs(b));
  return steps * (32 * Number.EPSILON * m + 16 * Number.MIN_VALUE);
}

function sameFloat(x: number, y: number): boolean {
  return Object.is(x, y);
}

export function sameFvmCommand(a: FvmCommand, b: FvmCommand): boolean {
  if (a.kind === 'inject' && b.kind === 'inject') return a.cell === b.cell && sameFloat(a.amount, b.amount);
  if (a.kind === 'set' && b.kind === 'set') return a.cell === b.cell && sameFloat(a.value, b.value);
  if (a.kind === 'diffuse' && b.kind === 'diffuse') return sameFloat(a.dt, b.dt) && a.steps === b.steps;
  return false;
}

/** The production FVM as replay dynamics (contractive by the theorem above). */
export function fvmReplayDynamics(header: FvmLogHeader): ReplayDynamics<Float64Array, FvmCommand> {
  return {
    id: 'fvm-diffusion-v1',
    contractive: true,
    initial: () => initialField(header),
    apply: (state, command) => applyFvmCommand(state, header, command),
    hash: (state) => fvmStateHash(state, header.shape),
    isDynamic: (command) => command.kind === 'diffuse',
    sameCommand: sameFvmCommand,
    distance: fieldDistance,
    roundingAllowance: (a, b, command) => fvmRoundingAllowance(a, b, command.kind === 'diffuse' ? command.steps : 0),
  };
}

/** A/B comparison of two FVM event logs. The headers must be identical (same dynamics). */
export function compareEventLogs(a: FvmEventLog, b: FvmEventLog, options: AbOptions = {}): AbReport {
  const logA = validateEventLog(a);
  const logB = validateEventLog(b);
  const headerOf = (log: FvmEventLog): string => encodeEventLog({ header: log.header, events: [] });
  if (headerOf(logA) !== headerOf(logB)) {
    throw new RangeError('A/B logs must share one header; a different header is a different experiment, not a perturbation');
  }
  return compareReplays(fvmReplayDynamics(logA.header), logA.events, logB.events, options);
}
