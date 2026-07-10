import { createHash } from 'node:crypto';
import { coordOf, indexOf, neighbors, validateShape, type GridShape } from '../hex/grid.js';

export interface SimulationState {
  readonly shape: GridShape;
  readonly tick: number;
  readonly seed: number;
  readonly cells: Uint8Array;
}

function nextRandom(state: number): number {
  let x = state | 0;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  return x >>> 0;
}

export function createState(shape: GridShape, seed: number): SimulationState {
  validateShape(shape);
  if (!Number.isSafeInteger(seed)) throw new TypeError('seed must be a safe integer');
  const cells = new Uint8Array(shape.width * shape.height * shape.depth);
  let random = seed >>> 0;
  for (let index = 0; index < cells.length; index += 1) {
    random = nextRandom(random || 0x9e3779b9);
    cells[index] = random & 1;
  }
  return { shape: Object.freeze({ ...shape }), tick: 0, seed, cells };
}

export function step(state: SimulationState): SimulationState {
  validateShape(state.shape);
  const expected = state.shape.width * state.shape.height * state.shape.depth;
  if (state.cells.length !== expected) throw new RangeError('cell buffer length does not match shape');
  const next = new Uint8Array(expected);
  for (let index = 0; index < expected; index += 1) {
    const coord = coordOf(index, state.shape);
    let active = 0;
    for (const neighbor of neighbors(coord, state.shape)) active += state.cells[indexOf(neighbor, state.shape)] ?? 0;
    const self = state.cells[index] ?? 0;
    next[index] = active === 3 || (self === 1 && active === 2) ? 1 : 0;
  }
  return { shape: state.shape, tick: state.tick + 1, seed: state.seed, cells: next };
}

export function stateHash(state: SimulationState): string {
  const header = JSON.stringify({ shape: state.shape, tick: state.tick, seed: state.seed, encoding: 'u8-v1' });
  return createHash('sha256').update(header).update('\0').update(state.cells).digest('hex');
}
