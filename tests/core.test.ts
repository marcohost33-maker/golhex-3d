import assert from 'node:assert/strict';
import test from 'node:test';
import { axialToCartesian, cartesianToAxial, coordOf, indexOf, neighbors, type GridShape } from '../src/hex/grid.js';
import { createState, stateHash, step } from '../src/core/simulation.js';

const shape: GridShape = { width: 4, height: 3, depth: 2 };

// Golden hashes for shape {4,3,2}, seed 42. Any change to the state encoding
// (PRNG, cell byte layout, or stateHash header/format) flips these — that is the
// point: an encoding drift must turn CI red, not stay silently green.
// - INITIAL depends only on seed + createState + stateHash encoding (NOT on step),
//   so it stays valid across the future engine port (#5).
// - AFTER_20_PLACEHOLDER pins the full current pipeline INCLUDING the PLACEHOLDER
//   step() (Conway B3/S23). It is EXPECTED to change when the parity-gated engine
//   adapter (#5) replaces step(); update it deliberately in that PR.
const GOLDEN_HASH_INITIAL = 'db928db36469bbb16e2e5765bb195cb20ff305359ace69a01407fa5e8897faa0';
const GOLDEN_HASH_AFTER_20_PLACEHOLDER = 'de98c6e3516ebf4037262e667bcf3329f7fe22cab2902c1b2435d77ee888e1a9';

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
        // analytic inverse: fractional result equals the integer input to fp precision
        assert.ok(Math.abs(q2 - q) < 1e-9, `q drift at (${q},${r}) radius ${radius}: ${q2}`);
        assert.ok(Math.abs(r2 - r) < 1e-9, `r drift at (${q},${r}) radius ${radius}: ${r2}`);
        // and rounding recovers the exact integer cell (+ 0 normalises -0 -> 0)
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
