import assert from 'node:assert/strict';
import test from 'node:test';
import { axialToCartesian, cartesianToAxial, coordOf, indexOf, neighbors, type GridShape } from '../src/hex/grid.js';
import { createState, stateHash, step, validateState } from '../src/core/simulation.js';

const shape: GridShape = { width: 4, height: 3, depth: 2 };

// Golden hashes for shape {4,3,2}, seed 42. Any change to the state encoding
// (PRNG, cell byte layout, or stateHash header/format) flips these — that is the
// point: an encoding drift must turn CI red, not stay silently green.
// - INITIAL depends only on seed + createState + stateHash encoding (NOT on step),
//   so it stays valid across the future engine port (ROADMAP-#5).
// - AFTER_20_PLACEHOLDER pins the full current pipeline INCLUDING the PLACEHOLDER
//   step() (Conway B3/S23). It is EXPECTED to change when the parity-gated engine
//   adapter (ROADMAP-#5) replaces step(); update it deliberately in that PR.
const GOLDEN_HASH_INITIAL = '01de0543cb13d17c300a72020252a60be29dd6a3c4679e857d7159cc68705783';
const GOLDEN_HASH_AFTER_20_PLACEHOLDER = '5062687135e6893cb66d5bfbe0c8ad7febf46f1b6fb4657ca909c405b513417a';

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

test('seed contract accepts exactly the uint32 domain', () => {
  assert.doesNotThrow(() => createState({ width: 1, height: 1, depth: 1 }, 0));
  assert.doesNotThrow(() => createState({ width: 1, height: 1, depth: 1 }, 0xffff_ffff));
  for (const invalid of [-1, 0x1_0000_0000, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => createState({ width: 1, height: 1, depth: 1 }, invalid), RangeError);
  }
});

test('state hash is independent of shape key insertion order', () => {
  const reordered = { depth: 2, width: 4, height: 3 } as GridShape;
  assert.equal(stateHash(createState(shape, 42)), stateHash(createState(reordered, 42)));
});

test('state hash commits to metadata and cell bytes', () => {
  const state = createState(shape, 7);
  const changedTick = { ...state, tick: state.tick + 1 };
  assert.notEqual(stateHash(state), stateHash(changedTick));

  const changedCells = { ...state, cells: state.cells.slice() };
  changedCells.cells[0] = changedCells.cells[0] === 0 ? 1 : 0;
  assert.notEqual(stateHash(state), stateHash(changedCells));
});

test('invalid state representations fail closed', () => {
  const state = createState({ width: 1, height: 1, depth: 1 }, 1);
  state.cells[0] = 2;
  assert.throws(() => validateState(state), RangeError);
  assert.throws(() => step(state), RangeError);
  assert.throws(() => stateHash(state), RangeError);

  const invalidTick = { ...createState({ width: 1, height: 1, depth: 1 }, 1), tick: -1 };
  assert.throws(() => validateState(invalidTick), RangeError);
});

test('state hash matches pinned golden literal (encoding drift guard)', () => {
  const initial = createState(shape, 42);
  assert.equal(stateHash(initial), GOLDEN_HASH_INITIAL);

  let state = initial;
  for (let tick = 0; tick < 20; tick += 1) state = step(state);
  assert.equal(stateHash(state), GOLDEN_HASH_AFTER_20_PLACEHOLDER);
});

test('axial<->cartesian round-trips every cell for multiple radii', () => {
  for (const radius of [1, 0.5, 2, 3.75]) {
    for (let q = 0; q < shape.width; q += 1) {
      for (let r = 0; r < shape.height; r += 1) {
        const [x, y] = axialToCartesian(q, r, radius);
        const [q2, r2] = cartesianToAxial(x, y, radius);
        assert.ok(Math.abs(q2 - q) < 1e-9, `q drift at (${q},${r}) radius ${radius}: ${q2}`);
        assert.ok(Math.abs(r2 - r) < 1e-9, `r drift at (${q},${r}) radius ${radius}: ${r2}`);
        assert.equal(Math.round(q2) + 0, q);
        assert.equal(Math.round(r2) + 0, r);
      }
    }
  }
});

test('cartesianToAxial fails closed on invalid input', () => {
  assert.throws(() => cartesianToAxial(Number.NaN, 0), RangeError);
  assert.throws(() => cartesianToAxial(0, Number.POSITIVE_INFINITY), RangeError);
  assert.throws(() => cartesianToAxial(1, 1, 0), RangeError);
  assert.throws(() => cartesianToAxial(1, 1, -2), RangeError);
});
