// HexGol parity matrix v3: all 16 totalistic HexGol rules x odd-r {edge, torus}.
// Vectors: contracts/golhex-planar-golden-v3/ (HexGol production stepLife @ blob 631c07d,
// generator contracts/producer/generate-planar-golden-v3.mjs, re-run in the CI job `producer`).
// Per row: full checkpoints, both counterexamples recomputed by the consumer (positive control
// for the negative control), the age-saturation segment, and the rule-defining neighbour counts.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  HEXGOL_PLANAR_PROFILES, HEXGOL_TOTALISTIC_RULES, stepHexGolPlanar,
  type HexGolPlanarStateV1, type HexGolTotalisticRuleV1,
} from '../src/engines/hexgol-planar.js';
import { buildHexGolOddRNeighborTable, buildHexGolOddRTorusNeighborTable } from '../src/engines/hexgol-topology.js';

interface Checkpoint { tick: number; col: number[]; age: number[]; ghost: number[]; births: number; deaths: number }
interface ContractV3 {
  schema: string; profileId: string; profile: string;
  source: { repo: string; commit: string; engineBlobSha: string; ruleIndex: number };
  provenance: { seed: null; checkpointStateEncoding: string; checkpointStateSha256: { tick: number; sha256: string }[] };
  topology: { layout: string; rows: number; cols: number; boundary: 'edge' | 'torus'; neighborTable: number[] };
  rule: HexGolTotalisticRuleV1 & { label: string };
  initial: { liveCoordinates: [number, number][] };
  exercisedLiveNeighbourCounts: { dead: number[]; live: number[] };
  requiredToDistinguish: { deadCounts: number[]; liveCounts: number[] };
  counterexamples: { changes: 'rule' | 'boundary'; ruleIndex: number; label: string; boundary: 'edge' | 'torus';
    firstDivergingTick: number; stateSha256AtFirstDivergingTick: string }[];
  checkpoints: Checkpoint[];
  ageSaturation: { startAge: number; saturatedSurvivors: number; checkpoints: Checkpoint[] };
  playScale: { rows: number; cols: number; liveCoordinates: [number, number][]; ticks: { tick: number; sha256: string; population: number; births: number; deaths: number }[] };
}

const DIR = 'contracts/golhex-planar-golden-v3';
const ENGINE_BLOB = '631c07d4713922ad0f433ba408e36609dc148517';
const index = JSON.parse(readFileSync(resolve(process.cwd(), `${DIR}/index.json`), 'utf8')) as {
  engineBlobSha: string; profiles: { profileId: string; profile: string; sha256: string }[];
};

const sha = (text: string | Buffer): string => createHash('sha256').update(text).digest('hex');
function stateSha(tick: number, s: { col: ArrayLike<number>; age: ArrayLike<number>; ghost: ArrayLike<number> }): string {
  return sha(JSON.stringify({ tick, col: Array.from(s.col), age: Array.from(s.age), ghost: Array.from(s.ghost) }));
}
const stateOf = (c: ContractV3, cp: Checkpoint): HexGolPlanarStateV1 => ({
  rows: c.topology.rows, cols: c.topology.cols, tick: cp.tick,
  col: Uint8Array.from(cp.col), age: Uint16Array.from(cp.age), ghost: Uint8Array.from(cp.ghost),
});
const tableFor = (boundary: 'edge' | 'torus', rows: number, cols: number): number[] =>
  Array.from(boundary === 'torus' ? buildHexGolOddRTorusNeighborTable(rows, cols) : buildHexGolOddRNeighborTable(rows, cols));
const profileOf = (birth: readonly number[], survival: readonly number[], boundary: string): string =>
  `H:B${birth.join('')}/S${survival.join('')}|odd-r|${boundary}|single-color|no-modifiers`;

test('v3 index: 32 profiles, every file pinned by SHA-256, nothing extra on disk', () => {
  assert.equal(index.engineBlobSha, ENGINE_BLOB);
  assert.equal(index.profiles.length, 32);
  const files = readdirSync(resolve(process.cwd(), DIR)).filter((f) => f !== 'index.json').sort();
  assert.deepEqual(files, index.profiles.map((p) => `${p.profileId}.json`).sort());
  for (const p of index.profiles) {
    assert.equal(sha(readFileSync(resolve(process.cwd(), `${DIR}/${p.profileId}.json`))), p.sha256, p.profileId);
  }
  // Each matrix row points at exactly one of these files.
  assert.deepEqual(HEXGOL_PLANAR_PROFILES.map((p) => p.v3Evidence).sort(), index.profiles.map((p) => `${DIR}/${p.profileId}.json`).sort());
});

for (const entry of index.profiles) {
  const contract = JSON.parse(readFileSync(resolve(process.cwd(), `${DIR}/${entry.profileId}.json`), 'utf8')) as ContractV3;
  const { rows, cols, boundary } = contract.topology;

  test(`${entry.profileId}: provenance, rule identity, topology`, () => {
    assert.equal(contract.schema, 'golhex-planar-golden-v3');
    assert.equal(contract.source.repo, 'marcohost33-maker/HexGol');
    assert.equal(contract.source.engineBlobSha, ENGINE_BLOB);
    assert.equal(contract.provenance.seed, null);
    const rule = HEXGOL_TOTALISTIC_RULES[contract.source.ruleIndex]!;
    assert.equal(contract.rule.label, rule.label);
    assert.deepEqual(contract.rule.birth, [...rule.birth]);
    assert.deepEqual(contract.rule.survival, [...rule.survival]);
    assert.equal(contract.profile, profileOf(rule.birth, rule.survival, boundary));
    assert.deepEqual(tableFor(boundary, rows, cols), contract.topology.neighborTable);
    for (const cp of contract.checkpoints) {
      assert.equal(contract.provenance.checkpointStateSha256[cp.tick]?.sha256, stateSha(cp.tick, cp));
    }
    // The seed exercises every neighbour count at which this rule and its rule contrast differ.
    for (const k of contract.requiredToDistinguish.deadCounts) assert.ok(contract.exercisedLiveNeighbourCounts.dead.includes(k), `dead ${k}`);
    for (const k of contract.requiredToDistinguish.liveCounts) assert.ok(contract.exercisedLiveNeighbourCounts.live.includes(k), `live ${k}`);
  });

  test(`${entry.profileId}: consumer reproduces every checkpoint (col/age/ghost + births/deaths)`, () => {
    for (let t = 0; t + 1 < contract.checkpoints.length; t += 1) {
      const to = contract.checkpoints[t + 1]!;
      const out = stepHexGolPlanar(contract.profile, stateOf(contract, contract.checkpoints[t]!), contract.topology.neighborTable, contract.rule);
      assert.equal(stateSha(to.tick, out.state), stateSha(to.tick, to), `t=${to.tick}`);
      assert.equal(out.births, to.births);
      assert.equal(out.deaths, to.deaths);
    }
  });

  test(`${entry.profileId}: both counterexamples, recomputed by the consumer, land on the producer hashes`, () => {
    for (const ce of contract.counterexamples) {
      const rule = HEXGOL_TOTALISTIC_RULES[ce.ruleIndex]!;
      const profile = profileOf(rule.birth, rule.survival, ce.boundary);
      const table = tableFor(ce.boundary, rows, cols);
      const ruleRecord = { ...contract.rule, label: rule.label, birth: [...rule.birth], survival: [...rule.survival] };
      let state = stateOf(contract, contract.checkpoints[0]!);
      let first = -1;
      let hash = '';
      for (let t = 1; t < contract.checkpoints.length; t += 1) {
        state = stepHexGolPlanar(profile, state, table, ruleRecord).state;
        const h = stateSha(t, state);
        if (first < 0 && h !== contract.provenance.checkpointStateSha256[t]!.sha256) { first = t; hash = h; }
      }
      assert.equal(first, ce.firstDivergingTick, `${ce.changes}: diverging tick`);
      assert.equal(hash, ce.stateSha256AtFirstDivergingTick, `${ce.changes}: contrast state`);
    }
  });

  test(`${entry.profileId}: age saturates at 65535 exactly like the producer`, () => {
    const cps = contract.ageSaturation.checkpoints;
    assert.ok(contract.ageSaturation.saturatedSurvivors > 0, 'segment must exercise a survivor at 65535');
    for (let t = 0; t + 1 < cps.length; t += 1) {
      const out = stepHexGolPlanar(contract.profile, stateOf(contract, cps[t]!), contract.topology.neighborTable, contract.rule);
      assert.deepEqual(Array.from(out.state.age), cps[t + 1]!.age, `age t=${t + 1}`);
      assert.deepEqual(Array.from(out.state.col), cps[t + 1]!.col, `col t=${t + 1}`);
    }
  });
}
