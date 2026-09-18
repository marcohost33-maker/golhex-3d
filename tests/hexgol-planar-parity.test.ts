import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  HEXGOL_PLANAR_PROFILE_V1,
  stepHexGolPlanarV1,
  type HexGolPlanarStateV1,
} from '../src/engines/hexgol-planar.js';

interface Checkpoint {
  readonly tick: number;
  readonly col: readonly number[];
  readonly age: readonly number[];
  readonly ghost: readonly number[];
  readonly births: number;
  readonly deaths: number;
}

interface Contract {
  readonly schema: string;
  readonly source: {
    readonly repo: string;
    readonly commit: string;
    readonly engineBlobSha: string;
  };
  readonly topology: {
    readonly rows: number;
    readonly cols: number;
    readonly layout: string;
    readonly boundary: string;
    readonly neighborTable: readonly number[];
  };
  readonly rule: {
    readonly label: string;
    readonly birth: readonly number[];
    readonly survival: readonly number[];
  };
  readonly checkpoints: readonly Checkpoint[];
}

const fixturePath = resolve(process.cwd(), 'contracts/golhex-planar-golden-v1.json');
const raw = readFileSync(fixturePath, 'utf8');
const contract = JSON.parse(raw) as Contract;

test('vendored HexGol Golden Vector has the reviewed producer identity', () => {
  assert.equal(contract.schema, 'golhex-planar-golden-v1');
  assert.equal(contract.source.repo, 'marcohost33-maker/HexGol');
  assert.equal(contract.source.commit, '15a1be0396ac72f754d8804220bb3f25d7b4a1c1');
  assert.equal(contract.source.engineBlobSha, '631c07d4713922ad0f433ba408e36609dc148517');
  assert.equal(contract.rule.label, 'H:B2/S34');
  assert.deepEqual(contract.rule.birth, [2]);
  assert.deepEqual(contract.rule.survival, [3, 4]);
  assert.equal(HEXGOL_PLANAR_PROFILE_V1, 'H:B2/S34|odd-r|edge|single-color|no-modifiers');
  assert.equal(
    createHash('sha256').update(raw).digest('hex'),
    'd69f185dd3c86a165b4e2a73f6d817e47dc0ad669baaee7f3fa8a23280093b0e',
  );
});

test('adapter reproduces every HexGol checkpoint byte-for-byte', () => {
  assert.equal(contract.topology.layout, 'pointy-top-odd-r');
  assert.equal(contract.topology.boundary, 'edge');
  assert.equal(contract.checkpoints.length, 6);

  const initial = contract.checkpoints[0]!;
  let state: HexGolPlanarStateV1 = {
    rows: contract.topology.rows,
    cols: contract.topology.cols,
    tick: initial.tick,
    col: Uint8Array.from(initial.col),
    age: Uint16Array.from(initial.age),
    ghost: Uint8Array.from(initial.ghost),
  };

  for (let index = 1; index < contract.checkpoints.length; index += 1) {
    const expected = contract.checkpoints[index]!;
    const result = stepHexGolPlanarV1(state, contract.topology.neighborTable, contract.rule);
    state = result.state;

    assert.equal(state.tick, expected.tick);
    assert.deepEqual([...state.col], expected.col);
    assert.deepEqual([...state.age], expected.age);
    assert.deepEqual([...state.ghost], expected.ghost);
    assert.equal(result.births, expected.births);
    assert.equal(result.deaths, expected.deaths);
  }
});

test('v1 fails closed outside its declared colour/ghost profile', () => {
  const cp = contract.checkpoints[0]!;
  const base: HexGolPlanarStateV1 = {
    rows: contract.topology.rows,
    cols: contract.topology.cols,
    tick: cp.tick,
    col: Uint8Array.from(cp.col),
    age: Uint16Array.from(cp.age),
    ghost: Uint8Array.from(cp.ghost),
  };

  const coloured = { ...base, col: base.col.slice() };
  coloured.col[0] = 2;
  assert.throws(
    () => stepHexGolPlanarV1(coloured, contract.topology.neighborTable, contract.rule),
    /only color state 1/,
  );

  const ghosted = { ...base, ghost: base.ghost.slice() };
  ghosted.ghost[0] = 1;
  assert.throws(
    () => stepHexGolPlanarV1(ghosted, contract.topology.neighborTable, contract.rule),
    /ghost semantics off/,
  );
});
