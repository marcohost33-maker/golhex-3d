import { createHash } from 'node:crypto';
import { coordOf, indexOf, neighbors, validateShape, type GridShape } from '../hex/grid.js';

export interface SimulationState {
  readonly shape: GridShape;
  readonly tick: number;
  readonly seed: number;
  readonly cells: Uint8Array;
}

const UINT32_MAX = 0xffff_ffff;

function assertSeed(seed: number): void {
  if (!Number.isInteger(seed) || seed < 0 || seed > UINT32_MAX) {
    throw new RangeError('seed must be an unsigned 32-bit integer');
  }
}

function nextRandom(state: number): number {
  let x = state | 0;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  return x >>> 0;
}

function canonicalShape(shape: GridShape): GridShape {
  validateShape(shape);
  return Object.freeze({ width: shape.width, height: shape.height, depth: shape.depth });
}

export function validateState(state: SimulationState): void {
  validateShape(state.shape);
  if (!Number.isSafeInteger(state.tick) || state.tick < 0) {
    throw new RangeError('tick must be a non-negative safe integer');
  }
  assertSeed(state.seed);
  if (!(state.cells instanceof Uint8Array)) throw new TypeError('cells must be a Uint8Array');

  const expected = state.shape.width * state.shape.height * state.shape.depth;
  if (state.cells.length !== expected) throw new RangeError('cell buffer length does not match shape');
  for (const cell of state.cells) {
    if (cell !== 0 && cell !== 1) throw new RangeError('cells must contain only binary values');
  }
}

export function createState(shape: GridShape, seed: number): SimulationState {
  const normalizedShape = canonicalShape(shape);
  assertSeed(seed);
  const cells = new Uint8Array(normalizedShape.width * normalizedShape.height * normalizedShape.depth);
  let random = seed >>> 0;
  for (let index = 0; index < cells.length; index += 1) {
    random = nextRandom(random || 0x9e3779b9);
    cells[index] = random & 1;
  }
  return Object.freeze({ shape: normalizedShape, tick: 0, seed, cells });
}

/**
 * Marker: the current {@link step} rule is a PLACEHOLDER, not the canonical dynamics.
 *
 * It is a self-authored Conway-style Life rule (B3/S23) over the 6+2 prism
 * neighbourhood, used only to exercise the deterministic-state plumbing
 * (encoding, hashing, buffer handling). It is NOT the golhex-v29 engine port.
 *
 * No dynamics claim ("this reproduces golhex") may be made about this function.
 * The real dynamics arrive with the CA/rval engine adapter, tracked as
 * ROADMAP-#5 in `docs/ROADMAP.md` (milestone M1). That is a ROADMAP ticket
 * number, NOT a GitHub issue number: GitHub numbers issues and PRs in one
 * shared sequence, so the bare form resolves to an unrelated merged PR (checked
 * 2026-08-16: the placeholder-label PR). The adapter MUST
 * pass a parity gate against golhex-v29 golden vectors (bit-identical field
 * state after N steps) BEFORE any dynamics claim — per CONCEPT §7 "Paritaet VOR
 * 3D". Until ROADMAP-#5 lands, treat step() output as scaffolding, not physics.
 */
export const STEP_RULE = 'PLACEHOLDER-conway-b3s23' as const;

/**
 * PLACEHOLDER dynamics (see {@link STEP_RULE}). Conway B3/S23 over the prism
 * neighbourhood. Deterministic and total; correctness of the *rule* is out of
 * scope until the parity-gated engine port (ROADMAP-#5) replaces it.
 */
export function step(state: SimulationState): SimulationState {
  validateState(state);
  const expected = state.shape.width * state.shape.height * state.shape.depth;
  const next = new Uint8Array(expected);
  for (let index = 0; index < expected; index += 1) {
    const coord = coordOf(index, state.shape);
    let active = 0;
    for (const neighbor of neighbors(coord, state.shape)) {
      active += state.cells[indexOf(neighbor, state.shape)] ?? 0;
    }
    const self = state.cells[index] ?? 0;
    next[index] = active === 3 || (self === 1 && active === 2) ? 1 : 0;
  }
  return Object.freeze({ shape: state.shape, tick: state.tick + 1, seed: state.seed, cells: next });
}

export function stateHash(state: SimulationState): string {
  validateState(state);
  const header = JSON.stringify({
    schema: 'golhex-state-hash-v1',
    shape: { width: state.shape.width, height: state.shape.height, depth: state.shape.depth },
    tick: state.tick,
    seed: state.seed,
    encoding: 'u8-binary-v1',
  });
  return createHash('sha256').update(header, 'utf8').update('\0').update(state.cells).digest('hex');
}
