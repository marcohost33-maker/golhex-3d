// The playable file's engine (src/worker/ca-engine.ts), driven exactly as the game drives
// it: through the message handler. For every evidenced row, the 24x24 play-scale start of
// the v3 Golden Vector is loaded and advanced one tick per message; after EVERY tick the
// canonical state hash must equal the producer's (HexGol stepLife @ 631c07d), plus the
// population and births/deaths. Plus the layout/picking geometry and fail-closed handling.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { HEXGOL_PLANAR_PROFILES } from '../src/engines/hexgol-planar.js';
import { CA_PROTOCOL, CA_SIZES, CaEngine, createCaHandler, randomBoard, type CaReply } from '../src/worker/ca-engine.js';
import { createGameHandler, type GameReply } from '../src/worker/game-handler.js';
import { TICK_PROTOCOL } from '../src/worker/tick-engine.js';
import { boardLayout, canonicalStateJson, pickCell, writeCaInstances, SQRT3 } from '../src/view/ca-frame.js';
import { referenceTickInit } from '../src/object/reference-scene.js';

interface PlayScale { rows: number; cols: number; liveCoordinates: [number, number][]; ticks: { tick: number; sha256: string; population: number; births: number; deaths: number }[] }
const sha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

function playScaleOf(v3Evidence: string): PlayScale {
  return (JSON.parse(readFileSync(resolve(process.cwd(), v3Evidence), 'utf8')) as { playScale: PlayScale }).playScale;
}

function syncHandler(): { send(message: Record<string, unknown>): CaReply } {
  let last: CaReply | null = null;
  const handle = createCaHandler((reply) => { last = reply; });
  return {
    send(message) {
      last = null;
      handle({ protocol: CA_PROTOCOL, ...message });
      assert.ok(last, 'every request replies');
      return last;
    },
  };
}

for (const profile of HEXGOL_PLANAR_PROFILES) {
  test(`game engine = HexGol producer after every tick at play scale: ${profile.id}`, () => {
    const play = playScaleOf(profile.v3Evidence!);
    const live = new Uint8Array(play.rows * play.cols);
    for (const [r, c] of play.liveCoordinates) live[r * play.cols + c] = 1;
    const h = syncHandler();
    let reply = h.send({ type: 'init', profileId: profile.id, rows: play.rows, cols: play.cols, live });
    assert.equal(reply.type, 'ca-frame', JSON.stringify(reply));
    for (const expected of play.ticks) {
      if (expected.tick > 0) reply = h.send({ type: 'advance', steps: 1 });
      assert.equal(reply.type, 'ca-frame');
      if (reply.type !== 'ca-frame') return;
      assert.equal(reply.tick, expected.tick);
      assert.equal(sha(canonicalStateJson(reply.tick, reply.col, reply.age)), expected.sha256, `tick ${expected.tick}`);
      assert.equal(reply.population, expected.population);
      if (expected.tick > 0) {
        assert.equal(reply.births, expected.births);
        assert.equal(reply.deaths, expected.deaths);
      }
    }
  });
}

test('multi-step advance equals single steps (one message of 64 ticks lands on the producer hash)', () => {
  const profile = HEXGOL_PLANAR_PROFILES.find((p) => p.tag === 'b2s34-oddr-torus')!;
  const play = playScaleOf(profile.v3Evidence!);
  const live = new Uint8Array(play.rows * play.cols);
  for (const [r, c] of play.liveCoordinates) live[r * play.cols + c] = 1;
  const engine = new CaEngine(profile.id, play.rows, play.cols, live);
  engine.advance(64);
  const f = engine.frame();
  assert.equal(sha(canonicalStateJson(f.tick, f.col, f.age)), play.ticks[64]!.sha256);
});

test('edits: set gives age 1, clear gives age 0, tick unchanged; out-of-range edits fail closed without change', () => {
  const engine = new CaEngine(HEXGOL_PLANAR_PROFILES[0]!.id, 16, 16);
  engine.edit([0, 5, 17], 1);
  let f = engine.frame();
  assert.deepEqual([f.col[0], f.age[0], f.col[5], f.age[5], f.col[17], f.population, f.tick], [1, 1, 1, 1, 1, 3, 0]);
  engine.edit([5], 0);
  f = engine.frame();
  assert.deepEqual([f.col[5], f.age[5], f.population], [0, 0, 2]);
  assert.throws(() => engine.edit([256], 1), /out of range/);
  assert.throws(() => engine.edit([1.5], 1), /out of range/);
  assert.throws(() => engine.edit([1], 2 as 1), /0 or 1/);
  assert.equal(engine.frame().population, 2, 'failed edit changed nothing');
});

test('rule switch keeps the board; foreign profiles, sizes and malformed messages are refused', () => {
  const h = syncHandler();
  assert.equal(h.send({ type: 'advance', steps: 1 }).type, 'error'); // before init
  assert.equal(h.send({ type: 'init', profileId: HEXGOL_PLANAR_PROFILES[0]!.id, rows: 24, cols: 24 }).type, 'ca-frame');
  const before = h.send({ type: 'random', seed: 7, density: 0.3 });
  assert.equal(before.type, 'ca-frame');
  const switched = h.send({ type: 'rule', profileId: HEXGOL_PLANAR_PROFILES[5]!.id });
  assert.ok(switched.type === 'ca-frame' && before.type === 'ca-frame');
  assert.deepEqual(Array.from(switched.col), Array.from(before.col));
  assert.equal(switched.profileId, HEXGOL_PLANAR_PROFILES[5]!.id);
  for (const bad of [
    { type: 'rule', profileId: 'H:B3/S23|odd-r|edge|single-color|no-modifiers' },
    { type: 'init', profileId: HEXGOL_PLANAR_PROFILES[0]!.id, rows: 25, cols: 24 },
    { type: 'init', profileId: HEXGOL_PLANAR_PROFILES[0]!.id, rows: 16, cols: 16, live: new Uint8Array(256).fill(2) },
    { type: 'advance', steps: 0 },
    { type: 'random', seed: -1, density: 0.3 },
    { type: 'nope' },
  ]) {
    assert.equal(h.send(bad).type, 'error', JSON.stringify(bad));
  }
  const reply: GameReply[] = [];
  createCaHandler((r) => reply.push(r))({ protocol: 'other', type: 'clear' });
  assert.equal(reply[0]?.type, 'error');
  assert.deepEqual(CA_SIZES.map(([r]) => r % 2), [0, 0, 0], 'every offered size is a well-formed torus');
});

test('random boards are deterministic per seed and different across seeds', () => {
  assert.deepEqual(Array.from(randomBoard(576, 1, 0.3)), Array.from(randomBoard(576, 1, 0.3)));
  assert.notDeepEqual(Array.from(randomBoard(576, 1, 0.3)), Array.from(randomBoard(576, 2, 0.3)));
  const ones = randomBoard(576, 1, 0.3).reduce((s, v) => s + v, 0);
  assert.ok(ones > 120 && ones < 230, `density ~0.3, got ${ones}`);
});

test('game router: FVM messages reach the unchanged tick engine, everything else the CA engine', () => {
  const replies: GameReply[] = [];
  const handle = createGameHandler((r) => replies.push(r));
  const init = referenceTickInit();
  handle({ protocol: TICK_PROTOCOL, type: 'init', init: { ...init, heights: Float64Array.from(init.heights) }, id: 1 });
  handle({ protocol: CA_PROTOCOL, type: 'init', profileId: HEXGOL_PLANAR_PROFILES[0]!.id, rows: 16, cols: 16, id: 2 });
  handle(null);
  assert.deepEqual(replies.map((r) => r.type), ['frame', 'ca-frame', 'error']);
});

test('picking inverts the board layout: every cell centre and points near the centre map back to the cell', () => {
  for (const [rows, cols] of CA_SIZES) {
    const layout = boardLayout(rows, cols);
    for (let i = 0; i < rows * cols; i += 1) {
      const x = layout.centres[i * 2]!;
      const z = layout.centres[i * 2 + 1]!;
      assert.equal(pickCell(layout, x, z), i);
      for (let k = 0; k < 6; k += 1) {
        const a = (Math.PI / 3) * k;
        assert.equal(pickCell(layout, x + 0.8 * (SQRT3 / 2) * Math.cos(a), z + 0.8 * (SQRT3 / 2) * Math.sin(a)), i, `cell ${i} dir ${k}`);
      }
    }
    assert.equal(pickCell(layout, layout.halfWidth + 5, 0), -1);
    assert.equal(pickCell(layout, Number.NaN, 0), -1);
  }
});

test('odd-r neighbours in the layout are at distance sqrt(3) (the producer table drawn faithfully)', async () => {
  const { buildHexGolOddRNeighborTable } = await import('../src/engines/hexgol-topology.js');
  const rows = 6;
  const cols = 7;
  const layout = boardLayout(rows, cols);
  const table = buildHexGolOddRNeighborTable(rows, cols);
  for (let i = 0; i < rows * cols; i += 1) {
    for (let k = 0; k < 6; k += 1) {
      const j = table[i * 6 + k]!;
      if (j < 0) continue;
      const d = Math.hypot(layout.centres[i * 2]! - layout.centres[j * 2]!, layout.centres[i * 2 + 1]! - layout.centres[j * 2 + 1]!);
      assert.ok(Math.abs(d - SQRT3) < 1e-12, `${i}-${j}: ${d}`);
    }
  }
});

test('column heights: age mode grows with age, state mode is flat, empty cells collapse', () => {
  const layout = boardLayout(16, 16);
  const col = new Uint8Array(256);
  const age = new Uint16Array(256);
  col[0] = 1; age[0] = 1; col[1] = 1; age[1] = 20; col[2] = 1; age[2] = 65535;
  const m = new Float32Array(256 * 16);
  const c = new Float32Array(256 * 3);
  writeCaInstances(layout, col, age, 'age', 3, m, c);
  assert.ok(m[5]! < m[16 + 5]! && m[16 + 5]! < m[32 + 5]!, 'older is taller');
  assert.ok(m[32 + 5]! <= 3);
  assert.deepEqual([m[48], m[48 + 5], m[48 + 10]], [0, 0, 0], 'empty cell collapsed');
  writeCaInstances(layout, col, age, 'state', 3, m, c);
  assert.equal(m[5], m[16 + 5]);
  assert.throws(() => writeCaInstances(layout, col.slice(1), age, 'age', 3, m, c), /length/);
});
