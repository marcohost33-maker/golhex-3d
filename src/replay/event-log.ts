// ROADMAP-#10 Event-Sourcing: a versioned command list for the conservative
// FVM field (src/core/fvm.ts), its canonical byte encoding, and a replay that
// records one checkpoint per event. The FVM is the only non-PLACEHOLDER
// dynamics in this repo; the CA step() stays out of scope until ROADMAP-#5.
//
// Determinism contract (ADR-001): R3 within one backend. Every float in the
// canonical form is written as its IEEE-754 bit pattern, so -0, subnormals and
// the last ULP survive a save/load round trip (JSON numbers would turn -0 into
// 0). The state hash covers the field bytes in explicit little-endian order,
// independent of the host's endianness.
import { createHash } from 'node:crypto';
import { diffusionStep, type DiffusionParameters } from '../core/fvm.js';
import { validateShape, type GridShape } from '../hex/grid.js';

export const EVENT_LOG_SCHEMA = 'golhex-fvm-event-log-v1';
export const FVM_STATE_HASH_SCHEMA = 'golhex-fvm-state-hash-v1';

/**
 * Upper bound on the total work of one replay, in cell visits (fail closed, not
 * a hang): every checkpoint (the initial one and one per event) copies and
 * hashes the whole field (`cells` visits each), and every diffusion substep
 * visits every cell once more. Forcing events are therefore NOT free (Codex
 * review on PR #36: 1e5 `set` events on 2^20 cells were ~1e11 visits).
 * Measured 2026-11-03 (Node 22, this container): ~1e6 diffusion cell-steps/s,
 * so the bound is ~10 s per replay; an exactly certified A/B runs 4 replays
 * plus the certificate (docs/EVENT_REPLAY.md, benchmark).
 */
export const MAX_REPLAY_WORK = 10_000_000;
/** Upper bound on grid cells (a field is allocated before any event runs). */
export const MAX_REPLAY_CELLS = 1 << 20;
/** Upper bound on events per log. */
export const MAX_EVENTS = 100_000;
/** Upper bound on the canonical text accepted by decodeEventLog (bytes of UTF-16 code units). */
export const MAX_LOG_TEXT_LENGTH = 16 * 1024 * 1024;
/** Upper bound on substeps of a single diffuse command. */
export const MAX_DIFFUSE_STEPS = 1_000_000;

export type InitialCondition =
  | { readonly kind: 'zero' }
  | { readonly kind: 'constant'; readonly value: number };

export interface FvmLogHeader {
  readonly shape: GridShape;
  readonly geometry: { readonly edgeLength: number; readonly height: number };
  readonly diffusivity: number;
  readonly initial: InitialCondition;
}

/** Forcing: adds `amount` to one cell (changes mass by exactly the stored sum). */
export interface InjectCommand { readonly kind: 'inject'; readonly cell: number; readonly amount: number }
/** Forcing: overwrites one cell. */
export interface SetCommand { readonly kind: 'set'; readonly cell: number; readonly value: number }
/** Dynamics: `steps` explicit FVM steps of size `dt` (CFL enforced by diffusionStep). */
export interface DiffuseCommand { readonly kind: 'diffuse'; readonly dt: number; readonly steps: number }

export type FvmCommand = InjectCommand | SetCommand | DiffuseCommand;

export interface FvmEventLog {
  readonly header: FvmLogHeader;
  readonly events: readonly FvmCommand[];
}

const bitsView = new DataView(new ArrayBuffer(8));

/** IEEE-754 binary64 bit pattern as 16 lowercase hex digits (big-endian). */
export function float64ToHex(value: number): string {
  bitsView.setFloat64(0, value, false);
  return bitsView.getBigUint64(0, false).toString(16).padStart(16, '0');
}

export function hexToFloat64(hex: string): number {
  if (typeof hex !== 'string' || !/^[0-9a-f]{16}$/.test(hex)) {
    throw new TypeError(`float must be encoded as 16 lowercase hex digits, got ${JSON.stringify(hex)}`);
  }
  bitsView.setBigUint64(0, BigInt(`0x${hex}`), false);
  return bitsView.getFloat64(0, false);
}

function assertExactKeys(name: string, value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(`${name} must be an object`);
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    throw new TypeError(`${name} must have exactly the keys ${expected.join(', ')}; got ${actual.join(', ')}`);
  }
  return value as Record<string, unknown>;
}

function assertFinite(name: string, value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new RangeError(`${name} must be a finite number`);
  return value;
}

function assertPositive(name: string, value: unknown): number {
  const x = assertFinite(name, value);
  if (!(x > 0)) throw new RangeError(`${name} must be > 0`);
  return x;
}

function assertNonNegative(name: string, value: unknown): number {
  const x = assertFinite(name, value);
  if (!(x >= 0)) throw new RangeError(`${name} must be >= 0`);
  return x;
}

function cellCount(shape: GridShape): number {
  return shape.width * shape.height * shape.depth;
}

/**
 * Strict structural validation: unknown kinds, extra or missing keys,
 * non-integer cells and non-finite floats are rejected instead of ignored.
 * Returns a normalised, frozen copy whose key order is canonical.
 */
export function validateEventLog(log: FvmEventLog): FvmEventLog {
  const root = assertExactKeys('log', log, ['header', 'events']);
  const header = assertExactKeys('header', root.header, ['shape', 'geometry', 'diffusivity', 'initial']);
  const rawShape = assertExactKeys('shape', header.shape, ['width', 'height', 'depth']);
  const shape = Object.freeze({
    width: rawShape.width as number, height: rawShape.height as number, depth: rawShape.depth as number,
  });
  validateShape(shape);
  if (cellCount(shape) > MAX_REPLAY_CELLS) throw new RangeError(`grid exceeds ${MAX_REPLAY_CELLS} cells`);
  const rawGeometry = assertExactKeys('geometry', header.geometry, ['edgeLength', 'height']);
  const geometry = Object.freeze({
    edgeLength: assertPositive('geometry.edgeLength', rawGeometry.edgeLength),
    height: assertPositive('geometry.height', rawGeometry.height),
  });
  const diffusivity = assertNonNegative('diffusivity', header.diffusivity);
  const rawInitial = header.initial as { kind?: unknown } | null;
  let initial: InitialCondition;
  if (rawInitial !== null && typeof rawInitial === 'object' && rawInitial.kind === 'zero') {
    assertExactKeys('initial', rawInitial, ['kind']);
    initial = Object.freeze({ kind: 'zero' });
  } else if (rawInitial !== null && typeof rawInitial === 'object' && rawInitial.kind === 'constant') {
    const fields = assertExactKeys('initial', rawInitial, ['kind', 'value']);
    initial = Object.freeze({ kind: 'constant', value: assertFinite('initial.value', fields.value) });
  } else {
    throw new TypeError('initial.kind must be "zero" or "constant"');
  }

  if (!Array.isArray(root.events)) throw new TypeError('events must be an array');
  if (root.events.length > MAX_EVENTS) throw new RangeError(`log exceeds ${MAX_EVENTS} events`);
  const cells = cellCount(shape);
  const assertCell = (name: string, value: unknown): number => {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value >= cells) {
      throw new RangeError(`${name} must be an integer cell index in [0, ${cells})`);
    }
    return value;
  };
  // Initial checkpoint plus one checkpoint per event; diffusion substeps add below.
  let work = cells * (root.events.length + 1);
  if (work > MAX_REPLAY_WORK) {
    throw new RangeError(`replay budget exceeded: ${root.events.length} events on ${cells} cells exceed ${MAX_REPLAY_WORK} cell visits`);
  }
  const events = root.events.map((raw: unknown, index: number): FvmCommand => {
    const name = `events[${index}]`;
    const kind = (raw as { kind?: unknown } | null)?.kind;
    if (kind === 'inject') {
      const e = assertExactKeys(name, raw, ['kind', 'cell', 'amount']);
      return Object.freeze({ kind, cell: assertCell(`${name}.cell`, e.cell), amount: assertFinite(`${name}.amount`, e.amount) });
    }
    if (kind === 'set') {
      const e = assertExactKeys(name, raw, ['kind', 'cell', 'value']);
      return Object.freeze({ kind, cell: assertCell(`${name}.cell`, e.cell), value: assertFinite(`${name}.value`, e.value) });
    }
    if (kind === 'diffuse') {
      const e = assertExactKeys(name, raw, ['kind', 'dt', 'steps']);
      const steps = e.steps;
      if (typeof steps !== 'number' || !Number.isSafeInteger(steps) || steps < 1 || steps > MAX_DIFFUSE_STEPS) {
        throw new RangeError(`${name}.steps must be an integer in [1, ${MAX_DIFFUSE_STEPS}]`);
      }
      work += steps * cells;
      if (work > MAX_REPLAY_WORK) {
        throw new RangeError(`replay budget exceeded: more than ${MAX_REPLAY_WORK} cell visits`);
      }
      return Object.freeze({ kind, dt: assertNonNegative(`${name}.dt`, e.dt), steps });
    }
    throw new TypeError(`${name}.kind must be "inject", "set" or "diffuse"; got ${JSON.stringify(kind)}`);
  });
  return Object.freeze({
    header: Object.freeze({ shape, geometry, diffusivity, initial }),
    events: Object.freeze(events),
  });
}

function encodeCommand(command: FvmCommand): Record<string, unknown> {
  switch (command.kind) {
    case 'inject': return { kind: 'inject', cell: command.cell, amount: float64ToHex(command.amount) };
    case 'set': return { kind: 'set', cell: command.cell, value: float64ToHex(command.value) };
    case 'diffuse': return { kind: 'diffuse', dt: float64ToHex(command.dt), steps: command.steps };
  }
}

/** Canonical text form: fixed key order, floats as bit patterns, one trailing newline. */
export function encodeEventLog(log: FvmEventLog): string {
  const valid = validateEventLog(log);
  const { header } = valid;
  const canonical = {
    schema: EVENT_LOG_SCHEMA,
    header: {
      shape: { width: header.shape.width, height: header.shape.height, depth: header.shape.depth },
      geometry: { edgeLength: float64ToHex(header.geometry.edgeLength), height: float64ToHex(header.geometry.height) },
      diffusivity: float64ToHex(header.diffusivity),
      initial: header.initial.kind === 'zero'
        ? { kind: 'zero' }
        : { kind: 'constant', value: float64ToHex(header.initial.value) },
    },
    events: valid.events.map(encodeCommand),
  };
  return `${JSON.stringify(canonical)}\n`;
}

function decodeCommand(raw: unknown, index: number): FvmCommand {
  const kind = (raw as { kind?: unknown } | null)?.kind;
  const name = `events[${index}]`;
  if (kind === 'inject') {
    const e = assertExactKeys(name, raw, ['kind', 'cell', 'amount']);
    return { kind, cell: e.cell as number, amount: hexToFloat64(e.amount as string) };
  }
  if (kind === 'set') {
    const e = assertExactKeys(name, raw, ['kind', 'cell', 'value']);
    return { kind, cell: e.cell as number, value: hexToFloat64(e.value as string) };
  }
  if (kind === 'diffuse') {
    const e = assertExactKeys(name, raw, ['kind', 'dt', 'steps']);
    return { kind, dt: hexToFloat64(e.dt as string), steps: e.steps as number };
  }
  throw new TypeError(`${name}.kind must be "inject", "set" or "diffuse"; got ${JSON.stringify(kind)}`);
}

/**
 * Inverse of encodeEventLog. Rejects other schemas and any text that is not
 * byte-identical to the canonical re-encoding (no silent normalisation).
 */
export function decodeEventLog(text: string): FvmEventLog {
  if (typeof text !== 'string') throw new TypeError('event log text must be a string');
  if (text.length > MAX_LOG_TEXT_LENGTH) throw new RangeError(`event log text exceeds ${MAX_LOG_TEXT_LENGTH} characters`);
  const root = assertExactKeys('log', JSON.parse(text), ['schema', 'header', 'events']);
  if (root.schema !== EVENT_LOG_SCHEMA) throw new TypeError(`unsupported event-log schema ${JSON.stringify(root.schema)}`);
  const header = assertExactKeys('header', root.header, ['shape', 'geometry', 'diffusivity', 'initial']);
  const geometry = assertExactKeys('geometry', header.geometry, ['edgeLength', 'height']);
  const initialRaw = header.initial as { kind?: unknown } | null;
  const initial: InitialCondition = initialRaw?.kind === 'constant'
    ? { kind: 'constant', value: hexToFloat64(assertExactKeys('initial', initialRaw, ['kind', 'value']).value as string) }
    : (assertExactKeys('initial', initialRaw, ['kind']), { kind: initialRaw?.kind as 'zero' });
  if (!Array.isArray(root.events)) throw new TypeError('events must be an array');
  const log = validateEventLog({
    header: {
      shape: header.shape as GridShape,
      geometry: { edgeLength: hexToFloat64(geometry.edgeLength as string), height: hexToFloat64(geometry.height as string) },
      diffusivity: hexToFloat64(header.diffusivity as string),
      initial,
    },
    events: root.events.map(decodeCommand),
  });
  if (encodeEventLog(log) !== text) throw new TypeError('event log is not in canonical form');
  return log;
}

/** SHA-256 of the canonical encoding: identical command lists <=> identical log hash. */
export function eventLogHash(log: FvmEventLog): string {
  return createHash('sha256').update(encodeEventLog(log), 'utf8').digest('hex');
}

/** SHA-256 over a fixed header and the field bytes in explicit little-endian order. */
export function fvmStateHash(field: Float64Array, shape: GridShape): string {
  validateShape(shape);
  if (!(field instanceof Float64Array) || field.length !== cellCount(shape)) {
    throw new RangeError('field must be a Float64Array matching the shape');
  }
  const bytes = new Uint8Array(field.length * 8);
  const view = new DataView(bytes.buffer);
  for (let index = 0; index < field.length; index += 1) view.setFloat64(index * 8, field[index]!, true);
  const header = JSON.stringify({
    schema: FVM_STATE_HASH_SCHEMA,
    shape: { width: shape.width, height: shape.height, depth: shape.depth },
    encoding: 'f64-le-v1',
  });
  return createHash('sha256').update(header, 'utf8').update('\0').update(bytes).digest('hex');
}

export function initialField(header: FvmLogHeader): Float64Array {
  const field = new Float64Array(cellCount(header.shape));
  if (header.initial.kind === 'constant') field.fill(header.initial.value);
  return field;
}

export type FvmSubstep = (field: Float64Array, shape: GridShape, parameters: DiffusionParameters) => Float64Array;

/**
 * Applies one command to a copy of `field`; never mutates the input. `step` is
 * the explicit substep (production: diffusionStep); tests inject mutants here.
 */
export function applyFvmCommand(
  field: Float64Array,
  header: FvmLogHeader,
  command: FvmCommand,
  step: FvmSubstep = diffusionStep,
): Float64Array {
  switch (command.kind) {
    case 'inject': {
      const next = field.slice();
      const value = next[command.cell]! + command.amount;
      if (!Number.isFinite(value)) throw new RangeError(`inject at cell ${command.cell} overflows`);
      next[command.cell] = value;
      return next;
    }
    case 'set': {
      const next = field.slice();
      next[command.cell] = command.value;
      return next;
    }
    case 'diffuse': {
      const parameters = { ...header.geometry, diffusivity: header.diffusivity, dt: command.dt };
      let next = field;
      for (let k = 0; k < command.steps; k += 1) next = step(next, header.shape, parameters);
      return next === field ? field.slice() : next;
    }
  }
}

export interface ReplayCheckpoint {
  /** 0 = initial condition, k = state after events[k - 1]. */
  readonly index: number;
  readonly hash: string;
}

export interface ReplayResult {
  readonly logHash: string;
  readonly checkpoints: readonly ReplayCheckpoint[];
  readonly final: Float64Array;
}

/** Replays a log from its initial condition, hashing the state after every event. */
export function replayEventLog(log: FvmEventLog): ReplayResult {
  const valid = validateEventLog(log);
  let field = initialField(valid.header);
  const checkpoints: ReplayCheckpoint[] = [{ index: 0, hash: fvmStateHash(field, valid.header.shape) }];
  valid.events.forEach((command, k) => {
    field = applyFvmCommand(field, valid.header, command);
    checkpoints.push({ index: k + 1, hash: fvmStateHash(field, valid.header.shape) });
  });
  return { logHash: eventLogHash(valid), checkpoints, final: field };
}
