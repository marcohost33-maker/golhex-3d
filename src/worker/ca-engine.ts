// Cellular-automaton engine of the playable GolHex 3D file (v0.1.0).
//
// The dynamics is the HexGol parity port src/engines/hexgol-planar.ts::stepHexGolPlanar(),
// restricted to the rows of the evidenced profile matrix (16 HexGol totalistic rules x
// odd-r edge/torus, Golden Vectors v1/v2/v3 from HexGol's production stepLife()). Nothing
// here re-implements a transition: every tick goes through that one function, and the
// neighbour table comes from hexgol-topology.ts (byte-identical to the producer table).
//
// This is planar HexGol shown as 3D columns. It is NOT a 3D automaton:
// src/core/simulation.ts::step() stays PLACEHOLDER (Issue #22 promotion threshold untouched).
//
// The same handler runs inside the Web Worker and, as a fallback, on the main thread.
// Browser-safe: no node:* imports, no DOM types. Every message is validated and the
// handler fails closed with an 'error' reply that leaves the state untouched.
import {
  HEXGOL_PLANAR_PROFILES, hexGolPlanarProfile, stepHexGolPlanar,
  type HexGolPlanarProfile, type HexGolPlanarStateV1, type HexGolTotalisticRuleV1,
} from '../engines/hexgol-planar.js';
import { buildHexGolOddRNeighborTable, buildHexGolOddRTorusNeighborTable } from '../engines/hexgol-topology.js';

export const CA_PROTOCOL = 'golhex-ca-protocol-v1' as const;
/** Board sizes offered by the game (rows x cols); rows even, so every size is a well-formed torus. */
export const CA_SIZES: readonly (readonly [number, number])[] = Object.freeze([
  Object.freeze([16, 16] as const), Object.freeze([24, 24] as const), Object.freeze([32, 32] as const),
]);
export const CA_MAX_STEPS_PER_ADVANCE = 1000;

export interface CaFrame {
  readonly tick: number;
  readonly rows: number;
  readonly cols: number;
  readonly profileId: string;
  readonly col: Uint8Array;
  readonly age: Uint16Array;
  readonly population: number;
  readonly births: number;
  readonly deaths: number;
}

interface Correlated { readonly id?: number }
export type CaRequest =
  // `random` fills the new board in the same message (Codex P2 on #45): an init followed by a
  // separate random request let a clear/edit sent in between be overwritten by the random board.
  | ({ readonly type: 'init'; readonly protocol: typeof CA_PROTOCOL; readonly profileId: string; readonly rows: number; readonly cols: number; readonly live?: Uint8Array; readonly random?: { readonly seed: number; readonly density: number } } & Correlated)
  | ({ readonly type: 'advance'; readonly protocol: typeof CA_PROTOCOL; readonly steps: number } & Correlated)
  | ({ readonly type: 'edit'; readonly protocol: typeof CA_PROTOCOL; readonly cells: readonly number[]; readonly value: 0 | 1 } & Correlated)
  | ({ readonly type: 'rule'; readonly protocol: typeof CA_PROTOCOL; readonly profileId: string } & Correlated)
  | ({ readonly type: 'random'; readonly protocol: typeof CA_PROTOCOL; readonly seed: number; readonly density: number } & Correlated)
  | ({ readonly type: 'clear'; readonly protocol: typeof CA_PROTOCOL } & Correlated);

export type CaReply =
  | ({ readonly type: 'ca-frame'; readonly protocol: typeof CA_PROTOCOL } & CaFrame & Correlated)
  | ({ readonly type: 'error'; readonly protocol: typeof CA_PROTOCOL; readonly message: string } & Correlated);

function ruleOf(profile: HexGolPlanarProfile): HexGolTotalisticRuleV1 {
  return {
    family: 'totalistic-hex', label: profile.label, birth: [...profile.birth], survival: [...profile.survival],
    colorMode: 'mix', a1: false, a2: false, a3: false, a4: false, a5: 'off', sysT: false, spN: 0, adia: false,
  };
}

function tableOf(profile: HexGolPlanarProfile, rows: number, cols: number): number[] {
  return Array.from(profile.boundary === 'torus' ? buildHexGolOddRTorusNeighborTable(rows, cols) : buildHexGolOddRNeighborTable(rows, cols));
}

function assertSize(rows: unknown, cols: unknown): asserts rows is number {
  if (!CA_SIZES.some(([r, c]) => r === rows && c === cols)) {
    throw new RangeError(`board size ${String(rows)}x${String(cols)} is not offered (${CA_SIZES.map(([r, c]) => `${r}x${c}`).join(', ')})`);
  }
}

/** xorshift32 in [0, 1); deterministic for a given seed (shown in the UI, reproducible). */
export function randomBoard(cells: number, seed: number, density: number): Uint8Array {
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffff_ffff) throw new RangeError('seed must be an unsigned 32-bit integer');
  if (typeof density !== 'number' || !(density >= 0 && density <= 1)) throw new RangeError('density must be in [0, 1]');
  let x = seed >>> 0 || 0x9e3779b9;
  const out = new Uint8Array(cells);
  for (let i = 0; i < cells; i += 1) {
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    out[i] = x / 0x1_0000_0000 < density ? 1 : 0;
  }
  return out;
}

export class CaEngine {
  private profile: HexGolPlanarProfile;
  private table: number[];
  private state: HexGolPlanarStateV1;
  private lastBirths = 0;
  private lastDeaths = 0;

  constructor(profileId: string, rows: number, cols: number, live?: Uint8Array) {
    assertSize(rows, cols);
    this.profile = hexGolPlanarProfile(profileId); // throws outside the evidenced matrix
    this.table = tableOf(this.profile, rows, cols);
    const n = rows * cols;
    const col = new Uint8Array(n);
    const age = new Uint16Array(n);
    if (live !== undefined) {
      if (!(live instanceof Uint8Array) || live.length !== n) throw new RangeError(`live must be a Uint8Array of length ${n}`);
      const copy = new Uint8Array(live); // copy first, then validate the copy
      for (let i = 0; i < n; i += 1) {
        const v = copy[i]!;
        if (v !== 0 && v !== 1) throw new RangeError('live must contain only 0 and 1');
        col[i] = v;
        age[i] = v;
      }
    }
    this.state = { rows, cols, tick: 0, col, age, ghost: new Uint8Array(n) };
  }

  get profileId(): string { return this.profile.id; }
  get tick(): number { return this.state.tick; }

  /** All-or-nothing: the new state is committed only after every step succeeded. */
  advance(steps: number): void {
    if (!Number.isSafeInteger(steps) || steps < 1 || steps > CA_MAX_STEPS_PER_ADVANCE) {
      throw new RangeError(`steps must be an integer in [1, ${CA_MAX_STEPS_PER_ADVANCE}]`);
    }
    const rule = ruleOf(this.profile);
    let state = this.state;
    let births = 0;
    let deaths = 0;
    for (let s = 0; s < steps; s += 1) {
      const out = stepHexGolPlanar(this.profile.id, state, this.table, rule);
      state = out.state;
      births = out.births;
      deaths = out.deaths;
    }
    this.state = state;
    this.lastBirths = births;
    this.lastDeaths = deaths;
  }

  /** Sets cells alive (age 1, as a HexGol birth) or empty (age 0). The tick does not change. */
  edit(cells: readonly number[], value: 0 | 1): void {
    if (value !== 0 && value !== 1) throw new RangeError('value must be 0 or 1');
    if (!Array.isArray(cells) || cells.length > this.state.col.length) throw new RangeError('cells must be an array of cell indices');
    const n = this.state.col.length;
    for (const i of cells) if (!Number.isSafeInteger(i) || i < 0 || i >= n) throw new RangeError(`cell index out of range: ${String(i)}`);
    const col = this.state.col.slice();
    const age = this.state.age.slice();
    for (const i of cells) {
      if (value === 1 && col[i] === 0) { col[i] = 1; age[i] = 1; }
      if (value === 0) { col[i] = 0; age[i] = 0; }
    }
    this.state = { ...this.state, col, age };
  }

  /** Switches the rule (and with it possibly the boundary); the board and tick are kept. */
  setRule(profileId: string): void {
    const profile = hexGolPlanarProfile(profileId);
    const table = tableOf(profile, this.state.rows, this.state.cols);
    this.profile = profile;
    this.table = table;
  }

  randomize(seed: number, density: number): void {
    const live = randomBoard(this.state.col.length, seed, density);
    this.state = { ...this.state, tick: 0, col: live, age: Uint16Array.from(live), ghost: new Uint8Array(live.length) };
    this.lastBirths = 0;
    this.lastDeaths = 0;
  }

  clear(): void {
    const n = this.state.col.length;
    this.state = { ...this.state, tick: 0, col: new Uint8Array(n), age: new Uint16Array(n), ghost: new Uint8Array(n) };
    this.lastBirths = 0;
    this.lastDeaths = 0;
  }

  frame(): CaFrame {
    let population = 0;
    for (const v of this.state.col) population += v;
    return {
      tick: this.state.tick, rows: this.state.rows, cols: this.state.cols, profileId: this.profile.id,
      col: this.state.col.slice(), age: this.state.age.slice(), population, births: this.lastBirths, deaths: this.lastDeaths,
    };
  }
}

export type PostCaReply = (reply: CaReply, transfer: ArrayBuffer[]) => void;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Every request (except a failing one) replies with the resulting frame; errors leave the engine untouched. */
export function createCaHandler(post: PostCaReply): (data: unknown) => void {
  let engine: CaEngine | null = null;
  const need = (): CaEngine => {
    if (engine === null) throw new Error('request before a successful init');
    return engine;
  };
  return (data: unknown): void => {
    let id: number | undefined;
    try {
      if (!isRecord(data)) throw new TypeError(`expected protocol ${CA_PROTOCOL}`);
      const rawId = data['id'];
      if (rawId !== undefined) {
        if (typeof rawId !== 'number' || !Number.isSafeInteger(rawId) || rawId < 0) throw new RangeError('id must be a safe integer >= 0');
        id = rawId;
      }
      if (data['protocol'] !== CA_PROTOCOL) throw new TypeError(`expected protocol ${CA_PROTOCOL}`);
      switch (data['type']) {
        case 'init': {
          engine = null;
          const random = data['random'];
          if (random !== undefined && (!isRecord(random) || data['live'] !== undefined)) {
            throw new TypeError('init.random must be an object { seed, density } and cannot be combined with live');
          }
          const next = new CaEngine(data['profileId'] as string, data['rows'] as number, data['cols'] as number, data['live'] as Uint8Array | undefined);
          if (random !== undefined) next.randomize(random['seed'] as number, random['density'] as number);
          engine = next; // committed only after the whole init (board and random fill) succeeded
          break;
        }
        case 'advance': need().advance(data['steps'] as number); break;
        case 'edit': need().edit(data['cells'] as number[], data['value'] as 0 | 1); break;
        case 'rule': need().setRule(data['profileId'] as string); break;
        case 'random': need().randomize(data['seed'] as number, data['density'] as number); break;
        case 'clear': need().clear(); break;
        default: throw new TypeError(`unknown message type ${String(data['type'])}`);
      }
      const frame = need().frame();
      post({ type: 'ca-frame', protocol: CA_PROTOCOL, ...(id === undefined ? {} : { id }), ...frame },
        [frame.col.buffer as ArrayBuffer, frame.age.buffer as ArrayBuffer]);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      post({ type: 'error', protocol: CA_PROTOCOL, ...(id === undefined ? {} : { id }), message }, []);
    }
  };
}

/** Profile rows offered in the game, in HexGol's rule order (edge and torus each). */
export const CA_PROFILES: readonly HexGolPlanarProfile[] = HEXGOL_PLANAR_PROFILES;
