// ROADMAP-#9 / parity matrix row 6 (water part): HexGol's planar water rule and its
// layered 3D extension.
//   - Planar parity against the CANONICAL HexGol water contract golhex-planar-water-golden-v1
//     (HexGol PR #227, production stepWater() at engine blob 631c07d), vendored byte for byte
//     under contracts/golhex-planar-water-golden-v1/ and pinned in
//     contracts/golhex-planar-water-golden-v1.pin.json. golhex-3d has no water contract of its
//     own. The CI job `producer` re-generates the fixtures with HexGol's generator at the pinned
//     commit and runs a random differential test against the production engine.
//   - Hand-computed dyadic cases that do not depend on the producer at all.
//   - 3D: slice parity (bit-identical), layer-mirror symmetry (bit-identical), exact mass
//     audit against a rounding budget, bounds.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { STEP_RULE } from '../src/core/simulation.js';
import {
  HEXGOL_WATER_PROFILES,
  MAX_LAYER_EXCHANGE,
  hexGolWaterProfile,
  stepHexGolWater,
  stepHexGolWaterVolume,
  waterMassAudit,
  type HexGolWaterDiagnostics,
  type HexGolWaterState,
  type HexGolWaterVolume,
} from '../src/engines/hexgol-water.js';
import { buildHexGolOddRNeighborTable, buildHexGolOddRTorusNeighborTable } from '../src/engines/hexgol-topology.js';
import { WATER_EVIDENCE_PATH, buildWaterEvidence } from '../src/engines/water-evidence.js';
import { evidenceDrift } from '../src/mesh/evidence.js';

/** Checkpoint of the canonical contract: binary32 bit patterns, hash over uint32le(tick) || float32le cells. */
interface Checkpoint { tick: number; wBits: number[]; massFloat64: number; stateSha256: string }
interface WaterContract {
  schema: string;
  profileId: string;
  profile: string;
  source: { repo: string; commit: string; enginePath: string; engineBlobSha: string; engineFunction: string; neighborFunction: string; generator: string };
  provenance: { seed: null; tickSequence: number[] };
  topology: { layout: string; rows: number; cols: number; boundary: 'edge' | 'torus'; neighborTable: number[] };
  initial: { cells: [number, number, number][] };
  counterexample: { changes: 'precision' | 'boundary'; description: string; firstDivergingTick: number; stateSha256AtFirstDivergingTick: string };
  checkpoints: Checkpoint[];
}
interface ContractPin {
  contract: string;
  canonical: boolean;
  source: { repo: string; pullRequest: number; commit: string; directory: string; generator: string; engineBlobSha: string };
  files: Record<string, { gitBlobSha1: string; sha256: string; bytes: number }>;
}

/** The canonical water contract (HexGol #227) and where golhex-3d keeps its vendored copy. */
const CONTRACT = 'golhex-planar-water-golden-v1';
const CONTRACT_DIR = `contracts/${CONTRACT}`;
const PIN_PATH = `contracts/${CONTRACT}.pin.json`;
/** Producer commit the copy is taken from (HexGol #227 merge commit; same blobs as the reviewed head 8729b549). */
const PRODUCER_COMMIT = '420c7e0ea8a29df7e5f7e8ec0c198d3676b7af0c';
const ENGINE_BLOB = '631c07d4713922ad0f433ba408e36609dc148517';
/** Commit that last changed the engine blob (verified against HexGol history 2026-11-19). */
const ENGINE_COMMIT = '15a1be0396ac72f754d8804220bb3f25d7b4a1c1';
const EDGE = 'rval:water|odd-r|edge|float32';
const TORUS = 'rval:water|odd-r|torus|float32';

/** Repository root from the compiled test location (dist/tests/), independent of the working directory. */
const fromRoot = (relative: string): string => fileURLToPath(new URL(`../../${relative}`, import.meta.url));

const sha256 = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex');

function hexOf(water: Float32Array): string {
  const out = Buffer.alloc(water.length * 4);
  for (let i = 0; i < water.length; i += 1) out.writeFloatLE(water[i]!, i * 4);
  return out.toString('hex');
}


/** Binary32 bit patterns of a field, as the canonical contract stores them. */
const bitsOf = (water: Float32Array): number[] => Array.from(new Uint32Array(Float32Array.from(water).buffer));

function fromBits(bits: readonly number[]): Float32Array {
  return new Float32Array(Uint32Array.from(bits).buffer);
}

/** stateSha256 of the canonical contract: SHA-256 over uint32le(tick) || float32le(w[0]) || ... */
function stateSha(tick: number, water: Float32Array): string {
  const out = Buffer.alloc(4 + water.length * 4);
  out.writeUInt32LE(tick, 0);
  for (let i = 0; i < water.length; i += 1) out.writeFloatLE(water[i]!, 4 + i * 4);
  return sha256(out);
}

const loadPin = (): ContractPin => JSON.parse(readFileSync(fromRoot(PIN_PATH), 'utf8')) as ContractPin;

function load(tag: string): { bytes: Buffer; contract: WaterContract } {
  const bytes = readFileSync(fromRoot(`${CONTRACT_DIR}/${tag}.json`));
  return { bytes, contract: JSON.parse(bytes.toString('utf8')) as WaterContract };
}

/** Initial field of the contract: explicit [row, col, value] triples, stored as binary32. */
function seedOf(contract: WaterContract): Float32Array {
  const { rows, cols } = contract.topology;
  const water = new Float32Array(rows * cols);
  for (const [r, c, v] of contract.initial.cells) water[r * cols + c] = v;
  return water;
}

const tableFor = (boundary: 'edge' | 'torus', rows: number, cols: number): Int32Array =>
  (boundary === 'torus' ? buildHexGolOddRTorusNeighborTable(rows, cols) : buildHexGolOddRNeighborTable(rows, cols));
const idFor = (boundary: 'edge' | 'torus'): string => (boundary === 'torus' ? TORUS : EDGE);

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Values that stress float32 rounding: exact ends, one ulp inside, the dry threshold, subnormals. */
const EXTREMES = Float32Array.from([0, 1, 1 - 2 ** -24, 2 ** -149, 2 ** -126, 1e-6, 1.0000001e-6, 0.5, 0.25, 1 / 3]);

function randomField(n: number, rand: () => number, extremeShare: number): Float32Array {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const u = rand();
    if (u < 0.2) out[i] = 0;
    else if (u < 0.3) out[i] = 1;
    else if (u < 0.3 + extremeShare) out[i] = EXTREMES[Math.floor(rand() * EXTREMES.length)]!;
    else out[i] = rand();
  }
  return out;
}

const state = (rows: number, cols: number, water: Float32Array, tick = 0): HexGolWaterState => ({ rows, cols, tick, water });

for (const profile of HEXGOL_WATER_PROFILES) {
  const tag = profile.tag;

  test(`${tag}: vendored canonical contract bytes equal the pin (HexGol #227) and carry its provenance`, () => {
    const { bytes, contract } = load(tag);
    const pin = loadPin();
    const entry = pin.files[`${tag}.json`];
    assert.ok(entry, `${tag}.json is pinned`);
    // Changed fixture bytes without a pin update fail here (and so does a pin edited alone).
    assert.equal(bytes.length, entry.bytes, `${tag}.json size`);
    assert.equal(sha256(bytes), entry.sha256, `${tag}.json sha256 vs ${PIN_PATH}`);
    assert.equal(createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex'), entry.gitBlobSha1);
    assert.equal(profile.evidence, `${CONTRACT_DIR}/${tag}.json`);
    assert.equal(contract.schema, CONTRACT);
    assert.equal(contract.profileId, tag);
    assert.equal(contract.profile, `${profile.id}|closed-system`);
    assert.equal(contract.source.repo, 'marcohost33-maker/HexGol');
    assert.equal(contract.source.engineBlobSha, ENGINE_BLOB);
    assert.equal(contract.source.commit, ENGINE_COMMIT);
    assert.equal(contract.source.engineFunction, 'stepWater');
    assert.equal(contract.source.generator, pin.source.generator);
    assert.equal(contract.provenance.seed, null);
    assert.equal(contract.topology.boundary, profile.boundary);
    assert.deepEqual(contract.checkpoints.map((c) => c.tick), Array.from({ length: 13 }, (_, i) => i));
    assert.deepEqual(contract.provenance.tickSequence, contract.checkpoints.map((c) => c.tick));
    const n = contract.topology.rows * contract.topology.cols;
    for (const cp of contract.checkpoints) {
      assert.equal(cp.wBits.length, n);
      assert.equal(stateSha(cp.tick, fromBits(cp.wBits)), cp.stateSha256, `checkpoint hash at tick ${cp.tick}`);
    }
    assert.deepEqual(contract.checkpoints[0]!.wBits, bitsOf(seedOf(contract)), 'tick 0 is the explicit seed');
    // The trajectory must not be a fixed point: 13 distinct field states.
    assert.equal(new Set(contract.checkpoints.map((c) => c.wBits.join(','))).size, 13);
  });

  test(`${tag}: independently rebuilt topology equals the producer table`, () => {
    const { contract } = load(tag);
    const { rows, cols, boundary, neighborTable } = contract.topology;
    assert.deepEqual(Array.from(tableFor(boundary, rows, cols)), neighborTable);
  });

  test(`${tag}: consumer reproduces every producer checkpoint bit for bit`, () => {
    const { contract } = load(tag);
    const { rows, cols, neighborTable } = contract.topology;
    let current = state(rows, cols, seedOf(contract));
    const seen: HexGolWaterDiagnostics[] = [];
    for (const cp of contract.checkpoints.slice(1)) {
      const out = stepHexGolWater(profile.id, current, neighborTable);
      assert.equal(out.state.tick, cp.tick);
      assert.deepEqual(bitsOf(out.state.water), cp.wBits, `state at tick ${cp.tick}`);
      assert.equal(stateSha(out.state.tick, out.state.water), cp.stateSha256, `state hash at tick ${cp.tick}`);
      seen.push(out.diagnostics);
      current = out.state;
    }
    // The vector exercises every branch the diagnostics name (else parity would be vacuous there).
    const total = (key: keyof HexGolWaterDiagnostics): number => seen.reduce((s, d) => s + d[key], 0);
    assert.ok(total('gravityTransfers') > 0, 'gravity moved water');
    // Measured 2026-11-21: the canonical torus vector never blocks a cell on a full lower
    // neighbour (edge: 2 times). That branch is evidenced against the producer by the edge
    // vector here and by tools/hexgol-water-differential.mjs (torus sizes) in CI; if a refreshed
    // torus vector starts to exercise it, this assertion fails and the gap note can go.
    assert.equal(total('capacityBlocked') > 0, profile.boundary === 'edge', 'a full lower neighbour blocked a cell');
    assert.ok(total('restingOnFloor') > 0, 'water rested on the floor');
    assert.ok(total('rowExchanges') > 0, 'rows levelled');
    assert.equal(total('layerExchanges'), 0);
  });

  test(`${tag}: producer counterexample diverges where the producer says (recomputed where a float32 consumer can)`, () => {
    const { contract } = load(tag);
    const { rows, cols } = contract.topology;
    const ce = contract.counterexample;
    const atDivergence = contract.checkpoints.find((c) => c.tick === ce.firstDivergingTick)!;
    assert.notEqual(ce.stateSha256AtFirstDivergingTick, atDivergence.stateSha256);
    if (ce.changes === 'precision') {
      // Float64Array buffers (no binary32 store): this consumer only accepts Float32Array and
      // refuses such a field, so the contrast cannot be recomputed here, only checked as distinct.
      assert.equal(profile.boundary, 'edge');
      assert.throws(() => stepHexGolWater(profile.id, state(rows, cols, Float64Array.from(seedOf(contract)) as unknown as Float32Array),
        contract.topology.neighborTable), /Float32Array/);
      return;
    }
    assert.equal(ce.changes, 'boundary');
    const other = profile.boundary === 'torus' ? 'edge' : 'torus';
    let own = state(rows, cols, seedOf(contract));
    let contrast = own;
    let first = -1;
    for (let tick = 1; tick <= 12 && first < 0; tick += 1) {
      own = stepHexGolWater(profile.id, own, contract.topology.neighborTable).state;
      contrast = stepHexGolWater(idFor(other), contrast, tableFor(other, rows, cols)).state;
      if (hexOf(own.water) !== hexOf(contrast.water)) first = tick;
    }
    assert.equal(first, ce.firstDivergingTick);
    assert.equal(stateSha(first, contrast.water), ce.stateSha256AtFirstDivergingTick);
  });

  test(`${tag}: a table of the other boundary is refused, not stepped`, () => {
    const { contract } = load(tag);
    const { rows, cols } = contract.topology;
    const other = profile.boundary === 'torus' ? 'edge' : 'torus';
    const s = state(rows, cols, seedOf(contract));
    assert.throws(() => stepHexGolWater(profile.id, s, tableFor(other, rows, cols)), /requires exact odd-r/);
  });
}

test('hand-computed dyadic cases (no producer involved)', () => {
  // 2x1 column: cell 0 above cell 1. Half of min(amount, room) falls per step.
  const column = buildHexGolOddRNeighborTable(2, 1);
  let s = state(2, 1, Float32Array.from([1, 0]));
  let out = stepHexGolWater(EDGE, s, column);
  assert.deepEqual(Array.from(out.state.water), [0.5, 0.5]);
  assert.deepEqual(out.diagnostics, { gravityTransfers: 1, capacityBlocked: 0, restingOnFloor: 0, rowExchanges: 0, layerExchanges: 0 });
  s = out.state;
  out = stepHexGolWater(EDGE, s, column);
  assert.deepEqual(Array.from(out.state.water), [0.25, 0.75]);
  assert.equal(out.state.tick, 2);

  // Full below: the upper cell is blocked by capacity, the lower one rests on the floor.
  out = stepHexGolWater(EDGE, state(2, 1, Float32Array.from([1, 1])), column);
  assert.deepEqual(Array.from(out.state.water), [1, 1]);
  assert.deepEqual(out.diagnostics, { gravityTransfers: 0, capacityBlocked: 1, restingOnFloor: 1, rowExchanges: 0, layerExchanges: 0 });

  // One row: no gravity; next = w - (w - right)/4 + (left - w)/4 from the snapshot.
  const row = buildHexGolOddRNeighborTable(1, 4);
  out = stepHexGolWater(EDGE, state(1, 4, Float32Array.from([1, 0, 0, 0.5])), row);
  assert.deepEqual(Array.from(out.state.water), [0.75, 0.25, 0.125, 0.375]);
  assert.equal(out.diagnostics.rowExchanges, 2);
  assert.equal(out.diagnostics.restingOnFloor, 2);

  // The dry threshold is strict: exactly 1e-6 (as float32, slightly below 1e-6) does not fall.
  const dry = Math.fround(1e-6);
  assert.ok(dry <= 1e-6);
  out = stepHexGolWater(EDGE, state(2, 1, Float32Array.from([dry, 0])), column);
  assert.deepEqual(Array.from(out.state.water), [dry, 0]);
  assert.equal(out.diagnostics.gravityTransfers, 0);
  // ... and the very next float32 (one ulp up, above 1e-6) does fall: half of it, exactly.
  const ulpUp = new Float32Array([dry]);
  new Uint32Array(ulpUp.buffer)[0]! += 1;
  const wet = ulpUp[0]!;
  assert.ok(wet > 1e-6 && wet < 1.0000002e-6);
  out = stepHexGolWater(EDGE, state(2, 1, Float32Array.from([wet, 0])), column);
  assert.deepEqual(Array.from(out.state.water), [wet / 2, wet / 2]);
  assert.equal(out.diagnostics.gravityTransfers, 1);

  // Two lower neighbours share in proportion to their room: rooms 1 and 0.5 -> 2/3 and 1/3 of the flow.
  // 2x2 odd-r: cell 1 (row 0, col 1) sits above cells 2 and 3.
  const quad = buildHexGolOddRNeighborTable(2, 2);
  assert.deepEqual([quad[1 * 6 + 4], quad[1 * 6 + 5]], [2, 3]);
  out = stepHexGolWater(EDGE, state(2, 2, Float32Array.from([0, 0.75, 0, 0.5])), quad);
  // flow = min(0.75, 1.5)/2 = 0.375 -> +0.25 to cell 2, +0.125 to cell 3; then rows level.
  // post-gravity: [0, 0.375, 0.25, 0.625]; row 0: diff(0,1) = -0.09375; row 1: diff(2,3) = -0.09375.
  assert.deepEqual(Array.from(out.state.water), [0.09375, 0.28125, 0.34375, 0.53125]);
});

test('planar step: input is not modified and the result is a fresh buffer', () => {
  const table = buildHexGolOddRNeighborTable(4, 5);
  const water = randomField(20, mulberry32(7), 0.2);
  const copy = water.slice();
  const out = stepHexGolWater(EDGE, state(4, 5, water), table);
  assert.deepEqual(water, copy);
  assert.notEqual(out.state.water, water);
});

test('planar step: fail-closed validation', () => {
  const table = buildHexGolOddRNeighborTable(2, 2);
  const ok = Float32Array.from([0, 0.5, 1, 0]);
  assert.throws(() => stepHexGolWater('rval:water|odd-r|edge|float64', state(2, 2, ok), table), /not in the evidenced HexGol water matrix/);
  assert.throws(() => stepHexGolWater(EDGE, state(2, 2, new Float64Array(4) as unknown as Float32Array), table), /Float32Array/);
  assert.throws(() => stepHexGolWater(EDGE, state(2, 2, new Float32Array(3)), table), /does not match the grid/);
  for (const bad of [NaN, Infinity, -1e-9, 1 + 2 ** -23, -0]) {
    const water = ok.slice();
    water[1] = bad;
    assert.throws(() => stepHexGolWater(EDGE, state(2, 2, water), table), /fill level in \[0, 1\]/, String(bad));
  }
  assert.throws(() => stepHexGolWater(EDGE, state(2, 2, ok, -1), table), /tick/);
  assert.throws(() => stepHexGolWater(EDGE, state(0, 2, ok), table), /rows/);
  assert.throws(() => stepHexGolWater(EDGE, state(2, 2, ok), Array.from(table).slice(1)), /six entries/);
  const tampered = Array.from(table);
  tampered[3] = 99;
  assert.throws(() => stepHexGolWater(EDGE, state(2, 2, ok), tampered), /invalid neighbor index/);
  // An odd-row "torus" is not a torus in HexGol (NR hexgol-torus-ungerade-zeilen).
  assert.throws(() => stepHexGolWater(TORUS, state(3, 3, new Float32Array(9)), buildHexGolOddRTorusNeighborTable(3, 3)), /even row count/);
  // Degenerate producer "tori" (self or duplicate neighbours) are refused too; the producer steps them.
  assert.throws(() => stepHexGolWater(TORUS, state(2, 3, new Float32Array(6)), buildHexGolOddRTorusNeighborTable(2, 3)), /even row count >= 4/);
  assert.throws(() => stepHexGolWater(TORUS, state(4, 2, new Float32Array(8)), buildHexGolOddRTorusNeighborTable(4, 2)), />= 3 columns/);
  for (const entry of [0.5, undefined, '1', NaN]) {
    const broken: unknown[] = Array.from(table);
    broken[1] = entry;
    assert.throws(() => stepHexGolWater(EDGE, state(2, 2, ok), broken as number[]), /invalid neighbor index/, String(entry));
  }
  assert.throws(() => stepHexGolWater(EDGE, state(2, 2, ok), null as unknown as number[]), /six entries/);
  assert.throws(() => stepHexGolWater(EDGE, state(2, 2, ok, Number.MAX_SAFE_INTEGER), table), /tick/);
  assert.throws(() => stepHexGolWater(EDGE, state(2, 2, ok, 0.5), table), /tick/);
  assert.throws(() => hexGolWaterProfile('nope'), RangeError);
});

test('caller objects are read once: a table or state that changes after validation cannot steer the step', () => {
  const honest = buildHexGolOddRNeighborTable(2, 2);
  const expected = stepHexGolWater(EDGE, state(2, 2, Float32Array.from([1, 0, 0, 0])), honest).state.water;
  assert.deepEqual(Array.from(expected), [0.375, 0.125, 0.375, 0.125]);
  // Reviewer's witness: a Proxy that answers honestly during validation and lies afterwards.
  let reads = 0;
  const lying = new Proxy(Array.from(honest), {
    get(target, key, receiver) {
      if (typeof key === 'string' && /^\d+$/.test(key)) {
        reads += 1;
        if (reads > 24 && Number(key) === 4) return 3;
      }
      return Reflect.get(target, key, receiver) as unknown;
    },
  });
  assert.deepEqual(Array.from(stepHexGolWater(EDGE, state(2, 2, Float32Array.from([1, 0, 0, 0])), lying).state.water), Array.from(expected));
  assert.equal(reads, 24, 'the table is read exactly once per entry');
  // A state whose getters hand out something else on a second read.
  let waterReads = 0;
  const shifty = {
    rows: 2, cols: 2, tick: 0,
    get water(): Float32Array { waterReads += 1; return waterReads === 1 ? Float32Array.from([1, 0, 0, 0]) : Float32Array.from([0, 0, 0, 1]); },
  };
  assert.deepEqual(Array.from(stepHexGolWater(EDGE, shifty, honest).state.water), Array.from(expected));
  assert.equal(waterReads, 1);
  // The state is copied BEFORE the table is looked at: a table whose reads rewrite the caller's
  // buffer (the single-threaded stand-in for another thread writing shared memory) changes nothing.
  const victim = Float32Array.from([1, 0, 0, 0]);
  const meddling = new Proxy(Array.from(honest), {
    get(target, key, receiver) {
      if (key === '0') victim.set([0, 0, 0, 1]);
      return Reflect.get(target, key, receiver) as unknown;
    },
  });
  assert.deepEqual(Array.from(stepHexGolWater(EDGE, state(2, 2, victim), meddling).state.water), Array.from(expected));
  assert.deepEqual(Array.from(victim), [0, 0, 0, 1], 'the proxy did rewrite the caller buffer');
  // Shared memory is copied before it is validated.
  const shared = new Float32Array(new SharedArrayBuffer(16));
  shared.set([1, 0, 0, 0]);
  assert.deepEqual(Array.from(stepHexGolWater(EDGE, state(2, 2, shared), honest).state.water), Array.from(expected));
});

test('planar step: range [0, 1] and exact mass audit within the rounding budget (random + extremes)', () => {
  const rand = mulberry32(20261119);
  let steps = 0;
  let exact = 0;
  let worst = 0;
  for (const [boundary, rows, cols] of [['edge', 1, 1], ['edge', 3, 4], ['edge', 9, 7], ['torus', 4, 3], ['torus', 8, 9]] as const) {
    const table = tableFor(boundary, rows, cols);
    for (let run = 0; run < 40; run += 1) {
      let s = state(rows, cols, randomField(rows * cols, rand, run % 2 === 0 ? 0.3 : 0));
      for (let tick = 0; tick < 30; tick += 1) {
        const out = stepHexGolWater(idFor(boundary), s, table); // throws if the range is left
        const audit = waterMassAudit(idFor(boundary), s.water, out.state.water, rows, cols);
        assert.ok(audit.withinBudget, `${boundary} ${rows}x${cols} run ${run} tick ${tick}: drift ${audit.driftUnits} > ${audit.budgetUnits}`);
        steps += 1;
        if (audit.exactlyConserved) exact += 1;
        const drift = BigInt(audit.driftUnits);
        worst = Math.max(worst, Number(((drift < 0n ? -drift : drift) * 1_000_000n) / BigInt(audit.budgetUnits)) / 1_000_000);
        s = out.state;
      }
    }
  }
  assert.equal(steps, 6000);
  // Float32 storage is NOT exactly mass conserving (GH-R03-05); the budget is what is claimed.
  assert.ok(exact < steps, 'some steps round');
  assert.ok(worst > 0 && worst < 0.5, `worst drift/budget ratio ${worst}`);
});

test('mass audit: negative control (a created drop is outside the budget) and argument checks', () => {
  const table = buildHexGolOddRNeighborTable(3, 4);
  const before = randomField(12, mulberry32(3), 0);
  const after = stepHexGolWater(EDGE, state(3, 4, before), table).state.water.slice();
  assert.ok(waterMassAudit(EDGE, before, after, 3, 4).withinBudget);
  // Create 2^-10 of water in one cell (kept inside [0, 1]): far above any rounding budget.
  const created = after.slice();
  created[5] = created[5]! <= 0.5 ? created[5]! + 2 ** -10 : created[5]! - 2 ** -10;
  const tampered = waterMassAudit(EDGE, before, created, 3, 4);
  assert.equal(tampered.withinBudget, false);
  assert.equal(tampered.exactlyConserved, false);
  // The budget itself is pinned: 3x4 edge sheet = 12 cells, 9 row edges -> 3*12 + 2*9 = 54 stores,
  // each worth 2^-25 + 2^-50 (in units of 2^-1074). Two layers add one store per cell and double.
  const perStore = (1n << 1049n) + (1n << 1024n);
  assert.equal(BigInt(tampered.budgetUnits), 54n * perStore);
  const twoLayers = new Float32Array(24);
  assert.equal(BigInt(waterMassAudit(EDGE, twoLayers, twoLayers, 3, 4, 2).budgetUnits), 2n * 66n * perStore);
  assert.throws(() => waterMassAudit(EDGE, before, after.subarray(1), 3, 4), /does not match the grid/);
  assert.throws(() => waterMassAudit(EDGE, before, after, 3, 5), /does not match the grid/);
  // The budget presumes float32 fill levels on the profile's topology: anything else is refused.
  assert.throws(() => waterMassAudit(EDGE, Array.from(before) as unknown as Float32Array, after, 3, 4), /Float32Array/);
  const outside = before.slice();
  outside[0] = 5;
  assert.throws(() => waterMassAudit(EDGE, outside, after, 3, 4), /fill level/);
  assert.throws(() => waterMassAudit('nope', before, after, 3, 4), /not in the evidenced HexGol water matrix/);
  assert.throws(() => waterMassAudit(TORUS, before, after, 3, 4), /even row count/);
  // Reviewer's one-step witness on the 2x1 column: the drift is exactly a third of that grid's
  // budget of 6 stores (two stores round the same way). Small grids sit far closer to the bound
  // than the large corpus; the bound still holds.
  const witness = Float32Array.from([0.7223614454269409, 0.8788124918937683]);
  const step = stepHexGolWater(EDGE, state(2, 1, witness), buildHexGolOddRNeighborTable(2, 1)).state.water;
  const tight = waterMassAudit(EDGE, witness, step, 2, 1);
  assert.equal(BigInt(tight.budgetUnits), 6n * perStore);
  assert.ok(tight.withinBudget);
  assert.equal((BigInt(tight.driftUnits) < 0n ? -BigInt(tight.driftUnits) : BigInt(tight.driftUnits)) * 1000n / BigInt(tight.budgetUnits), 333n);
  // Adversarial witness (tools/water-budget-adversary.mjs, seed 2, 2026-12-17) on the 3x1 column: the
  // closest any searched field came to the bound, 0.4436 of 9 stores (about 4 stores rounding the same
  // way). Still inside; the hand-derived budget has a factor of about 2.25 left on its tightest grid.
  const adversarial = Float32Array.from([0.9705678224563599, 0.9999986290931702, 0.003087579971179366]);
  const adversarialStep = stepHexGolWater(EDGE, state(3, 1, adversarial), buildHexGolOddRNeighborTable(3, 1)).state.water;
  const closest = waterMassAudit(EDGE, adversarial, adversarialStep, 3, 1);
  assert.equal(BigInt(closest.budgetUnits), 9n * perStore);
  assert.ok(closest.withinBudget);
  assert.ok(BigInt(closest.driftUnits) < 0n);
  assert.equal(-BigInt(closest.driftUnits) * 1000n / BigInt(closest.budgetUnits), 443n);
});

// --- layered 3D extension --------------------------------------------------------------

const volume = (rows: number, cols: number, layers: number, water: Float32Array, tick = 0): HexGolWaterVolume =>
  ({ rows, cols, layers, tick, water });

function stack(sheets: readonly Float32Array[]): Float32Array {
  const n = sheets[0]!.length;
  const out = new Float32Array(n * sheets.length);
  sheets.forEach((sheet, layer) => out.set(sheet, layer * n));
  return out;
}

function reverseLayers(water: Float32Array, layers: number): Float32Array {
  const n = water.length / layers;
  const out = new Float32Array(water.length);
  for (let layer = 0; layer < layers; layer += 1) out.set(water.subarray(layer * n, (layer + 1) * n), (layers - 1 - layer) * n);
  return out;
}

test('3D slice parity: one layer is the planar rule, bit for bit (state and diagnostics)', () => {
  const rand = mulberry32(11);
  for (const [boundary, rows, cols] of [['edge', 5, 6], ['torus', 6, 5]] as const) {
    const table = tableFor(boundary, rows, cols);
    let planar = state(rows, cols, randomField(rows * cols, rand, 0.2));
    let vol = volume(rows, cols, 1, planar.water.slice());
    for (let tick = 0; tick < 25; tick += 1) {
      const p = stepHexGolWater(idFor(boundary), planar, table);
      const v = stepHexGolWaterVolume(idFor(boundary), vol, table, { layerExchange: MAX_LAYER_EXCHANGE });
      assert.equal(hexOf(v.volume.water), hexOf(p.state.water));
      assert.deepEqual(v.diagnostics, p.diagnostics);
      planar = p.state;
      vol = v.volume;
    }
  }
});

test('3D slice parity: a layer-uniform volume keeps every layer on the planar trajectory, bit for bit', () => {
  // This is the ROADMAP-#9 DoD "2D-Schnitt reproduziert die 2D-Engine": the Golden Vector
  // seeds are stacked, and every layer must hit every producer checkpoint.
  for (const profile of HEXGOL_WATER_PROFILES) {
    const { contract } = load(profile.tag);
    const { rows, cols, neighborTable } = contract.topology;
    for (const layers of [2, 5]) {
      for (const layerExchange of [0, 0.0625, MAX_LAYER_EXCHANGE]) {
        const seed = seedOf(contract);
        let vol = volume(rows, cols, layers, stack(Array.from({ length: layers }, () => seed)));
        for (const cp of contract.checkpoints.slice(1)) {
          const out = stepHexGolWaterVolume(profile.id, vol, neighborTable, { layerExchange });
          assert.equal(out.diagnostics.layerExchanges, 0);
          for (let layer = 0; layer < layers; layer += 1) {
            const slice = out.volume.water.subarray(layer * rows * cols, (layer + 1) * rows * cols);
            assert.deepEqual(bitsOf(slice), cp.wBits, `${profile.tag} layers=${layers} c=${layerExchange} layer ${layer} tick ${cp.tick}`);
          }
          vol = out.volume;
        }
      }
    }
  }
});

test('3D: layerExchange 0 decouples the layers (each one is an independent planar run)', () => {
  const rand = mulberry32(23);
  const rows = 6; const cols = 4; const n = rows * cols;
  const table = buildHexGolOddRTorusNeighborTable(rows, cols);
  const sheets = [randomField(n, rand, 0.2), randomField(n, rand, 0), randomField(n, rand, 0.4)];
  let vol = volume(rows, cols, 3, stack(sheets));
  let planar = sheets.map((w) => state(rows, cols, w));
  for (let tick = 0; tick < 20; tick += 1) {
    vol = stepHexGolWaterVolume(TORUS, vol, table, { layerExchange: 0 }).volume;
    planar = planar.map((s) => stepHexGolWater(TORUS, s, table).state);
    assert.equal(hexOf(vol.water), hexOf(stack(planar.map((s) => s.water))));
  }
});

test('3D: reversing the layer order commutes with the step, bit for bit', () => {
  const rand = mulberry32(31);
  for (const [boundary, rows, cols, layers] of [['edge', 4, 5, 2], ['edge', 5, 3, 7], ['torus', 4, 4, 4]] as const) {
    const table = tableFor(boundary, rows, cols);
    for (let run = 0; run < 10; run += 1) {
      let a = volume(rows, cols, layers, randomField(rows * cols * layers, rand, 0.3));
      let b = volume(rows, cols, layers, reverseLayers(a.water, layers));
      for (let tick = 0; tick < 15; tick += 1) {
        a = stepHexGolWaterVolume(idFor(boundary), a, table, { layerExchange: MAX_LAYER_EXCHANGE }).volume;
        b = stepHexGolWaterVolume(idFor(boundary), b, table, { layerExchange: MAX_LAYER_EXCHANGE }).volume;
        assert.equal(hexOf(reverseLayers(b.water, layers)), hexOf(a.water), `${boundary} ${rows}x${cols}x${layers} run ${run} tick ${tick}`);
      }
    }
  }
});

test('3D: hand-computed layer exchange (one row, no gravity, uniform sheets)', () => {
  const table = buildHexGolOddRNeighborTable(1, 2);
  // Three layers at levels 1, 0, 0.5 with c = 1/8:
  //   l0: 1 + (0 - 1)/8 = 0.875 ; l1: 0 + ((1 - 0) + (0.5 - 0))/8 = 0.1875 ; l2: 0.5 + (0 - 0.5)/8 = 0.4375
  const out = stepHexGolWaterVolume(EDGE, volume(1, 2, 3, Float32Array.from([1, 1, 0, 0, 0.5, 0.5])), table, { layerExchange: 0.125 });
  assert.deepEqual(Array.from(out.volume.water), [0.875, 0.875, 0.1875, 0.1875, 0.4375, 0.4375]);
  assert.equal(out.diagnostics.layerExchanges, 6);
  assert.equal(out.diagnostics.rowExchanges, 0);
  assert.equal(out.volume.tick, 1);
  // Repeated exchange levels the layers towards the common mean 0.5 (mass 3 over 6 cells).
  let vol = out.volume;
  for (let tick = 0; tick < 400; tick += 1) vol = stepHexGolWaterVolume(EDGE, vol, table, { layerExchange: 0.125 }).volume;
  for (const value of vol.water) assert.ok(Math.abs(value - 0.5) < 1e-6, String(value));
});

test('3D: layer fluxes come from the post-gravity snapshot, not from the row-levelled state', () => {
  const table = buildHexGolOddRNeighborTable(1, 2);
  // Layer 0 = [1, 0], layer 1 = [0, 0], c = 1/8. Snapshot = input (one row, no gravity).
  //   row phase:   l0 -> [0.75, 0.25], l1 -> [0, 0]
  //   layer phase: l0c0 += (0 - 1)/8 -> 0.625 ; l1c0 += (1 - 0)/8 -> 0.125 ; column 1 unchanged
  const out = stepHexGolWaterVolume(EDGE, volume(1, 2, 2, Float32Array.from([1, 0, 0, 0])), table, { layerExchange: 0.125 });
  assert.deepEqual(Array.from(out.volume.water), [0.625, 0.25, 0.125, 0]);
  assert.equal(out.diagnostics.layerExchanges, 2);
  assert.equal(out.diagnostics.rowExchanges, 1);
});

test('3D: range, exact mass audit within budget, and the coupling really acts', () => {
  const rand = mulberry32(20261120);
  let steps = 0;
  let coupled = 0;
  for (const [boundary, rows, cols, layers] of [['edge', 3, 4, 2], ['edge', 6, 5, 6], ['torus', 4, 5, 3]] as const) {
    const table = tableFor(boundary, rows, cols);
    for (const layerExchange of [0.03125, 0.1, MAX_LAYER_EXCHANGE]) {
      for (let run = 0; run < 12; run += 1) {
        let vol = volume(rows, cols, layers, randomField(rows * cols * layers, rand, run % 2 === 0 ? 0.35 : 0));
        const decoupled = stepHexGolWaterVolume(idFor(boundary), vol, table, { layerExchange: 0 }).volume;
        for (let tick = 0; tick < 25; tick += 1) {
          const out = stepHexGolWaterVolume(idFor(boundary), vol, table, { layerExchange }); // throws if the range is left
          const audit = waterMassAudit(idFor(boundary), vol.water, out.volume.water, rows, cols, layers);
          assert.ok(audit.withinBudget, `drift ${audit.driftUnits} > ${audit.budgetUnits}`);
          if (tick === 0 && hexOf(out.volume.water) !== hexOf(decoupled.water)) {
            coupled += 1;
            assert.ok(out.diagnostics.layerExchanges > 0);
          }
          steps += 1;
          vol = out.volume;
        }
      }
    }
  }
  assert.equal(steps, 2700);
  assert.equal(coupled, 108, 'every random volume differs from its decoupled step');
});

test('3D: fail-closed validation', () => {
  const table = buildHexGolOddRNeighborTable(2, 2);
  const ok = new Float32Array(8).fill(0.5);
  for (const bad of [-0.01, 0.126, 0.25, NaN, Infinity]) {
    assert.throws(() => stepHexGolWaterVolume(EDGE, volume(2, 2, 2, ok), table, { layerExchange: bad }), /layerExchange/, String(bad));
  }
  assert.throws(() => stepHexGolWaterVolume(EDGE, volume(2, 2, 2, ok), table, { layerExchange: '0.1' as unknown as number }), /layerExchange/);
  assert.throws(() => stepHexGolWaterVolume(EDGE, volume(2, 2, 0, ok), table, { layerExchange: 0 }), /layers/);
  assert.throws(() => stepHexGolWaterVolume(EDGE, volume(2, 2, 2, ok), table, undefined as unknown as { layerExchange: number }), /options must be an object/);
  // The input volume is not modified.
  const input = Float32Array.from([1, 0.5, 0, 0.25, 0, 1, 0.75, 0]);
  const keep = input.slice();
  const stepped = stepHexGolWaterVolume(EDGE, volume(2, 2, 2, input), table, { layerExchange: 0.125 });
  assert.deepEqual(input, keep);
  assert.notEqual(stepped.volume.water, input);
  assert.notDeepEqual(stepped.volume.water, input);
  assert.throws(() => stepHexGolWaterVolume(EDGE, volume(2, 2, 3, ok), table, { layerExchange: 0 }), /does not match the grid/);
  const nan = ok.slice();
  nan[7] = NaN;
  assert.throws(() => stepHexGolWaterVolume(EDGE, volume(2, 2, 2, nan), table, { layerExchange: 0 }), /fill level/);
  assert.throws(() => stepHexGolWaterVolume(EDGE, volume(2, 2, 2, ok), buildHexGolOddRNeighborTable(2, 3), { layerExchange: 0 }), /six entries/);
  assert.equal(MAX_LAYER_EXCHANGE, 0.125);
});

test('promotion gate: water rows are opt-in adapters and step() stays PLACEHOLDER', () => {
  assert.equal(HEXGOL_WATER_PROFILES.length, 2);
  for (const profile of HEXGOL_WATER_PROFILES) assert.equal(profile.support, 'opt-in-adapter');
  assert.equal(STEP_RULE, 'PLACEHOLDER-conway-b3s23');
});

test('committed water evidence is reproduced bit for bit and backs the documented numbers', () => {
  const committed = JSON.parse(readFileSync(fromRoot(WATER_EVIDENCE_PATH), 'utf8')) as ReturnType<typeof buildWaterEvidence>;
  const fresh = buildWaterEvidence();
  assert.deepEqual(evidenceDrift(committed, fresh, 0), []);
  assert.deepEqual(JSON.parse(JSON.stringify(fresh)), committed);
  // docs/WATER.md quotes these; a change here must change the document too.
  assert.deepEqual(committed.totals, { steps: 10800, exactlyConserved: 1987, outsideBudget: 0, worstDriftPpmOfBudget: 333333 });
  for (const c of committed.cases) {
    assert.equal(c.outsideBudget, 0);
    // No bit pattern above that of 1: no value > 1 and no sign bit (negative values and -0 sort above).
    assert.ok(parseInt(c.maxValueBits, 16) <= 0x3f800000 && parseInt(c.minValueBits, 16) <= parseInt(c.maxValueBits, 16));
    assert.ok(c.diagnostics.gravityTransfers > 0 && c.diagnostics.capacityBlocked > 0);
    assert.equal(c.diagnostics.layerExchanges > 0, c.layers > 1);
  }
});

test('one water contract: the pin names HexGol #227 as canonical and covers exactly the vendored files', () => {
  const pin = loadPin();
  assert.equal(pin.contract, CONTRACT);
  assert.equal(pin.canonical, true);
  assert.equal(pin.source.repo, 'marcohost33-maker/HexGol');
  assert.equal(pin.source.pullRequest, 227);
  assert.equal(pin.source.commit, PRODUCER_COMMIT);
  assert.equal(pin.source.directory, CONTRACT_DIR);
  assert.equal(pin.source.engineBlobSha, ENGINE_BLOB);
  // Every vendored file is pinned and every pinned file is vendored; the profiles use exactly these.
  const vendored = readdirSync(fromRoot(CONTRACT_DIR)).sort();
  assert.deepEqual(Object.keys(pin.files).sort(), vendored);
  assert.deepEqual(HEXGOL_WATER_PROFILES.map((p) => p.evidence).sort(), vendored.map((f) => `${CONTRACT_DIR}/${f}`));
  // The former golhex-3d-only contract of the same version name must not come back.
  assert.ok(!existsSync(fromRoot('contracts/golhex-water-golden-v1')), 'no second water contract "v1"');
});

test('exhaustive float32 lattices: range, -0 and mass budget at the two ends of [0, 1]', () => {
  // One row (no gravity), three layers: the centre cell with its two row neighbours and its
  // two layer neighbours takes every value of a small lattice. On the subnormal lattice
  // k * 2^-149 every operation is integer arithmetic with rounding, so this enumerates the
  // case the relative-error argument does not cover; the lattice 1 - k * 2^-24 does the same
  // for the upper end. The step throws on a value outside [0, 1] or on -0.
  const table = buildHexGolOddRNeighborTable(1, 3);
  const lattices = [
    Float32Array.from({ length: 8 }, (_, k) => k * 2 ** -149),
    Float32Array.from({ length: 8 }, (_, k) => 1 - k * 2 ** -24),
  ];
  let steps = 0;
  for (const lattice of lattices) {
    for (const layerExchange of [MAX_LAYER_EXCHANGE, 0.1]) {
      const water = new Float32Array(9);
      for (let n = 0; n < 8 ** 5; n += 1) {
        water[1] = lattice[n & 7]!;          // layer 0, centre column
        water[3] = lattice[(n >> 3) & 7]!;   // layer 1, left
        water[4] = lattice[(n >> 6) & 7]!;   // layer 1, centre
        water[5] = lattice[(n >> 9) & 7]!;   // layer 1, right
        water[7] = lattice[(n >> 12) & 7]!;  // layer 2, centre column
        const out = stepHexGolWaterVolume(EDGE, volume(1, 3, 3, water), table, { layerExchange });
        if (!waterMassAudit(EDGE, water, out.volume.water, 1, 3, 3).withinBudget) {
          assert.fail(`budget exceeded for ${Array.from(water).join(',')} c=${layerExchange}`);
        }
        steps += 1;
      }
    }
  }
  assert.equal(steps, 4 * 8 ** 5);
});
