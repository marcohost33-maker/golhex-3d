import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Publish folder of golhex-3d.pages.dev (tools/build-pages.mjs): content, header CSP and refusals. */
function repoRoot(): string {
  let current = dirname(fileURLToPath(import.meta.url));
  for (let depth = 0; depth < 8; depth += 1) {
    if (existsSync(join(current, 'package.json')) && existsSync(join(current, 'studio', 'dist'))) return current;
    current = dirname(current);
  }
  throw new Error('repository root not found');
}
const root = repoRoot();
type Meta = { studioName: string; studioVersion: string; output: { sha256: string } };
type Input = { html: Buffer; meta: Meta; commit: string; commitTime: string };
const { buildPages } = (await import(pathToFileURL(join(root, 'tools/build-pages.mjs')).href)) as { buildPages: (i: Input) => Map<string, Buffer> };
const sha256 = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
const html = readFileSync(join(root, 'studio/dist/index.html'));
const meta = JSON.parse(readFileSync(join(root, 'studio/dist/build.json'), 'utf8')) as Meta;
const good: Input = { html, meta, commit: 'a'.repeat(40), commitTime: '2026-12-23T12:00:00+01:00' };

test('publish folder: page unchanged, version.json describes it, header CSP = page CSP + frame-ancestors', () => {
  const files = buildPages(good);
  assert.deepEqual([...files.keys()], ['index.html', 'version.json', '_headers']);
  assert.ok(files.get('index.html')!.equals(html));
  const v = JSON.parse(files.get('version.json')!.toString('utf8')) as Record<string, string>;
  assert.deepEqual([v['version'], v['name'], v['commit'], v['sha256']], [meta.studioVersion, meta.studioName, good.commit, sha256(html)]);
  const pageCsp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html.toString('utf8'))![1]!;
  const lines = files.get('_headers')!.toString('utf8').split('\n');
  assert.deepEqual(lines.filter((l) => l.includes('Content-Security-Policy:')), [`  Content-Security-Policy: ${pageCsp}; frame-ancestors 'none'`]);
  assert.ok(lines.includes('  X-Content-Type-Options: nosniff') && lines.includes('  Referrer-Policy: no-referrer'));
});

test('publish folder: refuses another page, a weak CSP and a short commit', () => {
  const other = Buffer.from(html.toString('utf8').replace('<title>', '<title>x'));
  assert.throws(() => buildPages({ ...good, html: other }), /not the build recorded/);
  const weak = Buffer.from(html.toString('utf8').replace(/style-src 'sha256-[^']+'/, "style-src 'unsafe-inline'"));
  assert.throws(() => buildPages({ ...good, html: weak, meta: { ...meta, output: { sha256: sha256(weak) } } }), /not a pure hash CSP/);
  assert.throws(() => buildPages({ ...good, commit: 'cedf1b1' }), /not a full commit SHA/);
});
