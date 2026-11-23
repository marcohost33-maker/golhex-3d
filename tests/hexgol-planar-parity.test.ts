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
  readonly provenance: {
    readonly reproducibilityLevel: string;
    readonly canonicalReferenceBackend: {
      readonly runtime: string;
      readonly version: string;
      readonly npm: string;
      readonly language: string;
    };
    readonly precision: Record<string, string>;
    readonly seed: null;
    readonly tickSequence: readonly number[];
    readonly checkpointStateEncoding: string;
    readonly checkpointStateSha256: readonly { readonly tick: number; readonly sha256: string }[];
  };
  readonly rule: {
    readonly label: string;
    readonly birth: readonly number[];
    readonly survival: readonly number[];
  };
  readonly checkpoints: readonly Checkpoint[];
}

const fixturePath = resolve(process.cwd(), 'contracts/golhex-planar-golden-v1.json');
const rawBytes = readFileSync(fixturePath);
const raw = rawBytes.toString('utf8');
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
    // Hash the file bytes, not the decoded string: a BOM or invalid UTF-8 would
    // otherwise be normalised away before the pin is checked.
    createHash('sha256').update(rawBytes).digest('hex'),
    'c4c3b1d9ae0d25bddcbce8e41f666e1f4814a9be33fea0bee96f3a2954a7b5b1',
  );
});

test('vendored fixture carries and satisfies ADR-001-style R3 provenance', () => {
  assert.equal(contract.provenance.reproducibilityLevel, 'R3-within-nodejs-backend');
  assert.deepEqual(contract.provenance.canonicalReferenceBackend, {
    runtime: 'Node.js',
    version: '22.23.2',
    npm: '10.9.8',
    language: 'ECMAScript modules',
  });
  assert.deepEqual(contract.provenance.precision, {
    col: 'uint8',
    age: 'uint16',
    ghost: 'uint8',
    neighborCounts: 'integer',
  });
  assert.equal(contract.provenance.seed, null);
  assert.deepEqual(contract.provenance.tickSequence, [0, 1, 2, 3, 4, 5]);
  assert.equal(
    contract.provenance.checkpointStateEncoding,
    'canonical-json-v1:{tick,col,age,ghost}',
  );
  assert.equal(contract.provenance.checkpointStateSha256.length, contract.checkpoints.length);

  for (let index = 0; index < contract.checkpoints.length; index += 1) {
    const checkpoint = contract.checkpoints[index]!;
    const expected = contract.provenance.checkpointStateSha256[index]!;
    const canonicalState = JSON.stringify({
      tick: checkpoint.tick,
      col: checkpoint.col,
      age: checkpoint.age,
      ghost: checkpoint.ghost,
    });
    assert.equal(expected.tick, checkpoint.tick);
    assert.equal(
      createHash('sha256').update(canonicalState, 'utf8').digest('hex'),
      expected.sha256,
    );
  }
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

test('v1 rejects unvalidated rule, topology and tick variants', () => {
  const cp = contract.checkpoints[0]!;
  const base: HexGolPlanarStateV1 = {
    rows: contract.topology.rows,
    cols: contract.topology.cols,
    tick: cp.tick,
    col: Uint8Array.from(cp.col),
    age: Uint16Array.from(cp.age),
    ghost: Uint8Array.from(cp.ghost),
  };

  assert.throws(
    () => stepHexGolPlanarV1(
      base,
      contract.topology.neighborTable,
      { birth: [3], survival: [2, 3] },
    ),
    /exactly H:B2\/S34/,
  );

  const wrongTopology = [...contract.topology.neighborTable];
  const replacementIndex = wrongTopology.findIndex((value) => value >= 0);
  wrongTopology[replacementIndex] = (wrongTopology[replacementIndex]! + 1) % (base.rows * base.cols);
  assert.throws(
    () => stepHexGolPlanarV1(base, wrongTopology, contract.rule),
    /exact odd-r edge topology/,
  );

  assert.throws(
    () => stepHexGolPlanarV1(
      { ...base, tick: Number.MAX_SAFE_INTEGER },
      contract.topology.neighborTable,
      contract.rule,
    ),
    /below MAX_SAFE_INTEGER/,
  );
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

test('v1 fails closed on producer modifiers and states it has no evidence for', () => {
  const cp = contract.checkpoints[0]!;
  const base: HexGolPlanarStateV1 = {
    rows: contract.topology.rows,
    cols: contract.topology.cols,
    tick: cp.tick,
    col: Uint8Array.from(cp.col),
    age: Uint16Array.from(cp.age),
    ghost: Uint8Array.from(cp.ghost),
  };
  const table = contract.topology.neighborTable;
  // Positive control: the producer's own full rule record is accepted.
  assert.doesNotThrow(() => stepHexGolPlanarV1(base, table, contract.rule));

  // Each modifier used to be ignored silently (plain B2/S34 output); now refused.
  const modifiers: readonly [string, unknown][] = [
    ['a1', true], ['a2', true], ['a3', true], ['a4', true], ['a5', 'on'],
    ['sysT', true], ['spN', 1], ['adia', true], ['colorMode', 'pure'],
    ['family', 'int-hex'], ['label', 'H:B2/S35'],
  ];
  for (const [key, value] of modifiers) {
    assert.throws(
      () => stepHexGolPlanarV1(base, table, { ...contract.rule, [key]: value }),
      new RegExp(`requires ${key}=`),
      key,
    );
  }
  assert.throws(
    () => stepHexGolPlanarV1(base, table, { ...contract.rule, a6: true } as never),
    /does not know rule field 'a6'/,
  );

  const liveIndex = base.col.findIndex((value) => value !== 0);
  const deadIndex = base.col.findIndex((value) => value === 0);
  const deadWithAge = { ...base, age: base.age.slice() };
  deadWithAge.age[deadIndex] = 7;
  assert.throws(() => stepHexGolPlanarV1(deadWithAge, table, contract.rule), /age 0 exactly for empty/);
  const liveWithoutAge = { ...base, age: base.age.slice() };
  liveWithoutAge.age[liveIndex] = 0;
  assert.throws(() => stepHexGolPlanarV1(liveWithoutAge, table, contract.rule), /age 0 exactly for empty/);

  // A surviving cell at the Uint16 ceiling: since the v3 vector of this row
  // (contracts/golhex-planar-golden-v3/b2s34-oddr-edge.json, ageSaturation) shows it,
  // the producer saturates at 0xffff and so does the consumer.
  const first = stepHexGolPlanarV1(base, table, contract.rule).state;
  const survivor = first.col.findIndex((value, i) => value !== 0 && (base.col[i] ?? 0) !== 0);
  assert.ok(survivor >= 0, 'vector must contain a surviving cell for this control');
  const saturated = { ...base, age: base.age.slice() };
  saturated.age[survivor] = 0xffff;
  assert.equal(stepHexGolPlanarV1(saturated, table, contract.rule).state.age[survivor], 0xffff);
  saturated.age[survivor] = 0xfffe;
  assert.equal(stepHexGolPlanarV1(saturated, table, contract.rule).state.age[survivor], 0xffff);
});
