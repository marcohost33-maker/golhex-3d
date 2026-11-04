// Exact a-posteriori certificate for explicit FVM steps (ROADMAP-#10, review
// round 2). Replaces the former global heuristic allowance 32 eps M.
//
// Reference operator. For admitted parameters, explicitStencilWeights() returns
// the STORED link weights w_xy, w_z with 6 w_xy + 2 w_z <= 1 exactly. Define
//   (T_w u)_i = u_i + sum_{j in N(i)} w_ij (u_j - u_i).
// T_w has nonnegative entries and row sums 1 (and is symmetric), so
// ||T_w x||_inf <= ||x||_inf. That is a theorem about real numbers.
//
// Certificate. For a computed substep u -> v, the deviation e = v - T_w u is
// evaluated EXACTLY (every finite double is m * 2^k with integer m, k). Two runs
// then satisfy, exactly,
//   v_A - v_B = T_w (u_A - u_B) + (e_A - e_B)
//   =>  ||v_A - v_B||_inf <= ||u_A - u_B||_inf + ||e_A - e_B||_inf.
// The step is certified when every |e_i| stays inside the rounding budget
//   B_i = 32 u M_i + (16 + 8 s) * 2^-1074,  u = 2^-53,  s = fl(dt D),
//   M_i = max |u_j| over the closed neighbourhood,
// i.e. the implementation is T_w up to rounding. The budget follows from the
// unconditional inner-product bound |fl(x.y) - x.y| <= n u |x|.|y|
// (Jeannerod & Rump 2013) applied to each of the three code paths of
// diffusionStep(); the worst path needs about 23 u M_i (docs/EVENT_REPLAY.md).
// The absolute term covers underflow: subnormal sums and differences are exact
// (gradual underflow), so only the <= 8 products c (u_j - u_i) of the
// difference form can lose up to 2^-1075 each, and that intermediate error is
// then MULTIPLIED by s = dt D (8 s 2^-1074 covers 8 * 2^-1075 * s twice over);
// the unscaled 16 * 2^-1074 covers the convex and per-link paths. (The scaled
// term was missing in the first certificate version: Codex review on PR #36,
// geometry 1e150 with s ~ 3e299 falsely failed the production solver.)
// A step outside the budget is NOT a rounding effect: it is a different operator.
//
// Arithmetic. Values are dyadic numbers m * 2^e (BigInt m). Each cell is
// evaluated on its own base exponent (the smallest exponent of the values it
// reads), so the integers stay near 53 + spread bits instead of ~2100 bits
// for a global 2^-2148 grid. Exactness is unchanged.
import { explicitStencilWeights, type DiffusionParameters } from '../core/fvm.js';
import { coordOf, indexOf, neighbors, type GridShape } from '../hex/grid.js';

/** log2 of the relative budget factor 32 u = 2^-48. */
export const FIDELITY_RELATIVE_LOG2 = -48;
/** The budget's unscaled absolute term, in units of 2^-1074. */
export const FIDELITY_ABSOLUTE_UNITS = 16n;
/** Factor of the scaled absolute term 8 s 2^-1074 (s = fl(dt D)), see header. */
export const FIDELITY_SCALED_ABSOLUTE_UNITS = 8n;

export type SubstepFunction = (field: Float64Array, shape: GridShape, parameters: DiffusionParameters) => Float64Array;

/** Exact dyadic number m * 2^e. */
export interface Dyadic {
  readonly m: bigint;
  readonly e: number;
}

const ZERO: Dyadic = Object.freeze({ m: 0n, e: 0 });
const view = new DataView(new ArrayBuffer(8));

/** Exact dyadic value of a finite double (-0 maps to 0). Non-finite input throws. */
export function dyadicOf(x: number): Dyadic {
  if (!Number.isFinite(x)) throw new RangeError(`dyadicOf requires a finite number, got ${String(x)}`);
  if (x === 0) return ZERO;
  view.setFloat64(0, x, false);
  const bits = view.getBigUint64(0, false);
  const exponentBits = Number((bits >> 52n) & 0x7ffn);
  const fraction = bits & ((1n << 52n) - 1n);
  const magnitude = exponentBits === 0 ? fraction : (1n << 52n) | fraction;
  const e = exponentBits === 0 ? -1074 : exponentBits - 1075;
  return { m: bits >> 63n === 1n ? -magnitude : magnitude, e };
}

function abs(x: bigint): bigint {
  return x < 0n ? -x : x;
}

/** Aligns two dyadics to the smaller exponent. */
function align(a: Dyadic, b: Dyadic): readonly [bigint, bigint, number] {
  if (a.m === 0n) return [0n, b.m, b.e];
  if (b.m === 0n) return [a.m, 0n, a.e];
  return a.e <= b.e ? [a.m, b.m << BigInt(b.e - a.e), a.e] : [a.m << BigInt(a.e - b.e), b.m, b.e];
}

export function dyadicAdd(a: Dyadic, b: Dyadic): Dyadic {
  const [x, y, e] = align(a, b);
  return { m: x + y, e };
}

export function dyadicSub(a: Dyadic, b: Dyadic): Dyadic {
  const [x, y, e] = align(a, b);
  return { m: x - y, e };
}

/** Exact comparison of a and b: -1, 0 or 1. */
export function dyadicCompare(a: Dyadic, b: Dyadic): number {
  const [x, y] = align(a, b);
  return x < y ? -1 : x > y ? 1 : 0;
}

function dyadicAbs(a: Dyadic): Dyadic {
  return a.m < 0n ? { m: -a.m, e: a.e } : a;
}

/** Nearest double of a dyadic (diagnostic only; within a few roundings). */
export function dyadicToNumber(a: Dyadic): number {
  if (a.m === 0n) return 0;
  const direct = Number(a.m); // correctly rounded for |m| < 2^1024 (the local mantissas here are small)
  if (Number.isFinite(direct)) {
    const half = Math.trunc(a.e / 2);
    return direct * 2 ** half * 2 ** (a.e - half);
  }
  const bits = abs(a.m).toString(2).length;
  const shift = Math.max(0, bits - 64);
  const head = Number(a.m >> BigInt(shift));
  const exponent = a.e + shift;
  // Split the scale so neither factor over/underflows on the way.
  const half = Math.trunc(exponent / 2);
  return head * 2 ** half * 2 ** (exponent - half);
}

export interface NeighbourTable {
  /** Same-layer (lateral) neighbours of each cell, in grid order. */
  readonly lateral: readonly (readonly number[])[];
  /** Vertical neighbours of each cell. */
  readonly vertical: readonly (readonly number[])[];
}

const tableCache = new Map<string, NeighbourTable>();

/** Neighbour lists split by face type, built once per shape (cached). */
export function neighbourTable(shape: GridShape): NeighbourTable {
  const key = `${shape.width}x${shape.height}x${shape.depth}`;
  const cached = tableCache.get(key);
  if (cached) return cached;
  const size = shape.width * shape.height * shape.depth;
  const lateral: number[][] = [];
  const vertical: number[][] = [];
  for (let i = 0; i < size; i += 1) {
    const coord = coordOf(i, shape);
    const around = neighbors(coord, shape);
    lateral.push(around.filter((c) => c.z === coord.z).map((c) => indexOf(c, shape)));
    vertical.push(around.filter((c) => c.z !== coord.z).map((c) => indexOf(c, shape)));
  }
  const table = Object.freeze({ lateral, vertical });
  if (tableCache.size > 64) tableCache.clear();
  tableCache.set(key, table);
  return table;
}

export interface SubstepAudit {
  /** e_i = v_i - (T_w u)_i, exact. */
  readonly errors: readonly Dyadic[];
  /** Every |e_i| <= B_i, decided exactly. */
  readonly withinBudget: boolean;
  /** max_i |e_i| / B_i (diagnostic, <= 1 when within budget). */
  readonly maxBudgetRatio: number;
  /** max_i |e_i| / (u M_i) over cells with M_i > 0: the measured rounding constant (diagnostic). */
  readonly maxErrorInUnitsOfUM: number;
}

interface Weights {
  readonly lateral: Dyadic;
  readonly vertical: Dyadic;
  /** Absolute budget term (16 + 8 s) * 2^-1074, exact. */
  readonly absolute: Dyadic;
}

function admittedWeights(parameters: DiffusionParameters): Weights | null {
  const w = explicitStencilWeights(parameters);
  if (w === null) return null;
  // s = fl(dt D) exactly as diffusionStep() forms it; non-finite s means the
  // per-link fallback path, which has no scaled intermediate.
  const scale = parameters.dt * parameters.diffusivity;
  const scaled = Number.isFinite(scale) && scale > 0 ? dyadicOf(scale) : ZERO;
  const absolute = dyadicAdd(
    { m: FIDELITY_ABSOLUTE_UNITS, e: -1074 },
    scaled.m === 0n ? ZERO : { m: FIDELITY_SCALED_ABSOLUTE_UNITS * scaled.m, e: scaled.e - 1074 },
  );
  return { lateral: dyadicOf(w.lateral), vertical: dyadicOf(w.vertical), absolute };
}

/** excess <= absolute budget, for `excess` on the unit 2^unit (exact). */
function withinAbsoluteSlack(excess: bigint, unit: number, absolute: Dyadic): boolean {
  if (excess <= 0n) return true;
  return dyadicCompare({ m: excess, e: unit }, absolute) <= 0;
}

function auditDyadic(u: readonly Dyadic[], v: readonly Dyadic[], weights: Weights, table: NeighbourTable): SubstepAudit {
  const errors: Dyadic[] = new Array(u.length);
  let withinBudget = true;
  let maxBudgetRatio = 0;
  let maxUM = 0;
  const wl = weights.lateral;
  const wz = weights.vertical;
  // Common weight exponent (<= 0 because every admitted weight is <= 1).
  const weightExponent = Math.min(wl.m === 0n ? 0 : wl.e, wz.m === 0n ? 0 : wz.e, 0);
  const ml = wl.m << BigInt(wl.e - weightExponent);
  const mz = wz.m << BigInt(wz.e - weightExponent);
  const lift = BigInt(-weightExponent);
  const relShift = FIDELITY_RELATIVE_LOG2 - weightExponent;
  const absoluteBudget = dyadicToNumber(weights.absolute);
  for (let i = 0; i < u.length; i += 1) {
    const ui = u[i]!;
    const vi = v[i]!;
    const lat = table.lateral[i]!;
    const ver = table.vertical[i]!;
    // Cell-local base exponent: the smallest exponent among the values read.
    let base = Number.POSITIVE_INFINITY;
    if (ui.m !== 0n) base = ui.e;
    if (vi.m !== 0n && vi.e < base) base = vi.e;
    for (const j of lat) {
      const x = u[j]!;
      if (x.m !== 0n && x.e < base) base = x.e;
    }
    for (const j of ver) {
      const x = u[j]!;
      if (x.m !== 0n && x.e < base) base = x.e;
    }
    if (base === Number.POSITIVE_INFINITY) {
      errors[i] = ZERO; // every value read is zero: T_w u = 0 = v exactly
      continue;
    }
    const at = (x: Dyadic): bigint => (x.m === 0n ? 0n : x.m << BigInt(x.e - base));
    const ci = at(ui);
    let m = abs(ci);
    let lateralSum = 0n;
    let verticalSum = 0n;
    for (const j of lat) {
      const x = at(u[j]!);
      lateralSum += x - ci;
      const a = abs(x);
      if (a > m) m = a;
    }
    for (const j of ver) {
      const x = at(u[j]!);
      verticalSum += x - ci;
      const a = abs(x);
      if (a > m) m = a;
    }
    // Everything on the unit 2^(base + weightExponent).
    const reference = (ci << lift) + ml * lateralSum + mz * verticalSum;
    const e = (at(vi) << lift) - reference;
    const unit = base + weightExponent;
    errors[i] = { m: e, e: unit };
    if (e === 0n) continue;
    const ae = abs(e);
    // Relative part 2^-48 * M on the same unit, rounded DOWN when the shift is
    // negative (conservative: a smaller budget can only reject more).
    const relative = relShift >= 0 ? m << BigInt(relShift) : m >> BigInt(-relShift);
    if (!(ae <= relative) && !withinAbsoluteSlack(ae - relative, unit, weights.absolute)) withinBudget = false;
    const error = dyadicToNumber({ m: ae, e: unit });
    const budget = dyadicToNumber({ m: relative, e: unit }) + absoluteBudget;
    maxBudgetRatio = Math.max(maxBudgetRatio, error / budget);
    if (m !== 0n) maxUM = Math.max(maxUM, error / dyadicToNumber({ m, e: base - 53 }));
  }
  return { errors, withinBudget, maxBudgetRatio, maxErrorInUnitsOfUM: maxUM };
}

function dyadics(field: Float64Array): Dyadic[] {
  return Array.from(field, dyadicOf);
}

/**
 * Exact deviation of one computed substep `after` from T_w applied to `before`.
 * Throws when the parameters are not admitted (no contractive reference exists).
 */
export function auditSubstep(
  before: Float64Array,
  after: Float64Array,
  shape: GridShape,
  parameters: DiffusionParameters,
): SubstepAudit {
  const weights = admittedWeights(parameters);
  if (weights === null) throw new RangeError('parameters are not admitted: no contractive reference operator');
  const table = neighbourTable(shape);
  if (before.length !== after.length || before.length !== table.lateral.length) throw new RangeError('field/shape mismatch');
  return auditDyadic(dyadics(before), dyadics(after), weights, table);
}

export interface CommandCertificate {
  /** Every substep of both runs is T_w up to rounding (and the exact difference inequality held). */
  readonly holds: boolean;
  readonly reason: 'certified' | 'fidelity' | 'inadmissible' | 'inconsistent';
  /** Sum over substeps of max_i |e_A,i - e_B,i| (exact, rounded for display). */
  readonly certifiedSlack: number;
  readonly maxBudgetRatio: number;
  readonly maxErrorInUnitsOfUM: number;
  readonly substeps: number;
}

function linf(a: readonly Dyadic[], b: readonly Dyadic[]): Dyadic {
  let best = ZERO;
  for (let i = 0; i < a.length; i += 1) {
    const d = dyadicAbs(dyadicSub(a[i]!, b[i]!));
    if (dyadicCompare(d, best) > 0) best = d;
  }
  return best;
}

function bitEqual(a: Float64Array, b: Float64Array): boolean {
  if (a.length !== b.length) return false;
  const x = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  const y = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  for (let i = 0; i < x.length; i += 1) if (x[i] !== y[i]) return false;
  return true;
}

/**
 * Certifies one shared `diffuse` command (dt, steps) for two runs. The substeps
 * are recomputed with `step` (the dynamics' own step function) and must end in
 * the given states bit for bit; otherwise the certificate is 'inconsistent'.
 */
export function certifyDiffuseCommand(
  beforeA: Float64Array,
  beforeB: Float64Array,
  afterA: Float64Array,
  afterB: Float64Array,
  shape: GridShape,
  parameters: DiffusionParameters,
  steps: number,
  step: SubstepFunction,
): CommandCertificate {
  const failed = (reason: CommandCertificate['reason']): CommandCertificate => ({
    holds: false, reason, certifiedSlack: Number.NaN, maxBudgetRatio: Number.NaN, maxErrorInUnitsOfUM: Number.NaN, substeps: steps,
  });
  const weights = admittedWeights(parameters);
  if (weights === null) return failed('inadmissible');
  const table = neighbourTable(shape);
  if (beforeA.length !== table.lateral.length || beforeB.length !== table.lateral.length) throw new RangeError('field/shape mismatch');
  let a = beforeA;
  let b = beforeB;
  let dA = dyadics(a);
  let dB = dyadics(b);
  let distance = linf(dA, dB);
  let slack = ZERO;
  let fidelity = true;
  let maxBudgetRatio = 0;
  let maxUM = 0;
  for (let k = 0; k < steps; k += 1) {
    const nextA = step(a, shape, parameters);
    const nextB = step(b, shape, parameters);
    const nA = dyadics(nextA);
    const nB = dyadics(nextB);
    const auditA = auditDyadic(dA, nA, weights, table);
    const auditB = auditDyadic(dB, nB, weights, table);
    fidelity &&= auditA.withinBudget && auditB.withinBudget;
    maxBudgetRatio = Math.max(maxBudgetRatio, auditA.maxBudgetRatio, auditB.maxBudgetRatio);
    maxUM = Math.max(maxUM, auditA.maxErrorInUnitsOfUM, auditB.maxErrorInUnitsOfUM);
    const errorGap = linf(auditA.errors, auditB.errors);
    const nextDistance = linf(nA, nB);
    // Theorem check (exact): fails only if T_w were not contractive, i.e. a certifier bug.
    if (dyadicCompare(nextDistance, dyadicAdd(distance, errorGap)) > 0) {
      throw new Error('certifier self-check failed: ||T_w x||_inf > ||x||_inf for admitted weights');
    }
    slack = dyadicAdd(slack, errorGap);
    distance = nextDistance;
    a = nextA;
    b = nextB;
    dA = nA;
    dB = nB;
  }
  if (!bitEqual(a, afterA) || !bitEqual(b, afterB)) return failed('inconsistent');
  return {
    holds: fidelity,
    reason: fidelity ? 'certified' : 'fidelity',
    certifiedSlack: dyadicToNumber(slack),
    maxBudgetRatio,
    maxErrorInUnitsOfUM: maxUM,
    substeps: steps,
  };
}
