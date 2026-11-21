// HexGol water (rval "water"): parity adapter for the planar rule and its layered
// 3D extension (ROADMAP-#9, parity matrix row 6 "rval", water part).
//
// Producer: HexGol src/lib/sim-engine.js::stepWater (engine blob 631c07d). It is a
// game cellular-automaton fluid (gravity towards higher row indices, then lateral
// levelling inside a row) on float32 storage. This file is an independent TypeScript
// consumer; "independent" means own code, own validation, own topology, NOT an own
// algorithm: bit parity fixes the operation order. The gates that make the claim are
//   - the canonical HexGol water contract golhex-planar-water-golden-v1 (HexGol PR #227),
//     vendored byte for byte under contracts/golhex-planar-water-golden-v1/ with the
//     provenance pin contracts/golhex-planar-water-golden-v1.pin.json,
//   - the CI job `producer`, which re-generates it with HexGol's own generator and
//     production stepWater() and runs tools/hexgol-water-differential.mjs against it.
//
// Claim boundary: not hydrodynamics, no units, no calibration (docs/WATER.md,
// docs/ADR/ADR-005-wasser-modellwahl.md).
import { exactMassUnits } from '../audit/float64-mass-ledger.js';
import { assertWellFormedHexGolTorus } from './hexgol-planar.js';
import { buildHexGolOddRNeighborTable, buildHexGolOddRTorusNeighborTable } from './hexgol-topology.js';

export type HexGolWaterBoundary = 'edge' | 'torus';

export interface HexGolWaterProfile {
  readonly id: string;
  readonly tag: string;
  readonly boundary: HexGolWaterBoundary;
  /** Golden Vector that evidences the row. */
  readonly evidence: string;
  /** Same promotion threshold as the planar matrix (Issue #22): opt-in until named production. */
  readonly support: 'opt-in-adapter' | 'production';
}

export const HEXGOL_WATER_PROFILES: readonly HexGolWaterProfile[] = Object.freeze([
  Object.freeze({ id: 'rval:water|odd-r|edge|float32', tag: 'water-oddr-edge', boundary: 'edge',
    evidence: 'contracts/golhex-planar-water-golden-v1/water-oddr-edge.json', support: 'opt-in-adapter' } as const),
  Object.freeze({ id: 'rval:water|odd-r|torus|float32', tag: 'water-oddr-torus', boundary: 'torus',
    evidence: 'contracts/golhex-planar-water-golden-v1/water-oddr-torus.json', support: 'opt-in-adapter' } as const),
]);

export function hexGolWaterProfile(id: string): HexGolWaterProfile {
  const profile = HEXGOL_WATER_PROFILES.find((p) => p.id === id);
  if (!profile) throw new RangeError(`profile '${id}' is not in the evidenced HexGol water matrix`);
  return profile;
}

/** Producer constants (sim-engine.js::stepWater). Changing one breaks parity by design. */
const DRY_THRESHOLD = 1e-6;
const GRAVITY_SHARE = 0.5;
const ROW_EXCHANGE = 0.25;

/**
 * Largest admitted layer exchange coefficient. In exact arithmetic the layered step is
 * a convex combination for c <= 1/4; at exactly 1/4 the centre weight is 0 and float32
 * rounding of the row phase can leave a value one ulp below 0. 1/8 keeps the centre
 * weight at 1/4 (docs/WATER.md, "Schranken").
 */
export const MAX_LAYER_EXCHANGE = 0.125;

export interface HexGolWaterState {
  readonly rows: number;
  readonly cols: number;
  readonly tick: number;
  /** Fill level per cell, index = row * cols + col, values in [0, 1]. */
  readonly water: Float32Array;
}

export interface HexGolWaterVolume {
  readonly rows: number;
  readonly cols: number;
  /** Number of stacked planar sheets. Gravity acts INSIDE a sheet (along rows), layers are horizontal depth. */
  readonly layers: number;
  readonly tick: number;
  /** index = layer * rows * cols + row * cols + col. */
  readonly water: Float32Array;
}

/**
 * Diagnostics only; they never feed back into the state. `capacityBlocked` separates
 * "water above a lower neighbour that is full" from "nothing to move" (transfer of
 * NR-GH3D-R03-01: a blocked gradient must not look like no gradient).
 */
export interface HexGolWaterDiagnostics {
  /** Cells that handed water to at least one lower neighbour. */
  readonly gravityTransfers: number;
  /** Cells above the dry threshold with a lower neighbour but no free room below. */
  readonly capacityBlocked: number;
  /** Cells above the dry threshold without any lower neighbour (floor of the domain). */
  readonly restingOnFloor: number;
  /** Row edges with a non-zero flux (the stored values may still be unchanged after rounding). */
  readonly rowExchanges: number;
  /** Cells with a non-zero layer flux (always 0 for the planar step). */
  readonly layerExchanges: number;
}

export interface HexGolWaterStepResult {
  readonly state: HexGolWaterState;
  readonly diagnostics: HexGolWaterDiagnostics;
}

export interface HexGolWaterVolumeStepResult {
  readonly volume: HexGolWaterVolume;
  readonly diagnostics: HexGolWaterDiagnostics;
}

export interface HexGolWaterVolumeOptions {
  /** Exchange coefficient between neighbouring layers, in [0, MAX_LAYER_EXCHANGE]. 0 decouples the layers. */
  readonly layerExchange: number;
}

interface Counters {
  gravityTransfers: number;
  capacityBlocked: number;
  restingOnFloor: number;
  rowExchanges: number;
  layerExchanges: number;
}

function assertPositiveSafeInteger(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value <= 0) throw new RangeError(`${name} must be a positive safe integer`);
}

function assertTick(tick: number): void {
  if (!Number.isSafeInteger(tick) || tick < 0 || tick >= Number.MAX_SAFE_INTEGER) {
    throw new RangeError('tick must be a non-negative safe integer below MAX_SAFE_INTEGER');
  }
}

function assertFillLevels(water: Float32Array, expected: number, what: string): void {
  if (!(water instanceof Float32Array)) throw new TypeError(`${what} must be a Float32Array (producer storage)`);
  if (water.length !== expected) throw new RangeError(`${what} length ${water.length} does not match the grid (${expected})`);
  for (let i = 0; i < expected; i += 1) {
    const value = water[i]!;
    // NaN fails both comparisons; -0 is refused because no producer state contains it
    // and x + (+0) would silently rewrite its sign bit.
    if (!(value >= 0 && value <= 1) || Object.is(value, -0)) {
      throw new RangeError(`${what}[${i}] must be a fill level in [0, 1] (got ${Object.is(value, -0) ? '-0' : String(value)})`);
    }
  }
}

/** Rebuilt tables of the last grids used; never handed out, so entries cannot be changed from outside. */
const TABLE_CACHE = new Map<string, Int32Array>();
const TABLE_CACHE_LIMIT = 8;

/** The topology of a profile row, rebuilt by hexgol-topology.ts and checked once per grid. */
function referenceTable(rows: number, cols: number, profile: HexGolWaterProfile): Int32Array {
  const key = `${profile.boundary}:${rows}x${cols}`;
  const cached = TABLE_CACHE.get(key);
  if (cached) return cached;
  const table = profile.boundary === 'torus'
    ? buildHexGolOddRTorusNeighborTable(rows, cols)
    : buildHexGolOddRNeighborTable(rows, cols);
  if (profile.boundary === 'torus') assertWellFormedHexGolTorus(table, rows, cols, profile.tag);
  if (TABLE_CACHE.size >= TABLE_CACHE_LIMIT) TABLE_CACHE.delete(TABLE_CACHE.keys().next().value!);
  TABLE_CACHE.set(key, table);
  return table;
}

/**
 * Checks the caller's table against the rebuilt one and returns the REBUILT table. The
 * kernel only ever reads the returned table, so a table object that answers differently
 * on a second read (Proxy, shared memory) cannot steer the step after validation.
 */
function validateNeighborTable(table: ArrayLike<number>, rows: number, cols: number, profile: HexGolWaterProfile): Int32Array {
  const cellCount = rows * cols;
  const expected = referenceTable(rows, cols, profile);
  if (table === null || typeof table !== 'object' || table.length !== cellCount * 6) {
    throw new RangeError('neighbor table must contain exactly six entries per cell');
  }
  for (let index = 0; index < expected.length; index += 1) {
    const neighbor = table[index];
    if (neighbor === undefined || !Number.isSafeInteger(neighbor) || neighbor < -1 || neighbor >= cellCount) {
      throw new RangeError(`invalid neighbor index at ${index}: ${String(neighbor)}`);
    }
    if (neighbor !== expected[index]) {
      throw new RangeError(
        `${profile.tag} requires exact odd-r ${profile.boundary} topology; mismatch at ${index}: ${neighbor} != ${expected[index]}`,
      );
    }
  }
  return expected;
}

/** One private copy of the caller's buffer, taken BEFORE validation: later writes to the original (or to shared memory behind it) cannot reach the step. */
function privateCopy(water: Float32Array, expected: number, what: string): Float32Array {
  if (!(water instanceof Float32Array)) throw new TypeError(`${what} must be a Float32Array (producer storage)`);
  if (water.length !== expected) throw new RangeError(`${what} length ${water.length} does not match the grid (${expected})`);
  const copy = new Float32Array(expected);
  copy.set(water);
  assertFillLevels(copy, expected, what);
  return copy;
}

/**
 * One planar producer step on a single sheet. `source` is not modified (the producer
 * overwrites its input as scratch; the consumer keeps the snapshot in `snapshot`).
 * `next` receives the result, `snapshot` the state after the gravity sweep.
 *
 * Arithmetic is the producer's: operands are read from float32 storage, combined in
 * binary64, and rounded once when stored back (Float32Array element assignment).
 */
function planarKernel(
  source: Float32Array,
  table: ArrayLike<number>,
  cols: number,
  next: Float32Array,
  snapshot: Float32Array,
  counters: Counters,
): void {
  const n = source.length;
  next.set(source);
  // Gravity: sequential sweep from the last cell to the first, in place. The sweep
  // order is part of the rule (a cell filled earlier in the sweep offers less room).
  for (let i = n - 1; i >= 0; i -= 1) {
    const amount = next[i]!;
    if (amount <= DRY_THRESHOLD) continue;
    const row = Math.floor(i / cols);
    const base = i * 6;
    const j4 = table[base + 4]!;
    const j5 = table[base + 5]!;
    // "Lower" means a strictly higher row index; a wrapped torus neighbour is not below.
    const d4 = j4 >= 0 && Math.floor(j4 / cols) > row ? j4 : -1;
    const d5 = j5 >= 0 && Math.floor(j5 / cols) > row ? j5 : -1;
    const room4 = d4 >= 0 ? Math.max(0, 1 - next[d4]!) : 0;
    const room5 = d5 >= 0 ? Math.max(0, 1 - next[d5]!) : 0;
    const totalRoom = room4 + room5;
    if (totalRoom <= 0) {
      if (d4 >= 0 || d5 >= 0) counters.capacityBlocked += 1;
      else counters.restingOnFloor += 1;
      continue;
    }
    const flow = Math.min(amount, totalRoom) * GRAVITY_SHARE;
    if (flow <= 0) continue;
    if (room4 > 0) next[d4] = next[d4]! + flow * (room4 / totalRoom);
    if (room5 > 0) next[d5] = next[d5]! + flow * (room5 / totalRoom);
    next[i] = next[i]! - flow;
    counters.gravityTransfers += 1;
  }
  snapshot.set(next);
  // Row levelling: every edge once through its right neighbour (slot 3), fluxes taken
  // from the post-gravity snapshot.
  for (let i = 0; i < n; i += 1) {
    const j = table[i * 6 + 3]!;
    if (j < 0) continue;
    const diff = (snapshot[i]! - snapshot[j]!) * ROW_EXCHANGE;
    if (diff !== 0) counters.rowExchanges += 1;
    next[i] = next[i]! - diff;
    next[j] = next[j]! + diff;
  }
}

function assertOutputRange(next: Float32Array): void {
  for (let i = 0; i < next.length; i += 1) {
    const value = next[i]!;
    if (!(value >= 0 && value <= 1) || Object.is(value, -0)) {
      // Argued for well-formed tables and measured over the test corpus, not proven for
      // every float32 input (docs/WATER.md). Fail closed instead of handing on a value
      // the next step would refuse anyway.
      throw new Error(`water step left the fill range at cell ${i}: ${Object.is(value, -0) ? '-0' : String(value)}`);
    }
  }
}

function newCounters(): Counters {
  return { gravityTransfers: 0, capacityBlocked: 0, restingOnFloor: 0, rowExchanges: 0, layerExchanges: 0 };
}

/**
 * One step of the planar HexGol water rule for an evidenced profile row. The neighbour
 * table comes from the caller but must equal the table rebuilt by hexgol-topology.ts,
 * so transition and topology are gated together (same contract as stepHexGolPlanar).
 */
export function stepHexGolWater(
  profileId: string,
  state: HexGolWaterState,
  neighborTable: ArrayLike<number>,
): HexGolWaterStepResult {
  const profile = hexGolWaterProfile(profileId);
  // Every caller-supplied field is read exactly once (no second look after validation).
  const { rows, cols, tick, water: callerWater } = state;
  assertPositiveSafeInteger('rows', rows);
  assertPositiveSafeInteger('cols', cols);
  assertTick(tick);
  const n = rows * cols;
  if (!Number.isSafeInteger(n)) throw new RangeError('rows*cols exceeds the safe integer range');
  const water = privateCopy(callerWater, n, 'water');
  const table = validateNeighborTable(neighborTable, rows, cols, profile);

  const next = new Float32Array(n);
  const counters = newCounters();
  planarKernel(water, table, cols, next, new Float32Array(n), counters);
  assertOutputRange(next);
  return Object.freeze({
    state: Object.freeze({ rows, cols, tick: tick + 1, water: next }),
    diagnostics: Object.freeze({ ...counters }),
  });
}

/**
 * Layered 3D extension (ROADMAP-#9). Every layer first takes exactly the planar step
 * (same kernel, same table). Then neighbouring layers exchange water through the faces
 * between them, with fluxes from the same post-gravity snapshot the row levelling uses:
 *
 *   next[l,i] += c * ((snap[l-1,i] - snap[l,i]) + (snap[l+1,i] - snap[l,i]))
 *
 * with a closed (no-flux) first and last layer. Consequences, each gated in
 * tests/hexgol-water.test.ts:
 *   - layers = 1, or c = 0, or a layer-uniform volume: every layer is BIT-identical to
 *     the planar rule (the exchange term is exactly +0 or -0);
 *   - reversing the layer order commutes with the step bit for bit (the two face terms
 *     are added before anything is rounded to float32, and addition is commutative);
 *   - mass changes only by float32 store rounding (see waterMassAudit).
 */
export function stepHexGolWaterVolume(
  profileId: string,
  volume: HexGolWaterVolume,
  neighborTable: ArrayLike<number>,
  options: HexGolWaterVolumeOptions,
): HexGolWaterVolumeStepResult {
  const profile = hexGolWaterProfile(profileId);
  const { rows, cols, layers, tick, water: callerWater } = volume;
  assertPositiveSafeInteger('rows', rows);
  assertPositiveSafeInteger('cols', cols);
  assertPositiveSafeInteger('layers', layers);
  assertTick(tick);
  const sheet = rows * cols;
  const total = sheet * layers;
  if (!Number.isSafeInteger(sheet) || !Number.isSafeInteger(total)) {
    throw new RangeError('rows*cols*layers exceeds the safe integer range');
  }
  if (options === null || typeof options !== 'object') throw new TypeError('options must be an object with layerExchange');
  const c = options.layerExchange;
  if (typeof c !== 'number' || !(c >= 0 && c <= MAX_LAYER_EXCHANGE)) {
    throw new RangeError(`layerExchange must be in [0, ${MAX_LAYER_EXCHANGE}] (got ${String(c)})`);
  }
  const water = privateCopy(callerWater, total, 'water');
  const table = validateNeighborTable(neighborTable, rows, cols, profile);

  const next = new Float32Array(total);
  const snapshot = new Float32Array(total);
  const counters = newCounters();
  for (let layer = 0; layer < layers; layer += 1) {
    const from = layer * sheet;
    planarKernel(
      water.subarray(from, from + sheet), table, cols,
      next.subarray(from, from + sheet), snapshot.subarray(from, from + sheet), counters,
    );
  }
  for (let layer = 0; layer < layers; layer += 1) {
    const from = layer * sheet;
    for (let i = 0; i < sheet; i += 1) {
      const own = snapshot[from + i]!;
      const before = layer > 0 ? snapshot[from - sheet + i]! - own : 0;
      const after = layer < layers - 1 ? snapshot[from + sheet + i]! - own : 0;
      const net = (before + after) * c;
      if (net !== 0) counters.layerExchanges += 1;
      next[from + i] = next[from + i]! + net;
    }
  }
  assertOutputRange(next);
  return Object.freeze({
    volume: Object.freeze({ rows, cols, layers, tick: tick + 1, water: next }),
    diagnostics: Object.freeze({ ...counters }),
  });
}

/** Number of float32 stores one step can perform on this grid (upper bound, table-exact). */
function storeBound(table: ArrayLike<number>, sheet: number, layers: number): bigint {
  let rowEdges = 0;
  for (let i = 0; i < sheet; i += 1) if (table[i * 6 + 3]! >= 0) rowEdges += 1;
  // Gravity: at most 3 stores per cell (two receivers, one donor). Row levelling: 2 per
  // edge. Layer exchange: 1 per cell, only when there is more than one layer.
  const perSheet = 3 * sheet + 2 * rowEdges + (layers > 1 ? sheet : 0);
  return BigInt(perSheet) * BigInt(layers);
}

/** 2^-25 (half an ulp below 1 in float32) plus 2^-50 for the binary64 operations feeding one store, in units of 2^-1074. */
const STORE_BUDGET_UNITS = (1n << (1074n - 25n)) + (1n << (1074n - 50n));

export interface WaterMassAudit {
  /** Exact totals of the stored values, in units of 2^-1074 (decimal strings). */
  readonly beforeUnits: string;
  readonly afterUnits: string;
  readonly driftUnits: string;
  /** Sufficient rounding budget for one step on this grid, same units. */
  readonly budgetUnits: string;
  readonly withinBudget: boolean;
  readonly exactlyConserved: boolean;
}

/**
 * Exact mass audit of one step. The rule moves water in pairs, so in exact arithmetic
 * the total is constant; on float32 storage the total moves by the store roundings. The
 * budget is (number of possible stores) x (2^-25 + 2^-50). The argument is per cell, not
 * per store (docs/WATER.md, "Schranken"): a later store on a cell works on an already
 * rounded value and may round by up to 2^-24, but only after an earlier upward rounding
 * on the same cell, and the cell's total stays inside the budget of its stores. Derived by
 * hand, not machine-checked, deliberately not tight. `rows`, `cols`, `layers` must describe
 * the grid the step was taken on; the audit cannot tell a 2-layer volume from a taller sheet.
 */
export function waterMassAudit(
  profileId: string,
  before: Float32Array,
  after: Float32Array,
  rows: number,
  cols: number,
  layers = 1,
): WaterMassAudit {
  const profile = hexGolWaterProfile(profileId);
  assertPositiveSafeInteger('rows', rows);
  assertPositiveSafeInteger('cols', cols);
  assertPositiveSafeInteger('layers', layers);
  const sheet = rows * cols;
  const total = sheet * layers;
  if (!Number.isSafeInteger(sheet) || !Number.isSafeInteger(total)) {
    throw new RangeError('rows*cols*layers exceeds the safe integer range');
  }
  // The budget presumes float32 fill levels in [0, 1] on the profile's own topology;
  // anything else is refused instead of being measured against a meaningless bound.
  const b = exactMassUnits(Array.from(privateCopy(before, total, 'before')));
  const a = exactMassUnits(Array.from(privateCopy(after, total, 'after')));
  const drift = a - b;
  const budget = storeBound(referenceTable(rows, cols, profile), sheet, layers) * STORE_BUDGET_UNITS;
  return Object.freeze({
    beforeUnits: b.toString(),
    afterUnits: a.toString(),
    driftUnits: drift.toString(),
    budgetUnits: budget.toString(),
    withinBudget: (drift < 0n ? -drift : drift) <= budget,
    exactlyConserved: drift === 0n,
  });
}
