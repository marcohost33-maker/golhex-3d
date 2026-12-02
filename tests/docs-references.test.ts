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

/**
 * The docs name the pinned toolchain versions as the present state (docs/VIEWER.md,
 * docs/L1_FIELD_OBJECT.md). A toolchain bump left them at the old versions once
 * (three 0.186.1 / axe-core 4.14.0 after the bump to 0.187.0 / 4.14.1). Dated history
 * (CHANGELOG, ROADMAP status notes) is not checked: it describes what was gated then.
 */
const CURRENT_STATE_DOCS = ['docs/VIEWER.md', 'docs/L1_FIELD_OBJECT.md'] as const;

/** Escapes every RegExp metacharacter, including the backslash itself. */
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function staleVersionMentions(text: string, name: string, pinned: string): string[] {
  const mentions = [...text.matchAll(new RegExp(`(?<![\\w/@.-])${escapeRegExp(name)}[@ ](\\d+\\.\\d+\\.\\d+)\\b`, 'g'))];
  return mentions.filter((m) => m[1] !== pinned).map((m) => m[0]);
}

test('current-state docs name the pinned three and axe-core versions', () => {
  const root = repoRoot();
  const dev = (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { devDependencies: Record<string, string> }).devDependencies;
  let mentions = 0;
  for (const name of ['three', 'axe-core'] as const) {
    const pinned = dev[name];
    assert.ok(pinned !== undefined && /^\d+\.\d+\.\d+$/.test(pinned), `${name} must be pinned exactly in package.json`);
    for (const relative of CURRENT_STATE_DOCS) {
      const text = readFileSync(join(root, relative), 'utf8');
      assert.deepEqual(staleVersionMentions(text, name, pinned), [], `${relative} names a ${name} version other than the pinned ${pinned}`);
      mentions += [...text.matchAll(new RegExp(`\\b${escapeRegExp(name)}[@ ]${escapeRegExp(pinned)}\\b`, 'g'))].length;
    }
  }
  assert.ok(mentions >= 3, `expected the docs to name the pinned versions, found ${mentions} mentions`);
});

test('negative control: a stale version mention is detected, the pinned one and other packages are not', () => {
  assert.deepEqual(staleVersionMentions('gegen echtes three@0.186.1 und three 0.187.0', 'three', '0.187.0'), ['three@0.186.1']);
  assert.deepEqual(staleVersionMentions('axe-core 4.14.1, @types/three 0.100.0x', 'axe-core', '4.14.1'), []);
  // The escape is literal: neither '.' nor '\' keeps a RegExp meaning.
  for (const literal of ['0.187.0', 'a\\d.b']) {
    assert.match(literal, new RegExp(`^${escapeRegExp(literal)}$`));
    assert.doesNotMatch(literal.replaceAll('.', 'x').replaceAll('\\d', '7'), new RegExp(`^${escapeRegExp(literal)}$`));
  }
  assert.deepEqual(staleVersionMentions('threejs 1.2.3 and three-mesh 1.2.3', 'three', '0.187.0'), []);
  assert.deepEqual(staleVersionMentions('@types/three 0.186.0 is a different package', 'three', '0.187.0'), []);
});
