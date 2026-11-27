// The playable file's water engine (src/worker/water-engine.ts), driven exactly as the game
// drives it: through the message handler. Gates:
//   - parity through the protocol: both rows of the canonical HexGol water contract
//     golhex-planar-water-golden-v1 (HexGol #227, production stepWater @ 631c07d), EVERY
//     checkpoint bit for bit, one tick per message; the contract's mass diagnostic too;
//   - slice parity through the protocol: the seed stacked in several layers stays bit-identical
//     to the producer checkpoints in every layer (c = 0 and c = 1/8);
//   - negative controls: the wrong boundary row hits the contract's counterexample hash, a
//     non-uniform stack does NOT stay equal to the planar run;
//   - exact mass audit on every step, scenes, edits, fail-closed message handling, routing.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { HEXGOL_WATER_PROFILES, MAX_LAYER_EXCHANGE, stepHexGolWaterVolume, waterMassAudit } from '../src/engines/hexgol-water.js';
import { buildHexGolOddRNeighborTable, buildHexGolOddRTorusNeighborTable } from '../src/engines/hexgol-topology.js';
import { CA_PROTOCOL } from '../src/worker/ca-engine.js';
import { createGameHandler, type GameReply } from '../src/worker/game-handler.js';
import {
  WATER_MAX_LAYERS, WATER_MAX_ROWS, WATER_MAX_STEPS_PER_ADVANCE, WATER_MAX_WORK_PER_ADVANCE, WATER_PROFILES, WATER_PROTOCOL, WATER_SCENES,
  WaterEngine, addWaterAudit, createWaterHandler, waterScene, type WaterAuditSummary, type WaterFrame, type WaterReply,
} from '../src/worker/water-engine.js';

interface Checkpoint { tick: number; wBits: number[]; massFloat64: number; stateSha256: string }
interface Contract {
  profile: string;
  topology: { rows: number; cols: number; boundary: 'edge' | 'torus' };
  initial: { cells: [number, number, number][] };
  counterexample: { changes: 'precision' | 'boundary'; firstDivergingTick: number; stateSha256AtFirstDivergingTick: string };
  checkpoints: Checkpoint[];
}
const EDGE = 'rval:water|odd-r|edge|float32';
const TORUS = 'rval:water|odd-r|torus|float32';
const fromRoot = (relative: string): string => fileURLToPath(new URL(`../../${relative}`, import.meta.url));
const contractOf = (profileId: string): Contract =>
  JSON.parse(readFileSync(fromRoot(HEXGOL_WATER_PROFILES.find((p) => p.id === profileId)!.evidence), 'utf8')) as Contract;

const bitsOf = (water: Float32Array): number[] => Array.from(new Uint32Array(water.buffer, water.byteOffset, water.length));
/** The contract's state hash: uint32le(tick) || float32le cells. */
function stateSha256(tick: number, water: Float32Array): string {
  const head = Buffer.alloc(4);
  head.writeUInt32LE(tick);
  return createHash('sha256').update(head).update(Buffer.from(water.buffer, water.byteOffset, water.byteLength)).digest('hex');
}
function seedOf(contract: Contract, layers = 1): Float32Array {
  const { rows, cols } = contract.topology;
  const water = new Float32Array(rows * cols * layers);
  for (let l = 0; l < layers; l += 1) for (const [r, c, v] of contract.initial.cells) water[l * rows * cols + r * cols + c] = v;
  return water;
}

function syncHandler(): { send(message: Record<string, unknown>): WaterReply; frame(message: Record<string, unknown>): WaterFrame; error(message: Record<string, unknown>): string } {
  let last: WaterReply | null = null;
  let transferred: ArrayBuffer[] = [];
  const handle = createWaterHandler((reply, transfer) => { last = reply; transferred = transfer; });
  const send = (message: Record<string, unknown>): WaterReply => {
    last = null;
    handle({ protocol: WATER_PROTOCOL, ...message });
    assert.ok(last, 'every request replies');
    const reply = last as WaterReply;
    if (reply.type === 'water-frame') assert.deepEqual(transferred, [reply.water.buffer], 'the frame buffer is transferred');
    else assert.deepEqual(transferred, []);
    return reply;
  };
  return {
    send,
    frame(message) {
      const reply = send(message);
      assert.equal(reply.type, 'water-frame', JSON.stringify(reply));
      return reply as WaterFrame;
    },
    error(message) {
      const reply = send(message);
      assert.equal(reply.type, 'error', 'expected an error reply');
      return (reply as { message: string }).message;
    },
  };
}

test('the game offers exactly the evidenced water rows, all opt-in', () => {
  assert.deepEqual(WATER_PROFILES.map((p) => p.id), [EDGE, TORUS]);
  for (const p of WATER_PROFILES) assert.equal(p.support, 'opt-in-adapter');
});

for (const profileId of [EDGE, TORUS]) {
  test(`water engine = HexGol producer at every checkpoint, through the protocol: ${profileId}`, () => {
    const contract = contractOf(profileId);
    const { rows, cols } = contract.topology;
    const h = syncHandler();
    let frame = h.frame({ type: 'init', profileId, rows, cols, layers: 1, layerExchange: 0, water: seedOf(contract) });
    assert.equal(contract.checkpoints.length, 13);
    for (const expected of contract.checkpoints) {
      if (expected.tick > 0) frame = h.frame({ type: 'advance', steps: 1 });
      assert.equal(frame.tick, expected.tick);
      assert.deepEqual(bitsOf(frame.water), expected.wBits, `tick ${expected.tick}`);
      assert.equal(stateSha256(frame.tick, frame.water), expected.stateSha256, `tick ${expected.tick}`);
      assert.equal(frame.massFloat64, expected.massFloat64, 'mass diagnostic as in the contract (index order, binary64)');
      assert.equal(frame.layersIdentical, true);
    }
    assert.equal(frame.audit.steps, 12);
    assert.equal(frame.audit.outsideBudget, 0);
  });

  for (const layerExchange of [0, MAX_LAYER_EXCHANGE]) {
    test(`a layer-uniform stack keeps every layer on the producer checkpoints (c = ${layerExchange}): ${profileId}`, () => {
      const contract = contractOf(profileId);
      const { rows, cols } = contract.topology;
      const layers = 4;
      const h = syncHandler();
      // One advance of several steps instead of single ticks: the batch path must agree too.
      let frame = h.frame({ type: 'init', profileId, rows, cols, layers, layerExchange, water: seedOf(contract, layers) });
      for (const tick of [5, 12]) {
        frame = h.frame({ type: 'advance', steps: tick - frame.tick });
        const expected = contract.checkpoints[tick]!;
        for (let l = 0; l < layers; l += 1) {
          assert.deepEqual(bitsOf(frame.water.slice(l * rows * cols, (l + 1) * rows * cols)), expected.wBits, `layer ${l}, tick ${tick}`);
        }
        assert.equal(frame.layersIdentical, true);
        assert.equal(frame.diagnostics.layerExchanges, 0, 'a layer-uniform volume has no layer flux');
      }
    });
  }
}

test('negative control: the torus seed under the edge row hits the contract counterexample, not the checkpoint', () => {
  const contract = contractOf(TORUS);
  const { rows, cols } = contract.topology;
  assert.equal(contract.counterexample.changes, 'boundary');
  const h = syncHandler();
  h.frame({ type: 'init', profileId: EDGE, rows, cols, layers: 1, layerExchange: 0, water: seedOf(contract) });
  const frame = h.frame({ type: 'advance', steps: contract.counterexample.firstDivergingTick });
  const tick = contract.counterexample.firstDivergingTick;
  assert.equal(stateSha256(tick, frame.water), contract.counterexample.stateSha256AtFirstDivergingTick);
  assert.notEqual(stateSha256(tick, frame.water), contract.checkpoints[tick]!.stateSha256);
});

test('negative control: a non-uniform stack with c > 0 leaves the planar run, and reports it', () => {
  const contract = contractOf(EDGE);
  const { rows, cols } = contract.topology;
  const sheet = rows * cols;
  const water = seedOf(contract, 3);
  water.fill(0, sheet, 2 * sheet); // middle layer empty
  const h = syncHandler();
  const start = h.frame({ type: 'init', profileId: EDGE, rows, cols, layers: 3, layerExchange: MAX_LAYER_EXCHANGE, water });
  assert.equal(start.layersIdentical, false);
  const frame = h.frame({ type: 'advance', steps: 1 });
  assert.ok(frame.diagnostics.layerExchanges > 0);
  assert.notDeepEqual(bitsOf(frame.water.slice(0, sheet)), contract.checkpoints[1]!.wBits);
  // With c = 0 the same stack keeps layer 0 on the producer checkpoint (decoupled sheets).
  h.frame({ type: 'init', profileId: EDGE, rows, cols, layers: 3, layerExchange: 0, water });
  const decoupled = h.frame({ type: 'advance', steps: 1 });
  assert.deepEqual(bitsOf(decoupled.water.slice(0, sheet)), contract.checkpoints[1]!.wBits);
  assert.deepEqual(bitsOf(decoupled.water.slice(sheet, 2 * sheet)), new Array<number>(sheet).fill(0));
});

test('the engine is the adapter, step by step, with the audit of exactly this grid (random scene, 3D, c = 1/8)', () => {
  const [rows, cols, layers] = [8, 6, 3];
  const h = syncHandler();
  let frame = h.frame({ type: 'init', profileId: EDGE, rows, cols, layers, layerExchange: 0.125, scene: { kind: 'random', seed: 7 } });
  let volume = { rows, cols, layers, tick: 0, water: waterScene({ kind: 'random', seed: 7 }, rows, cols, layers) };
  const table = buildHexGolOddRNeighborTable(rows, cols);
  // The expected audit is rebuilt here from waterMassAudit on the SAME grid (rows, cols, layers):
  // an engine that audits against another grid's budget reports another worst share.
  let expected: WaterAuditSummary = { steps: 0, outsideBudget: 0, exactlyConserved: 0, worstShare: 0 };
  const reference = (): void => {
    const out = stepHexGolWaterVolume(EDGE, volume, table, { layerExchange: 0.125 });
    expected = addWaterAudit(expected, waterMassAudit(EDGE, volume.water, out.volume.water, rows, cols, layers));
    volume = out.volume;
    assert.deepEqual(frame.diagnostics, out.diagnostics, `diagnostics of tick ${volume.tick}`);
  };
  for (let s = 0; s < 40; s += 1) {
    frame = h.frame({ type: 'advance', steps: 1 });
    reference();
    assert.deepEqual(bitsOf(frame.water), bitsOf(volume.water), `tick ${s + 1}`);
    assert.deepEqual(frame.audit, expected);
  }
  assert.ok(expected.worstShare > 0);
  // A batch of several steps: same state, the diagnostics of the LAST step, the audit of every step.
  frame = h.frame({ type: 'advance', steps: 5 });
  for (let s = 0; s < 4; s += 1) {
    const out = stepHexGolWaterVolume(EDGE, volume, table, { layerExchange: 0.125 });
    expected = addWaterAudit(expected, waterMassAudit(EDGE, volume.water, out.volume.water, rows, cols, layers));
    volume = out.volume;
  }
  reference();
  assert.deepEqual(bitsOf(frame.water), bitsOf(volume.water));
  assert.deepEqual(frame.audit, expected);
  assert.equal(frame.audit.steps, 45);
});

test('the audit summary counts what the exact audit reports (pure fold, synthetic audits)', () => {
  const zero: WaterAuditSummary = { steps: 0, outsideBudget: 0, exactlyConserved: 0, worstShare: 0 };
  const inBudget = addWaterAudit(zero, { driftUnits: '-250', budgetUnits: '1000', withinBudget: true, exactlyConserved: false });
  assert.deepEqual(inBudget, { steps: 1, outsideBudget: 0, exactlyConserved: 0, worstShare: 0.25 });
  const exact = addWaterAudit(inBudget, { driftUnits: '0', budgetUnits: '1000', withinBudget: true, exactlyConserved: true });
  assert.deepEqual(exact, { steps: 2, outsideBudget: 0, exactlyConserved: 1, worstShare: 0.25 });
  // A violation (never observed on real runs, docs/WATER.md) must be counted and may exceed a share of 1.
  const outside = addWaterAudit(exact, { driftUnits: '1500', budgetUnits: '1000', withinBudget: false, exactlyConserved: false });
  assert.deepEqual(outside, { steps: 3, outsideBudget: 1, exactlyConserved: 1, worstShare: 1.5 });
  assert.deepEqual(addWaterAudit(outside, { driftUnits: '1', budgetUnits: '3', withinBudget: true, exactlyConserved: false }).worstShare, 1.5, 'the worst share is kept');
  assert.equal(addWaterAudit(zero, { driftUnits: '1', budgetUnits: '3', withinBudget: true, exactlyConserved: false }).worstShare, 0.333333, 'rounded down to 1e-6');
});

test('every step is audited exactly: counters, budget, worst share', () => {
  const h = syncHandler();
  let frame = h.frame({ type: 'init', profileId: TORUS, rows: 16, cols: 16, layers: 4, layerExchange: 0.125, scene: { kind: 'random', seed: 20261127 } });
  assert.deepEqual(frame.audit, { steps: 0, outsideBudget: 0, exactlyConserved: 0, worstShare: 0 });
  const mass0 = frame.massFloat64;
  frame = h.frame({ type: 'advance', steps: 200 });
  assert.equal(frame.tick, 200);
  assert.equal(frame.audit.steps, 200);
  assert.equal(frame.audit.outsideBudget, 0);
  assert.ok(frame.audit.worstShare > 0 && frame.audit.worstShare < 1, `worst share ${frame.audit.worstShare}`);
  assert.ok(frame.audit.exactlyConserved < 200, 'float32 storage is not bit-exactly conserving (GH-R03-05)');
  assert.ok(Math.abs(frame.massFloat64 - mass0) < 1e-3, 'mass drifts only by rounding');
  // The counters continue across advances and edits, and restart with a scene.
  frame = h.frame({ type: 'advance', steps: 3 });
  assert.equal(frame.audit.steps, 203);
  frame = h.frame({ type: 'pour', cells: [0], value: 1 });
  assert.equal(frame.audit.steps, 203);
  frame = h.frame({ type: 'scene', scene: { kind: 'dam' } });
  assert.deepEqual(frame.audit, { steps: 0, outsideBudget: 0, exactlyConserved: 0, worstShare: 0 });
  assert.equal(frame.tick, 0);
});

test('a dry volume and a resting pool are exactly conserved and do not move', () => {
  const h = syncHandler();
  let frame = h.frame({ type: 'init', profileId: EDGE, rows: 4, cols: 4, layers: 2, layerExchange: 0.125 });
  frame = h.frame({ type: 'advance', steps: 5 });
  assert.equal(frame.massFloat64, 0);
  assert.equal(frame.audit.exactlyConserved, 5);
  // Bottom row full in both layers: nothing below, level row, equal layers.
  const cells = [12, 13, 14, 15, 28, 29, 30, 31];
  frame = h.frame({ type: 'pour', cells, value: 1 });
  const before = bitsOf(frame.water);
  frame = h.frame({ type: 'advance', steps: 10 });
  assert.deepEqual(bitsOf(frame.water), before);
  assert.equal(frame.diagnostics.restingOnFloor, 8);
  assert.equal(frame.diagnostics.gravityTransfers, 0);
});

test('hand-computed column through the protocol: [1, 0] -> [0.5, 0.5] -> [0.25, 0.75]', () => {
  const h = syncHandler();
  h.frame({ type: 'init', profileId: EDGE, rows: 2, cols: 1, layers: 1, layerExchange: 0, water: Float32Array.of(1, 0) });
  assert.deepEqual(Array.from(h.frame({ type: 'advance', steps: 1 }).water), [0.5, 0.5]);
  assert.deepEqual(Array.from(h.frame({ type: 'advance', steps: 1 }).water), [0.25, 0.75]);
});

test('scenes are deterministic, in range and as documented', () => {
  assert.deepEqual([...WATER_SCENES], ['empty', 'dam', 'drop', 'random']);
  const [rows, cols, layers] = [8, 9, 4];
  const sheet = rows * cols;
  assert.ok(waterScene({ kind: 'empty' }, rows, cols, layers).every((v) => v === 0));
  const dam = waterScene({ kind: 'dam' }, rows, cols, layers);
  for (let i = 0; i < dam.length; i += 1) assert.equal(dam[i], (i % cols) < 3 ? 1 : 0);
  const drop = waterScene({ kind: 'drop' }, rows, cols, layers);
  for (let i = 0; i < drop.length; i += 1) {
    const l = Math.floor(i / sheet);
    const r = Math.floor((i % sheet) / cols);
    const c = i % cols;
    assert.equal(drop[i], l === 2 && r < 2 && c >= 3 && c < 6 ? 1 : 0, `cell ${i}`);
  }
  const a = waterScene({ kind: 'random', seed: 5 }, rows, cols, layers);
  const b = waterScene({ kind: 'random', seed: 5 }, rows, cols, layers);
  const c = waterScene({ kind: 'random', seed: 6 }, rows, cols, layers);
  assert.deepEqual(bitsOf(a), bitsOf(b));
  assert.notDeepEqual(bitsOf(a), bitsOf(c));
  const levels = new Set(a);
  for (const v of levels) assert.ok(v === 0 || (v * 8 === Math.round(v * 8) && v > 0 && v <= 1), `level ${v}`);
  assert.ok(levels.size >= 6, 'several fill levels');
  const share = a.filter((v) => v > 0).length / a.length;
  assert.ok(share > 0.25 && share < 0.45, `filled share ${share}`);
  // Pinned so that "Zufall n" in the UI stays reproducible across versions.
  assert.equal(createHash('sha256').update(Buffer.from(a.buffer)).digest('hex'), SCENE_RANDOM_5_SHA256);
  assert.throws(() => waterScene({ kind: 'random' }, rows, cols, layers), /seed/);
  assert.throws(() => waterScene({ kind: 'random', seed: -1 }, rows, cols, layers), /seed/);
  assert.throws(() => waterScene({ kind: 'lake' as 'dam' }, rows, cols, layers), /scene\.kind/);
});
const SCENE_RANDOM_5_SHA256 = '65945b635d208689b41eb0ece5dcda17a23a8c0ef9f8c8f60becd267a7e7f301';

test('pour, profile and exchange change exactly what they name', () => {
  const h = syncHandler();
  let frame = h.frame({ type: 'init', profileId: EDGE, rows: 4, cols: 4, layers: 2, layerExchange: 0.0625 });
  frame = h.frame({ type: 'pour', cells: [1, 17], value: 0.3 });
  assert.equal(frame.water[1], Math.fround(0.3), 'stored as binary32');
  assert.equal(frame.water[17], Math.fround(0.3));
  assert.equal(frame.water.filter((v) => v !== 0).length, 2);
  assert.equal(frame.tick, 0);
  frame = h.frame({ type: 'profile', profileId: TORUS });
  assert.equal(frame.profileId, TORUS);
  assert.equal(frame.water[1], Math.fround(0.3), 'the volume is kept');
  // The next step runs on the TORUS topology (a stale edge table would be refused by the adapter).
  const torusStep = stepHexGolWaterVolume(TORUS, { rows: 4, cols: 4, layers: 2, tick: 0, water: frame.water }, buildHexGolOddRTorusNeighborTable(4, 4), { layerExchange: 0.0625 });
  const stepped = h.frame({ type: 'advance', steps: 1 });
  assert.deepEqual(bitsOf(stepped.water), bitsOf(torusStep.volume.water));
  frame = h.frame({ type: 'profile', profileId: EDGE });
  assert.equal(h.frame({ type: 'advance', steps: 1 }).tick, 2, 'and back on the edge topology');
  frame = h.frame({ type: 'exchange', layerExchange: 0 });
  assert.equal(frame.layerExchange, 0);
  frame = h.frame({ type: 'scene', scene: { kind: 'empty' } });
  assert.ok(frame.water.every((v) => v === 0));
  frame = h.frame({ type: 'pour', cells: [1, 17], value: 1 });
  frame = h.frame({ type: 'pour', cells: [1, 17], value: 0 });
  assert.ok(frame.water.every((v) => v === 0));
});

test('fail closed: every invalid request gets an error reply and leaves the state untouched', () => {
  const h = syncHandler();
  assert.match(h.error({ type: 'advance', steps: 1 }), /before a successful init/);
  const init = { type: 'init', profileId: EDGE, rows: 6, cols: 6, layers: 2, layerExchange: 0.125 };
  for (const [patch, pattern] of [
    [{ profileId: 'rval:water|odd-r|edge|float64' }, /not in the evidenced HexGol water matrix/],
    [{ rows: 0 }, /rows must be an integer/],
    [{ rows: WATER_MAX_ROWS + 1 }, /rows must be an integer/],
    [{ cols: 2.5 }, /cols must be an integer/],
    [{ layers: WATER_MAX_LAYERS + 1 }, /layers must be an integer/],
    [{ layerExchange: 0.25 }, /layerExchange must be in/],
    [{ layerExchange: Number.NaN }, /layerExchange must be in/],
    [{ profileId: TORUS, rows: 5 }, /even row count/],
    [{ profileId: TORUS, cols: 2 }, /even row count/],
    [{ water: new Float32Array(71) }, /Float32Array of length 72/],
    [{ water: new Float64Array(72) }, /Float32Array of length 72/],
    [{ water: new Float32Array(72).fill(Number.NaN) }, /fill level in \[0, 1\]/],
    [{ water: new Float32Array(72).fill(1.5) }, /fill level in \[0, 1\]/],
    [{ water: new Float32Array(72).fill(-0) }, /-0/],
    [{ water: new Float32Array(72), scene: { kind: 'dam' } }, /either water or scene/],
    [{ scene: 'dam' }, /init\.scene must be an object/],
    [{ scene: { kind: 'lake' } }, /scene\.kind/],
  ] as const) {
    assert.match(h.error({ ...init, ...patch }), pattern, JSON.stringify(patch));
    assert.match(h.error({ type: 'advance', steps: 1 }), /before a successful init/, 'a failed init leaves no engine');
  }
  let frame = h.frame({ ...init, scene: { kind: 'random', seed: 3 } });
  // A failed init after a successful one leaves NO engine behind (not the previous volume).
  assert.match(h.error({ ...init, rows: 0 }), /rows must be an integer/);
  assert.match(h.error({ type: 'advance', steps: 1 }), /before a successful init/);
  frame = h.frame({ ...init, scene: { kind: 'random', seed: 3 } });
  const before = bitsOf(frame.water);
  for (const [message, pattern] of [
    [{ type: 'advance', steps: 0 }, /steps must be an integer/],
    [{ type: 'advance', steps: WATER_MAX_STEPS_PER_ADVANCE + 1 }, /steps must be an integer/],
    [{ type: 'advance', steps: 1.5 }, /steps must be an integer/],
    [{ type: 'pour', cells: [72], value: 1 }, /out of range/],
    [{ type: 'pour', cells: [0], value: 1.01 }, /fill level/],
    [{ type: 'pour', cells: [0], value: -0 }, /fill level/],
    [{ type: 'pour', cells: 'all', value: 1 }, /array of volume cell indices/],
    [{ type: 'profile', profileId: 'nope' }, /not in the evidenced/],
    [{ type: 'exchange', layerExchange: -0.1 }, /layerExchange must be in/],
    [{ type: 'scene', scene: { kind: 'random' } }, /seed/],
    [{ type: 'scene' }, /scene must be an object/],
    [{ type: 'drain' }, /unknown message type/],
    [{ type: 'advance', steps: 1, id: -1 }, /id must be a safe integer/],
    [{ type: 'advance', steps: 1, protocol: 'golhex-water-protocol-v0' }, /expected protocol/],
  ] as const) {
    assert.match(h.error(message), pattern, JSON.stringify(message));
  }
  frame = h.frame({ type: 'pour', cells: [], value: 1 }); // a no-op that still replies with the state
  assert.deepEqual(bitsOf(frame.water), before);
  assert.equal(frame.tick, 0);
  // Work bound: one advance may not exceed the cell-step budget.
  const big = syncHandler();
  big.frame({ type: 'init', profileId: EDGE, rows: 64, cols: 64, layers: 16, layerExchange: 0 });
  assert.equal(64 * 64 * 16 * 65 > WATER_MAX_WORK_PER_ADVANCE, true);
  assert.match(big.error({ type: 'advance', steps: 65 }), /steps \* cells/);
  assert.equal(big.frame({ type: 'advance', steps: 64 }).tick, 64);
});

test('caller objects are read once: lying lengths, getters and proxies cannot pass the checks (second reading B4, B5)', () => {
  const h = syncHandler();
  const init = { type: 'init', profileId: EDGE, rows: 4, cols: 4, layers: 2, layerExchange: 0 };
  // A Float32Array subclass that reports the expected length while holding more (and invalid) values.
  class Liar extends Float32Array { override get length(): number { return 32; } }
  const liar = new Liar(64);
  liar[40] = Number.NaN;
  liar[41] = 7;
  assert.match(h.error({ ...init, water: liar }), /Float32Array of length 32/);
  class Short extends Float32Array { override get length(): number { return 32; } }
  assert.match(h.error({ ...init, water: new Short(8) }), /Float32Array of length 32/);
  // scene.kind answers 'dam' on the first read and garbage afterwards: the first answer is the scene.
  let reads = 0;
  const shifty = { get kind(): string { reads += 1; return reads === 1 ? 'dam' : 'nonsense'; } };
  const dam = h.frame({ ...init, scene: shifty });
  assert.equal(reads, 1, 'scene.kind is read exactly once');
  assert.equal(dam.massFloat64, 2 * 4 * 2, 'the dam scene (2 of 4 columns, 4 rows, 2 layers)');
  // cells: a Proxy that shows index 0 to the validation and index 31 afterwards.
  let gets = 0;
  const cells = new Proxy([0], { get(target, key, receiver) { if (key === '0') { gets += 1; return gets === 1 ? 0 : 31; } return Reflect.get(target, key, receiver) as unknown; } });
  h.frame({ type: 'scene', scene: { kind: 'empty' } });
  const poured = h.frame({ type: 'pour', cells, value: 1 });
  assert.equal(gets, 1, 'each entry is read exactly once');
  assert.equal(poured.water[0], 1);
  assert.equal(poured.water[31], 0);
  // A hole or a non-number entry is refused, the state stays.
  assert.match(h.error({ type: 'pour', cells: [1, , 2], value: 1 }), /out of range/); // eslint-disable-line no-sparse-arrays
  assert.match(h.error({ type: 'pour', cells: ['3'], value: 1 }), /out of range/);
  assert.equal(h.frame({ type: 'pour', cells: [], value: 1 }).massFloat64, 1);
  // -0 as a layer coefficient is the same arithmetic; the frame spells it +0.
  assert.ok(Object.is(h.frame({ ...init, layerExchange: -0 }).layerExchange, 0));
  assert.ok(Object.is(h.frame({ type: 'exchange', layerExchange: -0 }).layerExchange, 0));
});

test('advance is all-or-nothing and replies echo the correlation id', () => {
  let last: WaterReply | null = null;
  const handle = createWaterHandler((reply) => { last = reply; });
  handle({ protocol: WATER_PROTOCOL, type: 'init', id: 41, profileId: EDGE, rows: 4, cols: 4, layers: 1, layerExchange: 0, scene: { kind: 'dam' } });
  assert.equal((last as unknown as WaterReply).id, 41);
  handle({ protocol: WATER_PROTOCOL, type: 'advance', id: 42, steps: 0 });
  assert.equal((last as unknown as WaterReply).type, 'error');
  assert.equal((last as unknown as WaterReply).id, 42);
  // The engine object: a throwing advance leaves tick and state as they were.
  const engine = new WaterEngine(EDGE, 4, 4, 1, 0, { scene: { kind: 'dam' } });
  const before = bitsOf(engine.frame().water);
  assert.throws(() => engine.advance(WATER_MAX_STEPS_PER_ADVANCE + 1));
  assert.equal(engine.tick, 0);
  assert.deepEqual(bitsOf(engine.frame().water), before);
});

test('frames are copies: writing into a received frame cannot reach the engine', () => {
  const h = syncHandler();
  const first = h.frame({ type: 'init', profileId: EDGE, rows: 4, cols: 4, layers: 1, layerExchange: 0, scene: { kind: 'dam' } });
  const expected = bitsOf(first.water);
  first.water.fill(0.5);
  assert.deepEqual(bitsOf(h.frame({ type: 'pour', cells: [], value: 0 }).water), expected);
  // The caller's init buffer is copied as well.
  const mine = Float32Array.of(1, 0);
  h.frame({ type: 'init', profileId: EDGE, rows: 2, cols: 1, layers: 1, layerExchange: 0, water: mine });
  mine[0] = 0;
  assert.deepEqual(Array.from(h.frame({ type: 'advance', steps: 1 }).water), [0.5, 0.5]);
});

test('one worker, three protocols: water, CA and garbage are routed apart', () => {
  const replies: GameReply[] = [];
  const handle = createGameHandler((reply) => { replies.push(reply); });
  handle({ protocol: WATER_PROTOCOL, type: 'init', profileId: EDGE, rows: 4, cols: 4, layers: 2, layerExchange: 0.125, scene: { kind: 'drop' } });
  handle({ protocol: CA_PROTOCOL, type: 'init', profileId: 'H:B2/S34|odd-r|torus|single-color|no-modifiers', rows: 16, cols: 16 });
  handle({ protocol: WATER_PROTOCOL, type: 'advance', steps: 2 });
  handle({ protocol: CA_PROTOCOL, type: 'advance', steps: 1 });
  handle({ protocol: 'nonsense', type: 'advance', steps: 1 });
  handle(null);
  assert.deepEqual(replies.map((r) => `${r.type}:${r.protocol}`), [
    `water-frame:${WATER_PROTOCOL}`, `ca-frame:${CA_PROTOCOL}`, `water-frame:${WATER_PROTOCOL}`, `ca-frame:${CA_PROTOCOL}`,
    `error:${CA_PROTOCOL}`, `error:${CA_PROTOCOL}`,
  ]);
  const water = replies[2]!;
  assert.ok(water.type === 'water-frame' && water.tick === 2, 'the CA requests did not disturb the water engine');
});
