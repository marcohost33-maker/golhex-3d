import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The parity tracker was cited as "issue #5" in code and README. GitHub numbers
 * issues and PRs in one shared sequence, so "#5" resolves to an unrelated merged
 * PR, while the parity work is ROADMAP ticket #5 in docs/ROADMAP.md. ROADMAP.md
 * itself mandates the "ROADMAP-#n" spelling; this test enforces it at the two
 * places that carry the claim, so the ambiguity cannot silently return.
 */
function repoRoot(): string {
  let current = dirname(fileURLToPath(import.meta.url));
  for (let depth = 0; depth < 8; depth += 1) {
    if (existsSync(join(current, 'package.json')) && existsSync(join(current, 'docs', 'ROADMAP.md'))) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  throw new Error('repository root not found from the compiled test location');
}

const PARITY_REFERENCES = [
  'src/core/simulation.ts', 'README.md', 'tests/core.test.ts', 'docs/OPEN_DECISIONS.md', 'docs/CHARTER.md',
] as const;

test('the parity tracker is cited as a ROADMAP ticket, never as a bare #5', () => {
  const root = repoRoot();

  // Positive control: the anchor these references point at must exist and must
  // really be the engine-adapter parity ticket. Otherwise this test would pass
  // by pointing at nothing.
  const roadmap = readFileSync(join(root, 'docs', 'ROADMAP.md'), 'utf8');
  // Scoped to the ticket's own bullet: matching anywhere in ROADMAP.md let the
  // control pass after the DoD had moved out of #5 (and fail after a rewording).
  const ticket = /^- \*\*#5 Engine-Adapter CA\/rval[\s\S]*?(?=^- \*\*#6 )/m.exec(roadmap)?.[0] ?? '';
  assert.notEqual(ticket, '', 'ROADMAP-#5 must be the engine adapter ticket, followed by #6');
  assert.match(ticket, /DoD[^\n]*:[\s\S]*bitgleich/, 'ROADMAP-#5 must carry the bit-identical parity gate as its DoD');

  for (const relative of PARITY_REFERENCES) {
    const text = readFileSync(join(root, relative), 'utf8');
    const bare = [...text.matchAll(/(?<!ROADMAP-)#5\b/g)].map((match) => match[0]);
    assert.deepEqual(bare, [], `${relative} must not cite a bare #5 (reads as GitHub issue/PR 5)`);
    assert.ok(text.includes('ROADMAP-#5'), `${relative} must name ROADMAP-#5 explicitly`);
  }
});

test('negative control: the bare-#5 detector actually detects', () => {
  const detect = (text: string): string[] => [...text.matchAll(/(?<!ROADMAP-)#5\b/g)].map((m) => m[0]);
  assert.deepEqual(detect('parity gate lands with issue #5 someday'), ['#5']);
  assert.deepEqual(detect('parity gate lands with ROADMAP-#5 someday'), []);
  assert.deepEqual(detect('unrelated #50 and #15 must not match'), []);
});
