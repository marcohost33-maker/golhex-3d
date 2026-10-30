import { buildHexGolOddRNeighborTable } from './hexgol-topology.js';

export const HEXGOL_PLANAR_PROFILE_V1 =
  'H:B2/S34|odd-r|edge|single-color|no-modifiers' as const;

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

/** Modifier values of golhex-planar-golden-v1; anything else is outside the evidence. */
const V1_RULE_FIELDS: Readonly<Record<string, unknown>> = Object.freeze({
  family: 'totalistic-hex',
  label: 'H:B2/S34',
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

function validateState(state: HexGolPlanarStateV1): void {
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
    if (value !== 0 && value !== 1) throw new RangeError('v1 supports only color state 1 / empty');
  }
  for (const value of state.ghost) {
    if (value !== 0) throw new RangeError('v1 requires A4/ghost semantics off');
  }
  // HexGol keeps age 0 exactly for empty cells and age >= 1 for living ones (every
  // checkpoint of the vector obeys this); a mismatch is a state v1 never saw.
  for (let i = 0; i < n; i += 1) {
    if ((state.col[i] !== 0) !== (state.age[i] !== 0)) {
      throw new RangeError(`v1 requires age 0 exactly for empty cells (cell ${i})`);
    }
  }
}

function validateTotalisticRule(rule: HexGolTotalisticRuleV1): void {
  // V1 is intentionally NOT a generic totalistic engine. Only the exact profile
  // covered by the producer Golden Vectors is accepted.
  const birthIsB2 = Array.isArray(rule.birth)
    && rule.birth.length === 1
    && rule.birth[0] === 2;
  const survivalIsS34 = Array.isArray(rule.survival)
    && rule.survival.length === 2
    && rule.survival[0] === 3
    && rule.survival[1] === 4;
  if (!birthIsB2 || !survivalIsS34) {
    throw new RangeError('v1 supports exactly H:B2/S34');
  }
  // A set modifier used to be ignored silently (a4:true still stepped plain
  // B2/S34). Unknown keys are refused too: they could be modifiers of a newer
  // producer that this port does not know about.
  for (const [key, value] of Object.entries(rule)) {
    if (key === 'birth' || key === 'survival') continue;
    if (!Object.hasOwn(V1_RULE_FIELDS, key)) {
      throw new RangeError(`v1 does not know rule field '${key}'`);
    }
    if (value !== undefined && value !== V1_RULE_FIELDS[key]) {
      throw new RangeError(`v1 requires ${key}=${String(V1_RULE_FIELDS[key])}, got ${String(value)}`);
    }
  }
}

function validateNeighborTable(
  table: readonly number[],
  rows: number,
  cols: number,
): void {
  const cellCount = rows * cols;
  if (table.length !== cellCount * 6) {
    throw new RangeError('neighbor table must contain exactly six entries per cell');
  }
  const expected = buildHexGolOddRNeighborTable(rows, cols);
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
        `v1 requires exact odd-r edge topology; mismatch at ${index}: ${neighbor} != ${expected[index]}`,
      );
    }
  }
}

/**
 * Bounded port of the production HexGol transition used by Golden Vector v1.
 * The neighbour table comes from the caller but must equal the table rebuilt
 * by hexgol-topology.ts, so transition and topology parity are checked together.
 */
export function stepHexGolPlanarV1(
  state: HexGolPlanarStateV1,
  neighborTable: readonly number[],
  rule: HexGolTotalisticRuleV1,
): HexGolPlanarStepResultV1 {
  validateState(state);
  validateTotalisticRule(rule);
  const n = state.rows * state.cols;
  validateNeighborTable(neighborTable, state.rows, state.cols);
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
        throw new RangeError(`v1 has no evidence for age beyond ${AGE_MAX} (cell ${i})`);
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
