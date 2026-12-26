import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * The nightly probe reported gate runs that broke off as surviving mutants (2026-12-23 to
 * 2026-12-26: changing mutants, never a failed gate). These tests keep the three
 * outcomes apart; a run without a verdict must never turn the probe green either.
 */

interface Verdict { verdict: 'caught' | 'survived' | 'not-run'; failed: string[]; tail?: string }
const root = fileURLToPath(new URL('../../', import.meta.url));
const { judgeGateOutput, runUntilVerdict } = await import(pathToFileURL(join(root, 'tools/mutation-verdict.mjs')).href) as {
  judgeGateOutput(out: string, expected: string[]): Verdict;
  runUntilVerdict(run: () => Promise<Verdict>, report: (attempt: number, r: Verdict) => void, attempts?: number): Promise<Verdict>;
};

const finished = (w7: string, end: string) => `{\n  "W6": "ok",\n  "W7": "${w7}"\n}\n${end}\n`;

test('a finished gate decides: named gate failed = caught, otherwise survived', () => {
  const red = finished('FAIL: {}', 'game gate FAILED:\nW7: {}');
  assert.deepEqual(judgeGateOutput(red, ['W7']), { verdict: 'caught', failed: ['W7'] });
  assert.equal(judgeGateOutput(red, ['W10']).verdict, 'survived', 'another gate failing does not count');
  assert.equal(judgeGateOutput(finished('ok', 'game gate: all gates ok'), ['W7']).verdict, 'survived');
});

test('a gate that breaks off is not a survivor and keeps its output', () => {
  const r = judgeGateOutput('Error: page.evaluate: Target crashed\n    at tools/game-check.mjs:566', ['W7']);
  assert.equal(r.verdict, 'not-run');
  assert.match(r.tail ?? '', /Target crashed/);
  assert.equal(judgeGateOutput('', ['W7']).verdict, 'not-run');
});

test('only a run without a verdict is repeated, once, and every broken run is reported', async () => {
  const play = async (...verdicts: Verdict['verdict'][]) => {
    let runs = 0;
    const reported: number[] = [];
    const r = await runUntilVerdict(async () => ({ verdict: verdicts[runs++]!, failed: [] }), (attempt) => reported.push(attempt));
    return [r.verdict, runs, reported.length];
  };
  assert.deepEqual(await play('survived', 'caught'), ['survived', 1, 0], 'a survivor is never retried away');
  assert.deepEqual(await play('caught'), ['caught', 1, 0]);
  assert.deepEqual(await play('not-run', 'caught'), ['caught', 2, 1]);
  assert.deepEqual(await play('not-run', 'survived'), ['survived', 2, 1]);
  assert.deepEqual(await play('not-run', 'not-run', 'caught'), ['not-run', 2, 2], 'stays without a verdict');
});
