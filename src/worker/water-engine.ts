// Water engine of the playable GolHex 3D file (mode "Wasser", v0.2.0; ROADMAP-#9 viewer/worker hook).
//
// The dynamics is the HexGol water parity adapter src/engines/hexgol-water.ts: every tick goes
// through stepHexGolWaterVolume() (one layer = exactly the planar producer rule stepWater, bit
// for bit; several layers = the layered 3D extension of docs/WATER.md). Nothing here
// re-implements a transition, and the neighbour table comes from hexgol-topology.ts.
//
// Every step is audited: the exact totals of the stored float32 fill levels before and after
// are compared with the rounding budget of docs/WATER.md (waterMassAudit). The frame carries
// the running result, so the game shows a measured statement, not a promise.
//
// Claim boundary: a GAME cellular-automaton fluid. Not hydrodynamics, no units, no calibration,
// no material law (docs/WATER.md, docs/ADR/ADR-005-wasser-modellwahl.md). It is unrelated to the
// thermodynamic water model of the separate repository wasser-matrix (IAPWS-95): no code, data
// or claim is shared. The profiles stay 'opt-in-adapter'; src/core/simulation.ts::step() stays
// PLACEHOLDER (Issue #22 promotion threshold untouched).
//
// The same handler runs inside the Web Worker and, as a fallback, on the main thread.
// Browser-safe: no node:* imports, no DOM types. Every message is validated and the handler
// fails closed with an 'error' reply. A failing advance, pour, profile, exchange or scene leaves
// the state untouched; a failing init leaves NO engine behind (the next request must be an init).
// Caller objects are read once: buffers and index lists are copied before they are checked.
import { assertWellFormedHexGolTorus } from '../engines/hexgol-planar.js';
import {
  HEXGOL_WATER_PROFILES, MAX_LAYER_EXCHANGE, hexGolWaterProfile, stepHexGolWaterVolume, waterMassAudit,
  type HexGolWaterDiagnostics, type HexGolWaterProfile, type WaterMassAudit,
} from '../engines/hexgol-water.js';
import { buildHexGolOddRNeighborTable, buildHexGolOddRTorusNeighborTable } from '../engines/hexgol-topology.js';

export const WATER_PROTOCOL = 'golhex-water-protocol-v1' as const;
export const WATER_MAX_ROWS = 64;
export const WATER_MAX_COLS = 64;
export const WATER_MAX_LAYERS = 16;
export const WATER_MAX_STEPS_PER_ADVANCE = 1000;
/** Cell-steps per 'advance' message; keeps one message's latency bounded (each step is audited exactly). */
export const WATER_MAX_WORK_PER_ADVANCE = 1 << 22;

export const WATER_SCENES = Object.freeze(['empty', 'dam', 'drop', 'random'] as const);
export type WaterSceneKind = (typeof WATER_SCENES)[number];
export interface WaterScene { readonly kind: WaterSceneKind; readonly seed?: number }

/** Running exact mass audit over the steps since the last init, scene or clear. */
export interface WaterAuditSummary {
  /** Steps taken and audited (every step is audited). */
  readonly steps: number;
  /** Steps whose exact mass drift exceeded the rounding budget (docs/WATER.md "Schranken"). */
  readonly outsideBudget: number;
  /** Steps that conserved the stored total to the last bit. */
  readonly exactlyConserved: number;
  /** Largest |drift| / budget seen, rounded down to 1e-6. */
  readonly worstShare: number;
}

export interface WaterFrame {
  readonly tick: number;
  readonly rows: number;
  readonly cols: number;
  readonly layers: number;
  readonly profileId: string;
  readonly layerExchange: number;
  /** Fill levels in [0, 1], index = layer * rows * cols + row * cols + col (a copy; transferred). */
  readonly water: Float32Array;
  /** Sum of the fill levels in index order, accumulated in binary64 (diagnostic, as in the contract). */
  readonly massFloat64: number;
  /** Diagnostics of the last step (all zero before the first step and after an edit-free reset). */
  readonly diagnostics: HexGolWaterDiagnostics;
  readonly audit: WaterAuditSummary;
  /** True iff every layer is bit-identical to layer 0 (then each layer runs the planar rule bit for bit). */
  readonly layersIdentical: boolean;
}

interface Correlated { readonly id?: number }
export type WaterRequest =
  // Board and start filling travel in ONE message (lesson of Codex P2 on #45): `water` (explicit
  // levels) and `scene` are mutually exclusive; without either the volume starts empty.
  | ({ readonly type: 'init'; readonly protocol: typeof WATER_PROTOCOL; readonly profileId: string; readonly rows: number; readonly cols: number;
    readonly layers: number; readonly layerExchange: number; readonly water?: Float32Array; readonly scene?: WaterScene } & Correlated)
  | ({ readonly type: 'advance'; readonly protocol: typeof WATER_PROTOCOL; readonly steps: number } & Correlated)
  | ({ readonly type: 'pour'; readonly protocol: typeof WATER_PROTOCOL; readonly cells: readonly number[]; readonly value: number } & Correlated)
  | ({ readonly type: 'profile'; readonly protocol: typeof WATER_PROTOCOL; readonly profileId: string } & Correlated)
  | ({ readonly type: 'exchange'; readonly protocol: typeof WATER_PROTOCOL; readonly layerExchange: number } & Correlated)
  | ({ readonly type: 'scene'; readonly protocol: typeof WATER_PROTOCOL; readonly scene: WaterScene } & Correlated);

export type WaterReply =
  | ({ readonly type: 'water-frame'; readonly protocol: typeof WATER_PROTOCOL } & WaterFrame & Correlated)
  | ({ readonly type: 'error'; readonly protocol: typeof WATER_PROTOCOL; readonly message: string } & Correlated);

const NO_DIAGNOSTICS: HexGolWaterDiagnostics = Object.freeze({
  gravityTransfers: 0, capacityBlocked: 0, restingOnFloor: 0, rowExchanges: 0, layerExchanges: 0,
});
const NO_AUDIT: WaterAuditSummary = Object.freeze({ steps: 0, outsideBudget: 0, exactlyConserved: 0, worstShare: 0 });

/** Folds the exact audit of one step into the running summary (pure, so the counting itself is testable). */
export function addWaterAudit(summary: WaterAuditSummary, audit: Pick<WaterMassAudit, 'driftUnits' | 'budgetUnits' | 'withinBudget' | 'exactlyConserved'>): WaterAuditSummary {
  const drift = BigInt(audit.driftUnits);
  const share = Number(((drift < 0n ? -drift : drift) * 1_000_000n) / BigInt(audit.budgetUnits)) / 1e6;
  return Object.freeze({
    steps: summary.steps + 1,
    outsideBudget: summary.outsideBudget + (audit.withinBudget ? 0 : 1),
    exactlyConserved: summary.exactlyConserved + (audit.exactlyConserved ? 1 : 0),
    worstShare: Math.max(summary.worstShare, share),
  });
}

function assertIntIn(name: string, value: unknown, lo: number, hi: number): asserts value is number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < lo || value > hi) {
    throw new RangeError(`${name} must be an integer in [${lo}, ${hi}] (got ${String(value)})`);
  }
}

function assertExchange(value: unknown): asserts value is number {
  if (typeof value !== 'number' || !(value >= 0 && value <= MAX_LAYER_EXCHANGE)) {
    throw new RangeError(`layerExchange must be in [0, ${MAX_LAYER_EXCHANGE}] (got ${String(value)})`);
  }
}

function tableOf(profile: HexGolWaterProfile, rows: number, cols: number): Int32Array {
  if (profile.boundary === 'torus') {
    const table = buildHexGolOddRTorusNeighborTable(rows, cols);
    assertWellFormedHexGolTorus(table, rows, cols, profile.tag); // even rows >= 4, cols >= 3, no self/duplicate neighbour
    return table;
  }
  return buildHexGolOddRNeighborTable(rows, cols);
}

/**
 * Deterministic start fillings; every level is a float32-exact dyadic number.
 *   empty  - nothing
 *   dam    - the left third of every row is full in every layer (layer-uniform: every layer then
 *            stays bit-identical to the planar rule, whatever the layer coefficient)
 *   drop   - a full block in the top quarter, middle third, of the MIDDLE layer only (shows the
 *            layer exchange; with one layer it is a planar drop)
 *   random - xorshift32(seed): 35 % of the cells get a level k/8, k = 1..8, layers independent
 */
export function waterScene(scene: WaterScene, rows: number, cols: number, layers: number): Float32Array {
  assertIntIn('rows', rows, 1, WATER_MAX_ROWS);
  assertIntIn('cols', cols, 1, WATER_MAX_COLS);
  assertIntIn('layers', layers, 1, WATER_MAX_LAYERS);
  if (scene === null || typeof scene !== 'object') throw new RangeError(`scene.kind must be one of ${WATER_SCENES.join(', ')}`);
  const kind = scene.kind; // read once: a getter cannot answer differently after the check
  if (!WATER_SCENES.includes(kind)) throw new RangeError(`scene.kind must be one of ${WATER_SCENES.join(', ')}`);
  const sheet = rows * cols;
  const water = new Float32Array(sheet * layers);
  switch (kind) {
    case 'empty': break;
    case 'dam': {
      const wide = Math.ceil(cols / 3);
      for (let l = 0; l < layers; l += 1) for (let r = 0; r < rows; r += 1) for (let c = 0; c < wide; c += 1) water[l * sheet + r * cols + c] = 1;
      break;
    }
    case 'drop': {
      const l = Math.floor(layers / 2);
      const c0 = Math.floor(cols / 3);
      const c1 = Math.max(c0 + 1, Math.ceil((2 * cols) / 3));
      const r1 = Math.max(1, Math.floor(rows / 4));
      for (let r = 0; r < r1; r += 1) for (let c = c0; c < c1; c += 1) water[l * sheet + r * cols + c] = 1;
      break;
    }
    case 'random': {
      const seed = scene.seed;
      if (typeof seed !== 'number' || !Number.isSafeInteger(seed) || seed < 0 || seed > 0xffff_ffff) {
        throw new RangeError('scene.seed must be an unsigned 32-bit integer for the random scene');
      }
      let x = seed >>> 0 || 0x9e3779b9;
      for (let i = 0; i < water.length; i += 1) {
        x ^= x << 13; x >>>= 0;
        x ^= x >>> 17;
        x ^= x << 5; x >>>= 0;
        if (x / 0x1_0000_0000 < 0.35) water[i] = (((x >>> 8) & 7) + 1) / 8;
      }
      break;
    }
  }
  return water;
}

function validLevels(water: unknown, expected: number): Float32Array {
  if (!(water instanceof Float32Array)) throw new RangeError(`water must be a Float32Array of length ${expected}`);
  // Copy first, then validate the COPY, its length included: a subclass can lie about `length`,
  // the copy constructor reads the real one.
  const copy = new Float32Array(water);
  if (copy.length !== expected) throw new RangeError(`water must be a Float32Array of length ${expected}`);
  for (let i = 0; i < expected; i += 1) {
    const v = copy[i]!;
    if (!(v >= 0 && v <= 1) || Object.is(v, -0)) throw new RangeError(`water[${i}] must be a fill level in [0, 1] (got ${Object.is(v, -0) ? '-0' : String(v)})`);
  }
  return copy;
}

export class WaterEngine {
  private profile: HexGolWaterProfile;
  private table: Int32Array;
  private readonly rows: number;
  private readonly cols: number;
  private readonly layers: number;
  private exchange: number;
  private water: Float32Array;
  private tickCount = 0;
  private diagnostics: HexGolWaterDiagnostics = NO_DIAGNOSTICS;
  private audit: WaterAuditSummary = NO_AUDIT;

  constructor(profileId: string, rows: number, cols: number, layers: number, layerExchange: number, start?: { water?: Float32Array; scene?: WaterScene }) {
    assertIntIn('rows', rows, 1, WATER_MAX_ROWS);
    assertIntIn('cols', cols, 1, WATER_MAX_COLS);
    assertIntIn('layers', layers, 1, WATER_MAX_LAYERS);
    assertExchange(layerExchange);
    this.profile = hexGolWaterProfile(profileId); // throws outside the evidenced matrix
    this.table = tableOf(this.profile, rows, cols);
    this.rows = rows;
    this.cols = cols;
    this.layers = layers;
    this.exchange = layerExchange + 0; // -0 -> +0 (the same arithmetic, one spelling in the frame)
    const total = rows * cols * layers;
    if (start?.water !== undefined && start.scene !== undefined) throw new TypeError('init takes either water or scene, not both');
    if (start?.water !== undefined) this.water = validLevels(start.water, total);
    else if (start?.scene !== undefined) this.water = waterScene(start.scene, rows, cols, layers);
    else this.water = new Float32Array(total);
  }

  get tick(): number { return this.tickCount; }

  /** All-or-nothing: state, diagnostics and audit are committed only after every step succeeded. */
  advance(steps: number): void {
    assertIntIn('steps', steps, 1, WATER_MAX_STEPS_PER_ADVANCE);
    if (steps * this.water.length > WATER_MAX_WORK_PER_ADVANCE) {
      throw new RangeError(`steps * cells must not exceed ${WATER_MAX_WORK_PER_ADVANCE} per advance (got ${steps} * ${this.water.length})`);
    }
    let volume = { rows: this.rows, cols: this.cols, layers: this.layers, tick: this.tickCount, water: this.water };
    let diagnostics = this.diagnostics;
    let audit = this.audit;
    for (let s = 0; s < steps; s += 1) {
      const out = stepHexGolWaterVolume(this.profile.id, volume, this.table, { layerExchange: this.exchange });
      audit = addWaterAudit(audit, waterMassAudit(this.profile.id, volume.water, out.volume.water, this.rows, this.cols, this.layers));
      volume = out.volume;
      diagnostics = out.diagnostics;
    }
    this.water = volume.water;
    this.tickCount = volume.tick;
    this.diagnostics = diagnostics;
    this.audit = audit;
  }

  /** Sets the fill level of volume cells (index = layer * rows * cols + row * cols + col). Tick and audit are kept. */
  pour(cells: readonly number[], value: number): void {
    if (typeof value !== 'number' || !(value >= 0 && value <= 1) || Object.is(value, -0)) throw new RangeError('value must be a fill level in [0, 1]');
    const n = this.water.length;
    if (!Array.isArray(cells) || cells.length > n) throw new RangeError('cells must be an array of volume cell indices');
    const list: unknown[] = Array.from(cells as readonly unknown[]); // one read per entry; checked and used from the copy
    for (const i of list) if (typeof i !== 'number' || !Number.isSafeInteger(i) || i < 0 || i >= n) throw new RangeError(`cell index out of range: ${String(i)}`);
    const next = this.water.slice();
    for (const i of list as number[]) next[i] = value; // stored as binary32, like every producer write
    this.water = next;
  }

  /** Switches the boundary row (edge/torus); the volume, the tick and the audit are kept. */
  setProfile(profileId: string): void {
    const profile = hexGolWaterProfile(profileId);
    const table = tableOf(profile, this.rows, this.cols);
    this.profile = profile;
    this.table = table;
  }

  setExchange(layerExchange: number): void {
    assertExchange(layerExchange);
    this.exchange = layerExchange + 0;
  }

  /** Replaces the volume by a start filling; tick, diagnostics and audit restart. */
  setScene(scene: WaterScene): void {
    this.water = waterScene(scene, this.rows, this.cols, this.layers);
    this.tickCount = 0;
    this.diagnostics = NO_DIAGNOSTICS;
    this.audit = NO_AUDIT;
  }

  frame(): WaterFrame {
    const water = this.water.slice();
    let massFloat64 = 0;
    for (let i = 0; i < water.length; i += 1) massFloat64 += water[i]!;
    const bits = new Uint32Array(water.buffer, water.byteOffset, water.length);
    const sheet = this.rows * this.cols;
    let layersIdentical = true;
    for (let i = sheet; i < bits.length && layersIdentical; i += 1) if (bits[i] !== bits[i % sheet]) layersIdentical = false;
    return {
      tick: this.tickCount, rows: this.rows, cols: this.cols, layers: this.layers, profileId: this.profile.id,
      layerExchange: this.exchange, water, massFloat64, diagnostics: this.diagnostics, audit: this.audit, layersIdentical,
    };
  }
}

export type PostWaterReply = (reply: WaterReply, transfer: ArrayBuffer[]) => void;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Every request (except a failing one) replies with the resulting frame. Errors leave the engine untouched, except a failing init, which leaves none. */
export function createWaterHandler(post: PostWaterReply): (data: unknown) => void {
  let engine: WaterEngine | null = null;
  const need = (): WaterEngine => {
    if (engine === null) throw new Error('request before a successful init');
    return engine;
  };
  return (data: unknown): void => {
    let id: number | undefined;
    try {
      if (!isRecord(data)) throw new TypeError(`expected protocol ${WATER_PROTOCOL}`);
      const rawId = data['id'];
      if (rawId !== undefined) {
        if (typeof rawId !== 'number' || !Number.isSafeInteger(rawId) || rawId < 0) throw new RangeError('id must be a safe integer >= 0');
        id = rawId;
      }
      if (data['protocol'] !== WATER_PROTOCOL) throw new TypeError(`expected protocol ${WATER_PROTOCOL}`);
      switch (data['type']) {
        case 'init': {
          engine = null; // a failed init leaves no engine behind (fail closed, like ca-engine.ts)
          const water = data['water'];
          const scene = data['scene'];
          if (scene !== undefined && !isRecord(scene)) throw new TypeError('init.scene must be an object { kind, seed? }');
          engine = new WaterEngine(
            data['profileId'] as string, data['rows'] as number, data['cols'] as number, data['layers'] as number, data['layerExchange'] as number,
            { ...(water === undefined ? {} : { water: water as Float32Array }), ...(scene === undefined ? {} : { scene: scene as unknown as WaterScene }) },
          );
          break;
        }
        case 'advance': need().advance(data['steps'] as number); break;
        case 'pour': need().pour(data['cells'] as number[], data['value'] as number); break;
        case 'profile': need().setProfile(data['profileId'] as string); break;
        case 'exchange': need().setExchange(data['layerExchange'] as number); break;
        case 'scene': {
          const scene = data['scene'];
          if (!isRecord(scene)) throw new TypeError('scene must be an object { kind, seed? }');
          need().setScene(scene as unknown as WaterScene);
          break;
        }
        default: throw new TypeError(`unknown message type ${String(data['type'])}`);
      }
      const frame = need().frame();
      post({ type: 'water-frame', protocol: WATER_PROTOCOL, ...(id === undefined ? {} : { id }), ...frame }, [frame.water.buffer as ArrayBuffer]);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      post({ type: 'error', protocol: WATER_PROTOCOL, ...(id === undefined ? {} : { id }), message }, []);
    }
  };
}

/** Profile rows offered in the game (edge and torus). */
export const WATER_PROFILES: readonly HexGolWaterProfile[] = HEXGOL_WATER_PROFILES;
