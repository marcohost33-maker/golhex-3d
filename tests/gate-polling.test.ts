import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

/**
 * Playwright's page.waitForFunction polls on requestAnimationFrame unless `polling` is given
 * (playwright-core types.d.ts: "Defaults to `raf`"). On the CI runner's Chrome Headless Shell
 * rAF intermittently delivers no frames; G7 of the game gate then timed out on a condition
 * that already held (CI run 46081858277, root cause shown by the gate's own diagnostics).
 * The browser gates wait for state set by worker messages and input handlers, never for
 * frames, so every wait must poll on an explicit interval. This test keeps it that way.
 */

const root = fileURLToPath(new URL('../../', import.meta.url));

/** Each `waitForFunction(` call with its full, paren-balanced argument list (strings and templates skipped). */
export function waitCalls(source: string): string[] {
  const calls: string[] = [];
  const marker = 'waitForFunction(';
  for (let at = source.indexOf(marker); at !== -1; at = source.indexOf(marker, at + 1)) {
    const lineStart = source.lastIndexOf('\n', at) + 1;
    if (source.slice(lineStart, at).trimStart().startsWith('//')) continue; // comment
    let depth = 0;
    let quote: string | null = null;
    let end = -1;
    for (let i = at + marker.length - 1; i < source.length; i += 1) {
      const ch = source[i];
      if (quote !== null) {
        if (ch === '\\') i += 1;
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') quote = ch;
      else if (ch === '(') depth += 1;
      else if (ch === ')') {
        depth -= 1;
        if (depth === 0) { end = i; break; }
      }
    }
    if (end === -1) throw new Error(`unbalanced waitForFunction call at offset ${at}`);
    calls.push(source.slice(at, end + 1));
  }
  return calls;
}

const GATE_TOOLS = readdirSync(join(root, 'tools')).filter((name) => /-check\.mjs$/.test(name)).sort();

test('every waitForFunction in the browser gates polls on an explicit interval', () => {
  assert.ok(GATE_TOOLS.includes('game-check.mjs') && GATE_TOOLS.includes('viewer-check.mjs'), `gate tools found: ${GATE_TOOLS.join(', ')}`);
  let total = 0;
  for (const name of GATE_TOOLS) {
    const calls = waitCalls(readFileSync(join(root, 'tools', name), 'utf8'));
    total += calls.length;
    const raf = calls.filter((call) => !/\bpolling\s*:/.test(call));
    assert.deepEqual(raf, [], `${name}: waitForFunction without an explicit polling interval (defaults to rAF)`);
  }
  assert.ok(total >= 20, `expected the gates' waits to be found, found ${total}`);
});

test('negative control: the scanner finds rAF waits, multi-line calls and ignores comments and strings', () => {
  const sample = [
    "// page.waitForFunction(() => commented)",
    "await page.waitForFunction(() => window.x === ')', undefined, { polling: 50 });",
    "const w = (p) => p.waitForFunction((b) => {",
    "  return b.some((v) => v);",
    "}, before, { timeout: 5000 });",
    "await page.waitForFunction(() => `(${1})` !== '');",
  ].join('\n');
  const calls = waitCalls(sample);
  assert.equal(calls.length, 3);
  assert.deepEqual(calls.map((c) => /\bpolling\s*:/.test(c)), [true, false, false]);
});
