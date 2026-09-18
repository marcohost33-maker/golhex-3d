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

export interface HexGolTotalisticRuleV1 {
  readonly birth: readonly number[];
  readonly survival: readonly number[];
}

export interface HexGolPlanarStepResultV1 {
  readonly state: HexGolPlanarStateV1;
  readonly births: number;
  readonly deaths: number;
}

function validateState(state: HexGolPlanarStateV1): void {
  if (!Number.isSafeInteger(state.rows) || state.rows <= 0) throw new RangeError('rows must be a positive safe integer');
  if (!Number.isSafeInteger(state.cols) || state.cols <= 0) throw new RangeError('cols must be a positive safe integer');
  if (!Number.isSafeInteger(state.tick) || state.tick < 0) throw new RangeError('tick must be a non-negative safe integer');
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
}

function validateTotalisticRule(rule: HexGolTotalisticRuleV1): void {
  for (const [name, values] of [['birth', rule.birth], ['survival', rule.survival]] as const) {
    if (!Array.isArray(values) || values.length === 0) {
      throw new RangeError(`${name} must contain at least one neighbour count`);
    }
    const unique = new Set<number>();
    for (const value of values) {
      if (!Number.isSafeInteger(value) || value < 0 || value > 6) {
        throw new RangeError(`${name} contains invalid neighbour count: ${value}`);
      }
      if (unique.has(value)) throw new RangeError(`${name} contains duplicate count: ${value}`);
      unique.add(value);
    }
  }
}

function validateNeighborTable(table: readonly number[], cellCount: number): void {
  if (table.length !== cellCount * 6) {
    throw new RangeError('neighbor table must contain exactly six entries per cell');
  }
  for (const neighbor of table) {
    if (!Number.isSafeInteger(neighbor) || neighbor < -1 || neighbor >= cellCount) {
      throw new RangeError(`invalid neighbor index: ${neighbor}`);
    }
  }
}

/**
 * Bounded port of the production HexGol transition used by Golden Vector v1.
 * Topology comes from the producer fixture so transition parity is isolated
 * from the later coordinate/topology adapter parity gate.
 */
export function stepHexGolPlanarV1(
  state: HexGolPlanarStateV1,
  neighborTable: readonly number[],
  rule: HexGolTotalisticRuleV1,
): HexGolPlanarStepResultV1 {
  validateState(state);
  validateTotalisticRule(rule);
  const n = state.rows * state.cols;
  validateNeighborTable(neighborTable, n);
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
      age[i] = selfAlive ? Math.min((state.age[i] ?? 0) + 1, 0xffff) : 1;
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
