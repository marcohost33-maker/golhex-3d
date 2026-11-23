// Playable file v0.1.0, Codex review on PR #45 (2dd1fa0): the tempo loop and the tap gate,
// DOM-free. Both used to live inline in game/app.ts.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createPointerGate, createTempoClock } from '../src/view/game-input.js';

/** Drives the clock like requestAnimationFrame with an always-ready engine. */
function stepsOver(tempo: number, frameTimes: number[]): number {
  const clock = createTempoClock();
  let steps = 0;
  for (const t of frameTimes) steps += clock.take(t, tempo);
  return steps;
}
const frames = (hz: number, seconds: number, jitter = 0): number[] =>
  Array.from({ length: Math.round(hz * seconds) }, (_, k) => 1000 + (k * 1000) / hz + (k % 2 === 0 ? jitter : -jitter));

test('ideal 60 Hz frames for 10 s deliver the advertised tempo (Codex P2: 204/397 before)', () => {
  assert.equal(stepsOver(30, frames(60, 10)), 300);
  assert.equal(stepsOver(60, frames(60, 10)), 600);
  assert.equal(stepsOver(5, frames(60, 10)), 50);
});

test('timestamp jitter and rounding do not lose ticks', () => {
  // +-0.4 ms alternating jitter, timestamps rounded to 0.1 ms. The anchor sits on the first
  // (late) frame and the last frame is early, so the window is 0.8 ms short of 600 periods:
  // one step may still be pending, none may be lost (the old loop lost ~200 of 600).
  const rounded = frames(60, 10, 0.4).map((t) => Math.round(t * 10) / 10);
  assert.ok(stepsOver(60, rounded) >= 599);
  assert.ok(stepsOver(30, rounded) >= 299);
});

test('tempo above the frame rate batches steps, as before', () => {
  // 600 frames span 9.983 s: due = floor(k * tempo / 60) + 1 at the last frame k = 599.
  // The fixed anchor starts with ONE step, so the count is tempo * 9.983 + 1, not tempo * 10.
  assert.equal(stepsOver(120, frames(60, 10)), 1199);
  assert.equal(stepsOver(240, frames(60, 10)), 2397);
});

test('first take after reset is immediate; a stall is caught up only boundedly', () => {
  const clock = createTempoClock();
  assert.equal(clock.take(5000, 30), 1);
  // 2 s without frames (busy engine, background tab): at most 2 frames' worth, not 60 steps
  const caught = clock.take(7000, 30);
  assert.ok(caught >= 1 && caught <= 2, `caught ${caught}`);
  // afterwards the cadence resumes instead of replaying the backlog
  let next = 0;
  for (let t = 7000 + 1000 / 60; t < 8000; t += 1000 / 60) next += clock.take(t, 30);
  assert.ok(next >= 29 && next <= 30, `next ${next}`);
  clock.reset();
  assert.equal(clock.take(9000, 30), 1);
});

test('a tempo change re-anchors instead of replaying at the new rate', () => {
  const clock = createTempoClock();
  let s = 0;
  for (let k = 0; k < 60; k++) s += clock.take(1000 + (k * 1000) / 60, 5);
  assert.equal(s, 5);
  assert.equal(clock.take(2000, 60), 1);
});

test('a second touch cancels tap eligibility until every pointer is up (Codex P2)', () => {
  const gate = createPointerGate();
  assert.equal(gate.down(1), true);
  assert.equal(gate.down(2), false);
  gate.up(1);
  assert.equal(gate.down(3), false, 'still inside the multi-touch gesture');
  gate.up(2);
  gate.up(3);
  assert.equal(gate.down(4), true, 'a new gesture may tap again');
  gate.up(4);
  gate.up(99); // unknown ids are harmless
  assert.equal(gate.down(5), true);
});
