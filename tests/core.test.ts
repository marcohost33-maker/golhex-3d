import assert from 'node:assert/strict';
import test from 'node:test';
import { coordOf, indexOf, neighbors, type GridShape } from '../src/hex/grid.js';
import { createState, stateHash, step } from '../src/core/simulation.js';

const shape: GridShape = { width: 4, height: 3, depth: 2 };

test('index mapping round-trips every cell', () => {
  const size = shape.width * shape.height * shape.depth;
  for (let index = 0; index < size; index += 1) assert.equal(indexOf(coordOf(index, shape), shape), index);
});

test('interior prism has eight unique neighbors', () => {
  const result = neighbors({ q: 1, r: 1, z: 1 }, { width: 4, height: 4, depth: 3 });
  assert.equal(result.length, 8);
  assert.equal(new Set(result.map((value) => JSON.stringify(value))).size, 8);
});

test('invalid coordinates fail closed', () => {
  assert.throws(() => indexOf({ q: -1, r: 0, z: 0 }, shape), RangeError);
  assert.throws(() => coordOf(24, shape), RangeError);
});

test('same seed and commands produce identical hashes', () => {
  let left = createState(shape, 42);
  let right = createState(shape, 42);
  for (let tick = 0; tick < 20; tick += 1) {
    assert.equal(stateHash(left), stateHash(right));
    left = step(left);
    right = step(right);
  }
});

test('state hash commits to metadata and cell bytes', () => {
  const state = createState(shape, 7);
  const changed = { ...state, tick: state.tick + 1 };
  assert.notEqual(stateHash(state), stateHash(changed));
});
