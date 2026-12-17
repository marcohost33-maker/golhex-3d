import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * Static gates for the GolHex 3D Studio line (studio/, R19.1 built from the unchanged 007acc2
 * R19-RC1 original by tools/build-studio.mjs). Browser behaviour is checked by tools/studio-check.mjs.
 *
 *  S1 the original is byte-identical to the 007acc2 handoff (sha256 pin) and provenance names it
 *  S2 studio/dist/index.html is byte-reproducible from original + transform (no hand edits)
 *  S3 CSP: no 'unsafe-*', script-src/style-src hashes equal the hashes of the actual blocks,
 *     no inline style attribute, no inline event handler attribute, no external URL in src/href
 *  S4 numerical parity: the protected engine regions (seeding, oneStep, water, CA, FVM reference,
 *     strict JSON + workspace hashing) are byte-identical to the original, and the whole script
 *     differs from the original ONLY by the declared script-affecting replacements
 *  S5 no alert/confirm/prompt calls; no local path or account name in the artefact
 */
function repoRoot(): string {
  let current = dirname(fileURLToPath(import.meta.url));
  for (let depth = 0; depth < 8; depth += 1) {
    if (existsSync(join(current, 'package.json')) && existsSync(join(current, 'studio', 'original'))) return current;
    current = dirname(current);
  }
  throw new Error('repository root not found');
}
const root = repoRoot();
const ORIGINAL = join(root, 'studio/original/GolHex3D_R19_RC1_Central_Studio_2026-12-16.html');
const DIST = join(root, 'studio/dist/index.html');
const PIN = 'afd6ca0c3f6798e5ccc95969f0f4abfea70cce88b318e0fa19c9da23e35210a7';
const sha256 = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex');
const cspHash = (s: string): string => `sha256-${createHash('sha256').update(Buffer.from(s, 'utf8')).digest('base64')}`;
const block = (html: string, tag: 'script' | 'style'): string => {
  const all = [...html.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g'))];
  assert.equal(all.length, 1, `exactly one <${tag}> block`);
  return all[0]![1]!;
};
const original = readFileSync(ORIGINAL);
const dist = readFileSync(DIST);
const originalText = original.toString('utf8');
const distText = dist.toString('utf8');

type Build = {
  buildStudio: (b: Buffer, css?: string, opts?: { verifyOriginal?: boolean }) => { html: Buffer; meta: { output: { sha256: string } } };
  REPLACEMENTS: Array<[string, string, string, number]>;
};
const loadBuild = async (): Promise<Build> => (await import(pathToFileURL(join(root, 'tools/build-studio.mjs')).href)) as Build;

// [start marker, end marker] in source order; both must exist exactly once.
const PROTECTED: Array<[string, string]> = [
  ['function prngSeed(', 'function syncSlice('],
  ['function oneStep(', 'function canAdvance('],
  ['const WATER_CONTRACT=', 'let waterLab='],
  ['const CA_SCHEMA=', 'let caLab='],
  ['const FVR_SCHEMA=', 'let fvrLab='],
  ['function strictScientificJSON(', 'function wsCapture('],
];
function region(text: string, [a, b]: [string, string]): { start: number; end: number; body: string } {
  const start = text.indexOf(a);
  assert.ok(start >= 0 && text.indexOf(a, start + 1) < 0, `marker ${a} must occur exactly once`);
  const end = text.indexOf(b, start);
  assert.ok(end > start && text.indexOf(b, end + 1) < 0, `marker ${b} must occur exactly once after ${a}`);
  return { start, end, body: text.slice(start, end) };
}

test('S1 original is the pinned 007acc2 R19-RC1 artefact and provenance names it', () => {
  assert.equal(sha256(original), PIN);
  const prov = JSON.parse(readFileSync(join(root, 'studio/PROVENANCE.json'), 'utf8')) as { original: { sha256: string }; chain: Array<{ release: string; htmlSha256: string }> };
  assert.equal(prov.original.sha256, PIN);
  assert.equal(prov.chain.at(-1)?.release, 'R19-RC1');
  assert.equal(prov.chain.at(-1)?.htmlSha256, PIN);
  assert.equal(prov.chain[0]?.release, 'R17');
});

test('S2 dist is byte-reproducible from original + transform', async () => {
  const { buildStudio } = await loadBuild();
  const built = buildStudio(original);
  assert.equal(sha256(built.html), sha256(dist), 'studio/dist/index.html differs from a fresh build (run node tools/build-studio.mjs --write)');
  const meta = JSON.parse(readFileSync(join(root, 'studio/dist/build.json'), 'utf8')) as { output: { sha256: string } };
  assert.equal(meta.output.sha256, sha256(dist));
});

test('S3 CSP is hash-based, without unsafe-*, and matches the actual blocks', () => {
  const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(distText)?.[1];
  assert.ok(csp, 'CSP meta present');
  assert.doesNotMatch(csp, /unsafe-/);
  const dir = (name: string): string => csp.split(';').map((s) => s.trim()).find((s) => s.startsWith(`${name} `)) ?? '';
  assert.equal(dir('script-src'), `script-src '${cspHash(block(distText, 'script'))}'`);
  assert.equal(dir('style-src'), `style-src '${cspHash(block(distText, 'style'))}'`);
  for (const d of ["default-src 'none'", "connect-src 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'none'"]) assert.ok(csp.includes(d), d);
  assert.doesNotMatch(distText, /\sstyle\s*=\s*["']/, 'no inline style attribute (markup or script templates)');
  assert.doesNotMatch(distText.replace(block(distText, 'script'), ''), /\son[a-z]+\s*=\s*["']/i, 'no inline event handler attribute in the markup');
  assert.doesNotMatch(distText, /\s(?:src|href)\s*=\s*["'](?:https?:)?\/\//i, 'no external src/href');
});

test('S4 numerical engine regions are byte-identical; script differs only by declared replacements', async () => {
  const os = block(originalText, 'script');
  const ds = block(distText, 'script');
  for (const pair of PROTECTED) {
    const o = region(os, pair);
    const d = region(ds, pair);
    assert.ok(o.body.length > 200, `region ${pair[0]} unexpectedly small`);
    assert.equal(sha256(d.body), sha256(o.body), `protected region ${pair[0]} changed`);
  }
  const { REPLACEMENTS } = await loadBuild();
  let expected = os;
  for (const [desc, oldText, newText] of REPLACEMENTS) {
    if (!os.includes(oldText)) continue; // markup-only replacement
    for (const pair of PROTECTED) {
      const r = region(os, pair);
      assert.ok(!r.body.includes(oldText), `replacement "${desc}" would touch protected region ${pair[0]}`);
    }
    expected = expected.split(oldText).join(newText);
  }
  assert.equal(sha256(ds), sha256(expected), 'the script differs from the original beyond the declared replacements');
});

test('S6 verifyOriginal: default rejects a mutated original script; false (DK path only) rebuilds its CSP hash and still pins the CSP shape', async () => {
  const { buildStudio } = await loadBuild();
  const mutated = Buffer.from(originalText.replace("if(e.key==='Escape'){e.preventDefault();closeModal();return}", "if(e.key==='Escape'){e.preventDefault();return}"), 'utf8');
  assert.notEqual(sha256(mutated), PIN, 'mutation applied');
  assert.throws(() => buildStudio(mutated), /does not reproduce the original script hash/);
  const built = buildStudio(mutated, undefined, { verifyOriginal: false }).html.toString('utf8');
  // plain substring, no RegExp built from data (CodeQL js/incomplete-sanitization on the former escape)
  assert.ok(built.includes(`script-src '${cspHash(block(built, 'script'))}'`), 'rebuilt CSP carries the hash of the mutated script');
  // positive control: verifyOriginal:false on the untouched original gives the pinned dist byte for byte
  assert.equal(sha256(buildStudio(original, undefined, { verifyOriginal: false }).html), sha256(dist));
  const otherCsp = Buffer.from(originalText.replace("style-src 'unsafe-inline'", "style-src 'self'"), 'utf8');
  assert.throws(() => buildStudio(otherCsp, undefined, { verifyOriginal: false }), /unexpected CSP in the original/);
});

test('S7 exactly one script/style block, counted case-insensitively and with tag whitespace (CodeQL js/bad-tag-filter)', async () => {
  const { buildStudio } = await loadBuild();
  // positive control: the untouched original still builds
  assert.equal(sha256(buildStudio(original).html), sha256(dist));
  for (const extra of ['<SCRIPT>boot()</SCRIPT>', '<script >boot()</script >', '<Script type="module">boot()</sCript>', '<STYLE>p{}</STYLE>']) {
    const smuggled = Buffer.from(originalText.replace('</body>', `${extra}\n</body>`), 'utf8');
    assert.notEqual(sha256(smuggled), PIN, `injection applied: ${extra}`);
    assert.throws(() => buildStudio(smuggled), /expected exactly one <(script|style)> block/, `second block accepted: ${extra}`);
  }
});

test('S5 no native dialogs; no local path or account name in the artefact', () => {
  assert.doesNotMatch(distText, /(?<![\w.$])(?:window\.)?(?:alert|confirm|prompt)\s*\(/);
  for (const bad of [/[A-Za-z]:\\\\?Users/i, /\/Users\//, /\/home\//, /Meine Ablage/i, /marcohost33/i, /\bmarco\b/i]) {
    assert.doesNotMatch(distText, bad, `artefact contains ${bad}`);
  }
});
