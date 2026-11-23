// Issue #22 stages 1+2: the HexGol parity profile matrix beyond v1.
//   b2s35-oddr-edge   second production rule (H:B2/S35 "Bays") on the odd-r edge rectangle
//   b2s34-oddr-torus  canonical rule on the odd-r box-torus
// Each row is gated separately against its own vendored producer Golden Vector
// (contracts/golhex-planar-golden-v2/, produced by HexGol's production stepLife() at engine
// blob 631c07d via contracts/producer/generate-planar-golden-v2.mjs). Negative controls are
// paired with positive controls: the producer's counterexample is recomputed by the
// consumer and must land on the producer's own state hash.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  HEXGOL_PLANAR_PROFILE_V1,
  HEXGOL_PLANAR_PROFILES,
  assertWellFormedHexGolTorus,
  hexGolPlanarProfile,
  stepHexGolPlanar,
  type HexGolPlanarStateV1,
  type HexGolTotalisticRuleV1,
} from '../src/engines/hexgol-planar.js';
import { buildHexGolOddRNeighborTable, buildHexGolOddRTorusNeighborTable } from '../src/engines/hexgol-topology.js';

interface Checkpoint { tick: number; col: number[]; age: number[]; ghost: number[]; births: number; deaths: number }
interface ContractV2 {
  schema: string;
  profileId: string;
  profile: string;
  source: { repo: string; commit: string; engineBlobSha: string; generator: string };
  provenance: { reproducibilityLevel: string; seed: null; tickSequence: number[]; checkpointStateEncoding: string;
    checkpointStateSha256: { tick: number; sha256: string }[] };
  topology: { layout: string; rows: number; cols: number; boundary: string; neighborTable: number[] };
  rule: HexGolTotalisticRuleV1 & { label: string };
  counterexample: { changes: 'rule' | 'boundary'; rule: { label: string; birth: number[]; survival: number[] }; boundary: string;
    firstDivergingTick: number; stateSha256AtFirstDivergingTick: string };
  exercisedLiveNeighbourCounts: number[];
  checkpoints: Checkpoint[];
}

/** Reviewed vendored bytes (whole-artifact SHA-256), identical to the producer patch. */
const VENDORED = Object.freeze({
  'b2s35-oddr-edge': 'd35fad532432814224d96c0a608a1870803da341ded295f82231fa0e732e1a37',
  'b2s34-oddr-torus': '6e590f6543e136eb7509b60b2fe0ab82fb8df752f7bbd6bd2761042bb1b0f85a',
});
const ENGINE_BLOB = '631c07d4713922ad0f433ba408e36609dc148517';

function load(id: string): { bytes: Buffer; contract: ContractV2 } {
  const bytes = readFileSync(resolve(process.cwd(), `contracts/golhex-planar-golden-v2/${id}.json`));
  return { bytes, contract: JSON.parse(bytes.toString('utf8')) as ContractV2 };
}

function stateOf(contract: ContractV2, cp: Checkpoint): HexGolPlanarStateV1 {
  return { rows: contract.topology.rows, cols: contract.topology.cols, tick: cp.tick,
    col: Uint8Array.from(cp.col), age: Uint16Array.from(cp.age), ghost: Uint8Array.from(cp.ghost) };
}

function stateSha(tick: number, s: { col: ArrayLike<number>; age: ArrayLike<number>; ghost: ArrayLike<number> }): string {
  const canonical = JSON.stringify({ tick, col: Array.from(s.col), age: Array.from(s.age), ghost: Array.from(s.ghost) });
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

function profileFor(contract: ContractV2): string {
  const row = HEXGOL_PLANAR_PROFILES.find((p) => p.tag === contract.profileId);
  assert.ok(row, `no matrix row for ${contract.profileId}`);
  return row.id;
}

for (const id of Object.keys(VENDORED) as (keyof typeof VENDORED)[]) {
  const { bytes, contract } = load(id);

  test(`${id}: vendored bytes, producer identity and R3 provenance`, () => {
    assert.equal(createHash('sha256').update(bytes).digest('hex'), VENDORED[id]);
    assert.equal(contract.schema, 'golhex-planar-golden-v2');
    assert.equal(contract.profileId, id);
    assert.equal(contract.source.repo, 'marcohost33-maker/HexGol');
    assert.equal(contract.source.engineBlobSha, ENGINE_BLOB);
    assert.equal(contract.source.generator, 'scripts/generate-planar-golden-v2.mjs');
    assert.equal(contract.provenance.seed, null);
    assert.equal(contract.provenance.checkpointStateEncoding, 'canonical-json-v1:{tick,col,age,ghost}');
    assert.deepEqual(contract.provenance.tickSequence, contract.checkpoints.map((c) => c.tick));
    assert.equal(contract.profile, profileFor(contract));
    for (const cp of contract.checkpoints) {
      const recorded = contract.provenance.checkpointStateSha256.find((e) => e.tick === cp.tick);
      assert.equal(recorded?.sha256, stateSha(cp.tick, cp), `checkpoint ${cp.tick} hash`);
    }
  });

  test(`${id}: the consumer's independent topology equals the producer table byte for byte`, () => {
    const { rows, cols, boundary, neighborTable } = contract.topology;
    assert.equal(contract.topology.layout, 'pointy-top-odd-r');
    const rebuilt = boundary === 'torus' ? buildHexGolOddRTorusNeighborTable(rows, cols) : buildHexGolOddRNeighborTable(rows, cols);
    assert.deepEqual(Array.from(rebuilt), neighborTable);
    assert.equal(hexGolPlanarProfile(profileFor(contract)).boundary, boundary);
  });

  test(`${id}: the consumer reproduces every checkpoint (col/age/ghost + births/deaths)`, () => {
    const profile = profileFor(contract);
    for (let t = 0; t + 1 < contract.checkpoints.length; t += 1) {
      const from = contract.checkpoints[t]!;
      const to = contract.checkpoints[t + 1]!;
      const out = stepHexGolPlanar(profile, stateOf(contract, from), contract.topology.neighborTable, contract.rule);
      assert.equal(out.state.tick, to.tick);
      assert.deepEqual(Array.from(out.state.col), to.col, `col t=${to.tick}`);
      assert.deepEqual(Array.from(out.state.age), to.age, `age t=${to.tick}`);
      assert.deepEqual(Array.from(out.state.ghost), to.ghost, `ghost t=${to.tick}`);
      assert.equal(out.births, to.births, `births t=${to.tick}`);
      assert.equal(out.deaths, to.deaths, `deaths t=${to.tick}`);
    }
  });

  test(`${id}: positive control: the producer's counterexample, recomputed by the consumer, hits the producer's hash`, () => {
    // The contrast row (B2/S34 edge = v1) is itself in the matrix, so the consumer can run it.
    const ce = contract.counterexample;
    const contrastRule = { ...contract.rule, label: ce.rule.label, birth: ce.rule.birth, survival: ce.rule.survival };
    const contrastTable = ce.boundary === 'torus'
      ? Array.from(buildHexGolOddRTorusNeighborTable(contract.topology.rows, contract.topology.cols))
      : Array.from(buildHexGolOddRNeighborTable(contract.topology.rows, contract.topology.cols));
    assert.equal(ce.rule.label, 'H:B2/S34');
    assert.equal(ce.boundary, 'edge');
    let state = stateOf(contract, contract.checkpoints[0]!);
    let firstDiff = -1;
    let hashAtDiff = '';
    for (let t = 1; t < contract.checkpoints.length; t += 1) {
      state = stepHexGolPlanar(HEXGOL_PLANAR_PROFILE_V1, state, contrastTable, contrastRule).state;
      const h = stateSha(t, state);
      if (firstDiff < 0 && h !== contract.provenance.checkpointStateSha256[t]!.sha256) { firstDiff = t; hashAtDiff = h; }
    }
    assert.equal(firstDiff, ce.firstDivergingTick, 'diverges at the producer-recorded tick');
    assert.equal(hashAtDiff, ce.stateSha256AtFirstDivergingTick, 'and lands on the producer-recorded contrast state');
    if (ce.changes === 'rule') {
      assert.ok(contract.exercisedLiveNeighbourCounts.includes(4) && contract.exercisedLiveNeighbourCounts.includes(5));
    }
  });

  test(`${id}: negative controls: wrong rule, wrong topology, modifiers and foreign profiles are refused`, () => {
    const profile = profileFor(contract);
    const s0 = stateOf(contract, contract.checkpoints[0]!);
    const table = contract.topology.neighborTable;
    assert.doesNotThrow(() => stepHexGolPlanar(profile, s0, table, contract.rule)); // positive control
    const otherSurvival = contract.rule.survival.join() === '3,4' ? [3, 5] : [3, 4];
    assert.throws(() => stepHexGolPlanar(profile, s0, table, { ...contract.rule, survival: otherSurvival }), /supports exactly/);
    const otherTable = contract.topology.boundary === 'torus'
      ? Array.from(buildHexGolOddRNeighborTable(contract.topology.rows, contract.topology.cols))
      : Array.from(buildHexGolOddRTorusNeighborTable(contract.topology.rows, contract.topology.cols));
    assert.throws(() => stepHexGolPlanar(profile, s0, otherTable, contract.rule), new RegExp(`exact odd-r ${contract.topology.boundary} topology`));
    assert.throws(() => stepHexGolPlanar(profile, s0, table, { ...contract.rule, a4: true }), /requires a4=/);
    assert.throws(() => stepHexGolPlanar(profile, s0, table, { ...contract.rule, label: 'H:B2/S34x' }), /requires label=/);
    assert.throws(() => stepHexGolPlanar('H:B3/S23|odd-r|edge|single-color|no-modifiers', s0, table, contract.rule), /not in the evidenced/);
  });
}

test('the matrix holds exactly the evidenced rows, each with an existing Golden Vector', () => {
  // v1/v2 rows keep their tags; v3 (tests/hexgol-planar-v3-parity.test.ts) adds the other
  // 29 rule x boundary rows of HexGol's 16 totalistic rules.
  const tags = HEXGOL_PLANAR_PROFILES.map((p) => p.tag);
  assert.equal(tags.length, 32);
  for (const legacy of ['v1', 'b2s35-oddr-edge', 'b2s34-oddr-torus']) assert.ok(tags.includes(legacy), legacy);
  for (const row of HEXGOL_PLANAR_PROFILES) {
    assert.ok(readFileSync(resolve(process.cwd(), row.evidence)).length > 0, row.evidence);
    assert.ok(row.v3Evidence !== null && readFileSync(resolve(process.cwd(), row.v3Evidence)).length > 0, row.id);
  }
});

test('the consumer does not merely hard-code B2/S34: S35 and S34 give different successors on the S35 vector', () => {
  const { contract } = load('b2s35-oddr-edge');
  const s0 = stateOf(contract, contract.checkpoints[0]!);
  const s35 = stepHexGolPlanar(profileFor(contract), s0, contract.topology.neighborTable, contract.rule).state;
  const s34 = stepHexGolPlanar(HEXGOL_PLANAR_PROFILE_V1, s0, contract.topology.neighborTable,
    { ...contract.rule, label: 'H:B2/S34', survival: [3, 4] }).state;
  assert.notDeepEqual(Array.from(s35.col), Array.from(s34.col));
  assert.deepEqual(Array.from(s35.col), contract.checkpoints[1]!.col);
});

test('torus row is refused outside the well-formed domain even when the table equals the producer rebuild', () => {
  const { contract } = load('b2s34-oddr-torus');
  const profile = profileFor(contract);
  const empty = (rows: number, cols: number): HexGolPlanarStateV1 => ({ rows, cols, tick: 0,
    col: new Uint8Array(rows * cols), age: new Uint16Array(rows * cols), ghost: new Uint8Array(rows * cols) });
  // Positive control: an evidenced-shape torus (even rows >= 4, cols >= 3) other than 6x6 is accepted.
  assert.doesNotThrow(() => stepHexGolPlanar(profile, empty(8, 5), Array.from(buildHexGolOddRTorusNeighborTable(8, 5)), contract.rule));
  // Odd rows: the rebuilt table equals the producer's (parity), but it is not a torus (asymmetric).
  for (const [rows, cols] of [[5, 6], [7, 8], [3, 3]] as const) {
    assert.throws(() => stepHexGolPlanar(profile, empty(rows, cols), Array.from(buildHexGolOddRTorusNeighborTable(rows, cols)), contract.rule),
      /even row count >= 4/, `${rows}x${cols}`);
  }
  for (const [rows, cols] of [[2, 6], [6, 2], [4, 1]] as const) {
    assert.throws(() => stepHexGolPlanar(profile, empty(rows, cols), Array.from(buildHexGolOddRTorusNeighborTable(rows, cols)), contract.rule),
      /even row count >= 4|self or duplicate/, `${rows}x${cols}`);
  }
});

test('the structural torus check itself rejects asymmetric and degenerate tables (independent of the size rule)', () => {
  const asym = Array.from(buildHexGolOddRTorusNeighborTable(6, 6));
  const i = 7;
  const old = asym[i * 6]!;
  asym[i * 6] = (old + 2) % 36 === i ? (old + 3) % 36 : (old + 2) % 36; // break one edge
  assert.throws(() => assertWellFormedHexGolTorus(asym, 6, 6, 't'), /not symmetric|self or duplicate/);
  assert.doesNotThrow(() => assertWellFormedHexGolTorus(buildHexGolOddRTorusNeighborTable(6, 6), 6, 6, 't'));
  // The odd-row asymmetry, measured on the rebuilt (= producer) table, bypassing the size rule:
  const odd = buildHexGolOddRTorusNeighborTable(5, 6);
  let asymmetric = 0;
  for (let a = 0; a < 30; a += 1) for (let k = 0; k < 6; k += 1) {
    const b = odd[a * 6 + k]!;
    if (![0, 1, 2, 3, 4, 5].some((m) => odd[b * 6 + m] === a)) asymmetric += 1;
  }
  assert.equal(asymmetric, 12, 'odd-r torus with 5 rows: 12 one-way neighbour links (producer measurement 2026-11-10)');
});

test('Issue #22 promotion threshold: no matrix row is production yet, so step() must remain the PLACEHOLDER', async () => {
  const { STEP_RULE } = await import('../src/core/simulation.js');
  const production = HEXGOL_PLANAR_PROFILES.filter((p) => p.support === 'production');
  assert.equal(production.length, 0, 'promoting a row is a deliberate, reviewed change of this test');
  assert.match(STEP_RULE, /^PLACEHOLDER-/);
});

test('sparse or holey rule arrays are refused for every matrix row (Codex review of #40)', () => {
  const v1 = JSON.parse(readFileSync(resolve(process.cwd(), 'contracts/golhex-planar-golden-v1.json'), 'utf8')) as ContractV2;
  const rows: [string, ContractV2][] = [
    [HEXGOL_PLANAR_PROFILE_V1, v1],
    ...(Object.keys(VENDORED) as (keyof typeof VENDORED)[]).map((id) => {
      const { contract } = load(id);
      return [profileFor(contract), contract] as [string, ContractV2];
    }),
  ];
  for (const [profile, contract] of rows) {
    const s0 = stateOf(contract, contract.checkpoints[0]!);
    const table = contract.topology.neighborTable;
    assert.doesNotThrow(() => stepHexGolPlanar(profile, s0, table, contract.rule), `${profile}: positive control`);
    const holeyBirth = new Array<number>(contract.rule.birth.length); // holes only
    const holeySurvival = [...contract.rule.survival];
    delete holeySurvival[holeySurvival.length - 1]; // same length, last entry a hole
    const sparseSurvival: number[] = [contract.rule.survival[0]!];
    sparseSurvival.length = contract.rule.survival.length;
    for (const [label, rule] of [
      ['holey birth', { ...contract.rule, birth: holeyBirth }],
      ['holey survival', { ...contract.rule, survival: holeySurvival }],
      ['sparse survival', { ...contract.rule, survival: sparseSurvival }],
      ['string entries', { ...contract.rule, birth: contract.rule.birth.map(String) as unknown as number[] }],
    ] as const) {
      assert.throws(() => stepHexGolPlanar(profile, s0, table, rule), /supports exactly/, `${profile}: ${label}`);
    }
  }
});
