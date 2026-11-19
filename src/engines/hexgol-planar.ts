import { buildHexGolOddRNeighborTable, buildHexGolOddRTorusNeighborTable } from './hexgol-topology.js';

export const HEXGOL_PLANAR_PROFILE_V1 =
  'H:B2/S34|odd-r|edge|single-color|no-modifiers' as const;

/**
 * Profile matrix (Issue #22): every row is backed by its own producer Golden Vector
 * (contracts/golhex-planar-golden-v1.json, contracts/golhex-planar-golden-v2/*.json).
 * The transition below is generic totalistic, but ONLY these rows are accepted: a rule,
 * boundary or modifier outside the matrix is refused, never extrapolated.
 */
export type HexGolPlanarBoundary = 'edge' | 'torus';
export interface HexGolPlanarProfile {
  readonly id: string;
  /** Prefix of every error message ("v1" keeps the v1 messages stable). */
  readonly tag: string;
  readonly label: string;
  readonly birth: readonly number[];
  readonly survival: readonly number[];
  readonly boundary: HexGolPlanarBoundary;
  /** Golden Vector that evidences the row. */
  readonly evidence: string;
  /**
   * Issue #22 promotion threshold: only rows marked 'production' may back the 3D
   * entry point (src/core/simulation.ts::step()). Every row is an opt-in adapter until
   * the matrix explicitly names its production rows (gated in tests).
   */
  readonly support: 'opt-in-adapter' | 'production';
}

export const HEXGOL_PLANAR_PROFILES: readonly HexGolPlanarProfile[] = Object.freeze([
  Object.freeze({ id: HEXGOL_PLANAR_PROFILE_V1, tag: 'v1', label: 'H:B2/S34', birth: Object.freeze([2]), survival: Object.freeze([3, 4]),
    boundary: 'edge', evidence: 'contracts/golhex-planar-golden-v1.json', support: 'opt-in-adapter' } as const),
  Object.freeze({ id: 'H:B2/S35|odd-r|edge|single-color|no-modifiers', tag: 'b2s35-oddr-edge', label: 'H:B2/S35 (Bays)',
    birth: Object.freeze([2]), survival: Object.freeze([3, 5]), boundary: 'edge',
    evidence: 'contracts/golhex-planar-golden-v2/b2s35-oddr-edge.json', support: 'opt-in-adapter' } as const),
  Object.freeze({ id: 'H:B2/S34|odd-r|torus|single-color|no-modifiers', tag: 'b2s34-oddr-torus', label: 'H:B2/S34',
    birth: Object.freeze([2]), survival: Object.freeze([3, 4]), boundary: 'torus',
    evidence: 'contracts/golhex-planar-golden-v2/b2s34-oddr-torus.json', support: 'opt-in-adapter' } as const),
]);

export function hexGolPlanarProfile(id: string): HexGolPlanarProfile {
  const profile = HEXGOL_PLANAR_PROFILES.find((p) => p.id === id);
  if (!profile) throw new RangeError(`profile '${id}' is not in the evidenced HexGol parity matrix`);
  return profile;
}

export interface HexGolPlanarStateV1 {
  readonly rows: number;
  readonly cols: number;
  readonly tick: number;
  readonly col: Uint8Array;
  readonly age: Uint16Array;
  readonly ghost: Uint8Array;
}

/**
 * The producer's rule record. Only `birth`/`survival` drive the transition; every
 * other field is a HexGol modifier that v1 does not implement, so it is accepted
 * only at the value the Golden Vector was produced with (absent = that value).
 */
export interface HexGolTotalisticRuleV1 {
  readonly birth: readonly number[];
  readonly survival: readonly number[];
  readonly family?: string;
  readonly label?: string;
  readonly colorMode?: string;
  readonly a1?: boolean;
  readonly a2?: boolean;
  readonly a3?: boolean;
  readonly a4?: boolean;
  readonly a5?: string;
  readonly sysT?: boolean;
  readonly spN?: number;
  readonly adia?: boolean;
}

/** Modifier values of every evidenced profile (all modifiers off); anything else is outside the evidence. */
const MODIFIERS_OFF: Readonly<Record<string, unknown>> = Object.freeze({
  family: 'totalistic-hex',
  colorMode: 'mix',
  a1: false,
  a2: false,
  a3: false,
  a4: false,
  a5: 'off',
  sysT: false,
  spN: 0,
  adia: false,
});

const AGE_MAX = 0xffff;

export interface HexGolPlanarStepResultV1 {
  readonly state: HexGolPlanarStateV1;
  readonly births: number;
  readonly deaths: number;
}

function validateState(state: HexGolPlanarStateV1, tag: string): void {
  if (!Number.isSafeInteger(state.rows) || state.rows <= 0) throw new RangeError('rows must be a positive safe integer');
  if (!Number.isSafeInteger(state.cols) || state.cols <= 0) throw new RangeError('cols must be a positive safe integer');
  if (
    !Number.isSafeInteger(state.tick) ||
    state.tick < 0 ||
    state.tick >= Number.MAX_SAFE_INTEGER
  ) {
    throw new RangeError('tick must be a non-negative safe integer below MAX_SAFE_INTEGER');
  }
  const n = state.rows * state.cols;
  if (state.col.length !== n || state.age.length !== n || state.ghost.length !== n) {
    throw new RangeError('state buffers do not match rows*cols');
  }
  for (const value of state.col) {
    if (value !== 0 && value !== 1) throw new RangeError(`${tag} supports only color state 1 / empty`);
  }
  for (const value of state.ghost) {
    if (value !== 0) throw new RangeError(`${tag} requires A4/ghost semantics off`);
  }
  // HexGol keeps age 0 exactly for empty cells and age >= 1 for living ones (every
  // checkpoint of the vector obeys this); a mismatch is a state v1 never saw.
  for (let i = 0; i < n; i += 1) {
    if ((state.col[i] !== 0) !== (state.age[i] !== 0)) {
      throw new RangeError(`${tag} requires age 0 exactly for empty cells (cell ${i})`);
    }
  }
}

/**
 * Exact list equality that does NOT skip holes: Array.prototype.every() ignores the
 * holes of a sparse array, so `new Array(1)` used to match `[2]` (Codex review of #40).
 * Every expected index must be an own element of `a` holding exactly that number.
 */
function sameList(a: unknown, b: readonly number[]): boolean {
  if (!Array.isArray(a) || a.length !== b.length) return false;
  for (let i = 0; i < b.length; i += 1) {
    if (!Object.hasOwn(a, i) || a[i] !== b[i]) return false;
  }
  return true;
}

function validateTotalisticRule(rule: HexGolTotalisticRuleV1, profile: HexGolPlanarProfile): void {
  // Not a generic totalistic engine at the API: only the exact rule of the profile
  // row is accepted (Issue #22: partial rows must not widen the public claim).
  if (!sameList(rule.birth, profile.birth) || !sameList(rule.survival, profile.survival)) {
    throw new RangeError(`${profile.tag} supports exactly ${profile.label.split(' ')[0]}`);
  }
  // A set modifier used to be ignored silently (a4:true still stepped plain
  // B2/S34). Unknown keys are refused too: they could be modifiers of a newer
  // producer that this port does not know about.
  const fields: Readonly<Record<string, unknown>> = { ...MODIFIERS_OFF, label: profile.label };
  for (const [key, value] of Object.entries(rule)) {
    if (key === 'birth' || key === 'survival') continue;
    if (!Object.hasOwn(fields, key)) {
      throw new RangeError(`${profile.tag} does not know rule field '${key}'`);
    }
    if (value !== undefined && value !== fields[key]) {
      throw new RangeError(`${profile.tag} requires ${key}=${String(fields[key])}, got ${String(value)}`);
    }
  }
}

/**
 * HexGol's odd-r box-torus is a torus only for an even row count >= 4 and >= 3 columns.
 * Measured against the producer (2026-11-10): odd rows >= 3 give an ASYMMETRIC neighbour
 * relation (j next to i but not i next to j), 1-2 rows or columns give self or duplicate
 * neighbours; even rows >= 4 with >= 3 columns are well formed up to 40x40. Parity would
 * still hold there (same table), but the profile claims a torus, so those sizes are refused.
 */
export function assertWellFormedHexGolTorus(table: ArrayLike<number>, rows: number, cols: number, tag: string): void {
  if (rows % 2 !== 0 || rows < 4 || cols < 3) {
    throw new RangeError(`${tag} requires an even row count >= 4 and >= 3 columns for a well-formed odd-r torus (got ${rows}x${cols})`);
  }
  const n = rows * cols;
  for (let i = 0; i < n; i += 1) {
    const seen = new Set<number>();
    for (let k = 0; k < 6; k += 1) {
      const j = table[i * 6 + k]!;
      if (j === i || seen.has(j)) throw new RangeError(`${tag} torus cell ${i} has a self or duplicate neighbour`);
      seen.add(j);
      let back = false;
      for (let m = 0; m < 6; m += 1) if (table[j * 6 + m] === i) back = true;
      if (!back) throw new RangeError(`${tag} torus neighbour relation is not symmetric at ${i} -> ${j}`);
    }
  }
}

function validateNeighborTable(
  table: readonly number[],
  rows: number,
  cols: number,
  profile: HexGolPlanarProfile,
): void {
  const cellCount = rows * cols;
  if (table.length !== cellCount * 6) {
    throw new RangeError('neighbor table must contain exactly six entries per cell');
  }
  const expected = profile.boundary === 'torus'
    ? buildHexGolOddRTorusNeighborTable(rows, cols)
    : buildHexGolOddRNeighborTable(rows, cols);
  for (let index = 0; index < table.length; index += 1) {
    const neighbor = table[index];
    if (
      neighbor === undefined ||
      !Number.isSafeInteger(neighbor) ||
      neighbor < -1 ||
      neighbor >= cellCount
    ) {
      throw new RangeError(`invalid neighbor index at ${index}: ${neighbor}`);
    }
    if (neighbor !== expected[index]) {
      throw new RangeError(
        `${profile.tag} requires exact odd-r ${profile.boundary} topology; mismatch at ${index}: ${neighbor} != ${expected[index]}`,
      );
    }
  }
  if (profile.boundary === 'torus') assertWellFormedHexGolTorus(table, rows, cols, profile.tag);
}

/**
 * Bounded port of the production HexGol transition used by Golden Vector v1
 * (kept as the v1 entry point; the matrix entry point is stepHexGolPlanar).
 * The neighbour table comes from the caller but must equal the table rebuilt
 * by hexgol-topology.ts, so transition and topology parity are checked together.
 */
export function stepHexGolPlanarV1(
  state: HexGolPlanarStateV1,
  neighborTable: readonly number[],
  rule: HexGolTotalisticRuleV1,
): HexGolPlanarStepResultV1 {
  return stepHexGolPlanar(HEXGOL_PLANAR_PROFILE_V1, state, neighborTable, rule);
}

/**
 * One step for a row of the profile matrix. Rule, boundary/topology, colour and
 * modifier semantics are all checked against the row before anything is computed.
 */
export function stepHexGolPlanar(
  profileId: string,
  state: HexGolPlanarStateV1,
  neighborTable: readonly number[],
  rule: HexGolTotalisticRuleV1,
): HexGolPlanarStepResultV1 {
  const profile = hexGolPlanarProfile(profileId);
  validateState(state, profile.tag);
  validateTotalisticRule(rule, profile);
  const n = state.rows * state.cols;
  validateNeighborTable(neighborTable, state.rows, state.cols, profile);
  const birth = new Set(rule.birth);
  const survival = new Set(rule.survival);

  const col = new Uint8Array(n);
  const age = new Uint16Array(n);
  const ghost = new Uint8Array(n);
  let births = 0;
  let deaths = 0;

  for (let i = 0; i < n; i += 1) {
    let live = 0;
    const base = i * 6;
    for (let k = 0; k < 6; k += 1) {
      const neighbor = neighborTable[base + k] ?? -1;
      if (neighbor >= 0 && (state.col[neighbor] ?? 0) !== 0) live += 1;
    }

    const selfAlive = (state.col[i] ?? 0) !== 0;
    const nextAlive = selfAlive ? survival.has(live) : birth.has(live);
    if (nextAlive) {
      col[i] = 1;
      if (selfAlive && (state.age[i] ?? 0) >= AGE_MAX) {
        // No vector shows what the producer does past 0xffff; refuse instead of
        // inventing a saturation rule.
        throw new RangeError(`${profile.tag} has no evidence for age beyond ${AGE_MAX} (cell ${i})`);
      }
      age[i] = selfAlive ? (state.age[i] ?? 0) + 1 : 1;
      if (!selfAlive) births += 1;
    } else if (selfAlive) {
      deaths += 1;
    }
  }

  return Object.freeze({
    state: Object.freeze({
      rows: state.rows,
      cols: state.cols,
      tick: state.tick + 1,
      col,
      age,
      ghost,
    }),
    births,
    deaths,
  });
}
