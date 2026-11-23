// Playable file v0.1.1, Codex review on PR #45 (0fa0976): picking along the view ray and the
// board start. Both are DOM-free (src/view/ca-frame.ts pickRay, src/view/game-input.ts
// startCaBoard) and are what game/app.ts calls, so the ordering and geometry are tested here.
import assert from 'node:assert/strict';
import test from 'node:test';
import { CA_PROTOCOL, createCaHandler, randomBoard, type CaReply } from '../src/worker/ca-engine.js';
import { boardLayout, columnHeight, pickCell, pickRay, type Vec3 } from '../src/view/ca-frame.js';
import { START_DENSITY, startCaBoard, type CaSend } from '../src/view/game-input.js';

const COLUMN_MAX = 3; // game/app.ts
const ELEVATION = (35 * Math.PI) / 180;
const DIR: Vec3 = [0, -Math.sin(ELEVATION), -Math.cos(ELEVATION)]; // camera at +z, looking down onto the board

function rayTo(x: number, y: number, z: number): { o: Vec3; d: Vec3 } {
  return { o: [x - 40 * DIR[0], y - 40 * DIR[1], z - 40 * DIR[2]], d: DIR };
}

function board(rows: number, cols: number, alive: Record<number, number>): { col: Uint8Array; age: Uint16Array } {
  const col = new Uint8Array(rows * cols);
  const age = new Uint16Array(rows * cols);
  for (const [i, a] of Object.entries(alive)) { col[Number(i)] = 1; age[Number(i)] = a; }
  return { col, age };
}

test('a click on the top of a living column edits that column, not the cell behind it (Codex P2)', () => {
  const layout = boardLayout(24, 24);
  const x = layout.centres[600]!;
  const z = layout.centres[601]!;
  const frame = board(24, 24, { 300: 1 });
  const h = columnHeight(true, 1, 'state', COLUMN_MAX);
  assert.equal(h, 1.5);
  const { o, d } = rayTo(x, h - 1e-9, z); // top centre of cell 300
  // The bug scenario is real: the plane alone lands on another cell (Codex: 275).
  const t = -o[1] / d[1];
  const planeOnly = pickCell(layout, o[0] + t * d[0], o[2] + t * d[2]);
  assert.notEqual(planeOnly, 300);
  assert.equal(pickRay(layout, o, d, frame, 'state', COLUMN_MAX), 300);
  // Age mode: an old column is taller (3 at the display cap); its top is picked as well.
  const old = board(24, 24, { 300: 40 });
  const top = columnHeight(true, 40, 'age', COLUMN_MAX);
  const r = rayTo(x, top - 1e-9, z);
  assert.equal(pickRay(layout, r.o, r.d, old, 'age', COLUMN_MAX), 300);
  // The side of the column, half-way up, is the column too.
  const side = rayTo(x, h / 2, z + 0.8);
  assert.equal(pickRay(layout, side.o, side.d, frame, 'state', COLUMN_MAX), 300);
});

test('positive control: empty cells are still picked through the board plane (every cell, every size)', () => {
  for (const [rows, cols] of [[16, 16], [24, 24], [32, 32]] as const) {
    const layout = boardLayout(rows, cols);
    const empty = board(rows, cols, {});
    for (let i = 0; i < rows * cols; i += 1) {
      const { o, d } = rayTo(layout.centres[i * 2]!, 0, layout.centres[i * 2 + 1]!);
      assert.equal(pickRay(layout, o, d, empty, 'state', COLUMN_MAX), i, `cell ${i} of ${rows}x${cols}`);
      assert.equal(pickRay(layout, o, d, null, 'state', COLUMN_MAX), i);
    }
  }
  // An empty cell in front of a living column (nearer the camera) stays that empty cell.
  const layout = boardLayout(24, 24);
  const frame = board(24, 24, { 300: 1 });
  const front = 300 + 3 * 24;
  const { o, d } = rayTo(layout.centres[front * 2]!, 0, layout.centres[front * 2 + 1]!);
  assert.equal(pickRay(layout, o, d, frame, 'state', COLUMN_MAX), front);
  // Seen from below the board, the floor hides the columns: the plane cell wins.
  const below: Vec3 = [0, 1, 0];
  const cx = layout.centres[600]!;
  const cz = layout.centres[601]!;
  assert.equal(pickRay(layout, [cx, -5, cz], below, frame, 'state', COLUMN_MAX), 300);
  assert.equal(pickRay(layout, [layout.halfWidth + 50, 1, 0], [0, -1, 0], frame, 'state', COLUMN_MAX), -1, 'beside the board');
  assert.equal(pickRay(layout, [Number.NaN, 1, 0], [0, -1, 0], frame, 'state', COLUMN_MAX), -1);
});

// Worker stand-in: requests are handled in posting order, each reply one macrotask later, like
// postMessage to a worker. The user's actions are posted while the start is still in flight.
function asyncPort(): { send: CaSend; last(): CaReply | null } {
  let last: CaReply | null = null;
  const handle = createCaHandler((reply) => { last = reply; });
  const send: CaSend = (message) => new Promise((resolve) => {
    const posted = { protocol: CA_PROTOCOL, ...message };
    setImmediate(() => { handle(posted); resolve(last); });
  });
  return { send, last: () => last };
}

const START = { profileId: '', rows: 24, cols: 24, seed: 7 };

test('a clear pressed before the start reply arrives is not overwritten by the start (Codex P2)', async () => {
  const { HEXGOL_PLANAR_PROFILES } = await import('../src/engines/hexgol-planar.js');
  const start = { ...START, profileId: HEXGOL_PLANAR_PROFILES[0]!.id };
  const port = asyncPort();
  const started = startCaBoard(port.send, start);
  const cleared = port.send({ type: 'clear' }); // "Leeren" right after the size change
  await Promise.all([started, cleared]);
  await new Promise((resolve) => setImmediate(resolve));
  const frame = port.last();
  assert.equal(frame?.type, 'ca-frame');
  assert.equal(frame.type === 'ca-frame' ? frame.population : -1, 0, 'the board stays empty after the later clear');
  // Painting after the clear survives as well.
  const port2 = asyncPort();
  const started2 = startCaBoard(port2.send, start);
  const cleared2 = port2.send({ type: 'clear' });
  const painted = port2.send({ type: 'edit', cells: [5], value: 1 });
  await Promise.all([started2, cleared2, painted]);
  await new Promise((resolve) => setImmediate(resolve));
  const f2 = port2.last();
  assert.ok(f2?.type === 'ca-frame' && f2.population === 1 && f2.col[5] === 1);
});

test('positive control: a start without later actions still fills the new board at random', async () => {
  const { HEXGOL_PLANAR_PROFILES } = await import('../src/engines/hexgol-planar.js');
  const start = { ...START, profileId: HEXGOL_PLANAR_PROFILES[0]!.id };
  const port = asyncPort();
  await startCaBoard(port.send, start);
  const frame = port.last();
  const expected = randomBoard(24 * 24, 7, START_DENSITY);
  assert.ok(frame?.type === 'ca-frame');
  assert.ok(frame.population > 0);
  assert.deepEqual(Array.from(frame.col), Array.from(expected));
  assert.equal(frame.tick, 0);
  // seed null = empty board, one request either way.
  const empty = asyncPort();
  await startCaBoard(empty.send, { ...start, seed: null });
  const e = empty.last();
  assert.ok(e?.type === 'ca-frame' && e.population === 0 && e.rows === 24);
});

test('init.random is atomic and fail-closed in the worker', async () => {
  const { HEXGOL_PLANAR_PROFILES } = await import('../src/engines/hexgol-planar.js');
  const profileId = HEXGOL_PLANAR_PROFILES[0]!.id;
  const replies: CaReply[] = [];
  const handle = createCaHandler((r) => { replies.push(r); });
  handle({ protocol: CA_PROTOCOL, type: 'init', profileId, rows: 24, cols: 24, random: { seed: 7, density: 2 } });
  assert.equal(replies.at(-1)?.type, 'error', 'bad density refuses the whole init');
  handle({ protocol: CA_PROTOCOL, type: 'clear' });
  assert.equal(replies.at(-1)?.type, 'error', 'no half-initialised engine is left');
  handle({ protocol: CA_PROTOCOL, type: 'init', profileId, rows: 24, cols: 24, live: new Uint8Array(576), random: { seed: 7, density: 0.3 } });
  assert.equal(replies.at(-1)?.type, 'error', 'live and random together are refused');
  handle({ protocol: CA_PROTOCOL, type: 'init', profileId, rows: 24, cols: 24, random: 7 });
  assert.equal(replies.at(-1)?.type, 'error', 'random must be an object');
});
