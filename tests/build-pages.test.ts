import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * Publish folder of golhex-3d.pages.dev (tools/build-pages.mjs): content, headers and refusals.
 * Behaviour in the browser (install, offline, update) is checked by tools/webapp-check.mjs.
 */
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
type Icons = Record<string, Buffer>;
type Sources = { html: Buffer; meta: Meta; app: Record<string, string>; icons: Icons };
type Input = Sources & { commit: string; commitTime: string };
const { buildPages, readInputs, webVersion, ICONS, SINGLE_FILE } = (await import(pathToFileURL(join(root, 'tools/build-pages.mjs')).href)) as {
  buildPages: (i: Input) => Map<string, Buffer>; readInputs: () => Sources; webVersion: (html: Buffer) => Buffer;
  ICONS: Record<string, number>; SINGLE_FILE: string;
};
const sha256 = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
const good: Input = { ...readInputs(), commit: 'a'.repeat(40), commitTime: '2026-12-23T12:00:00+01:00' };
const { html, meta } = good;
const text = (files: Map<string, Buffer>, name: string): string => files.get(name)!.toString('utf8');
const cspOf = (page: string): string => /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(page)![1]!;

test('publish folder: complete, single file unchanged, version.json describes both pages', () => {
  const files = buildPages(good);
  assert.deepEqual([...files.keys()].sort(), ['404.html', '_headers', 'app.webmanifest', ...Object.keys(ICONS), SINGLE_FILE, 'index.html', 'sw.js', 'version.json'].sort());
  assert.ok(files.get(SINGLE_FILE)!.equals(html));
  const v = JSON.parse(text(files, 'version.json')) as Record<string, string>;
  assert.deepEqual([v['version'], v['name'], v['commit'], v['sha256'], v['seite_sha256']],
    [meta.studioVersion, meta.studioName, good.commit, sha256(html), sha256(files.get('index.html')!)]);
});

test('web version: only the CSP meta tag and one inserted line differ; exactly four sources are added', () => {
  const page = webVersion(html).toString('utf8');
  const before = cspOf(html.toString('utf8')), after = cspOf(page);
  const insert = /<link rel="manifest"[^\n]*?<\/script>/.exec(page)![0];
  assert.equal(page.replace(insert, '').replace(after, () => before), html.toString('utf8'));
  const rules = (csp: string): string[] => csp.split(';').map((r) => r.trim());
  const script = insert.slice(insert.indexOf('<script>') + 8, insert.lastIndexOf('<'));
  const hash = `'sha256-${createHash('sha256').update(script).digest('base64')}'`;
  assert.deepEqual(rules(after).filter((r) => !rules(before).includes(r)), [
    `${rules(before).find((r) => r.startsWith('script-src '))} ${hash}`, "worker-src blob: 'self'", "img-src data: blob: 'self'", "manifest-src 'self'",
  ]);
  assert.ok(after.includes("default-src 'none'; connect-src 'none'"));
  assert.throws(() => webVersion(Buffer.from(page)), /already has a manifest/);
  assert.throws(() => webVersion(Buffer.from(html.toString('utf8').replace('worker-src blob:;', "worker-src 'none';"))), /unexpected page CSP/);
});

test('_headers: no page CSP on every file, otherwise sw.js inherits connect-src none and never installs', () => {
  const lines = text(buildPages(good), '_headers').split('\n');
  assert.deepEqual(lines.filter((l) => l.includes('Content-Security-Policy:')), ["  Content-Security-Policy: frame-ancestors 'none'; base-uri 'none'; form-action 'none'"]);
  assert.ok(lines.includes('  X-Content-Type-Options: nosniff') && lines.includes('  Referrer-Policy: no-referrer'));
});

test('sw.js: pins the page, stores the listed files only, new content means a new storage name', () => {
  const files = buildPages(good);
  const sw = text(files, 'sw.js');
  assert.ok(sw.includes(`PAGE = '${sha256(files.get('index.html')!)}'`));
  // Pages redirects *.html, and install refuses redirects: neither 404.html nor the single file may be listed.
  assert.deepEqual(JSON.parse(/FILES = (\[[^\]]*\])/.exec(sw)![1]!), ['app.webmanifest', ...Object.keys(ICONS)].sort());
  const name = (i: Input): string => /NAME = '(app-[0-9a-f]{16})'/.exec(text(buildPages(i), 'sw.js'))![1]!;
  assert.equal(name(good), name({ ...good, commit: 'b'.repeat(40) }), 'same content, same storage');
  assert.notEqual(name(good), name({ ...good, app: { ...good.app, name: 'x' } }));
  assert.notEqual(name(good), name({ ...good, icons: { ...good.icons, 'icon-192.png': Buffer.concat([good.icons['icon-192.png']!, Buffer.from('x')]) } }));
});

test('publish folder: refuses another page, a weak CSP, a short commit, a wrong icon and an empty name', () => {
  const other = Buffer.from(html.toString('utf8').replace('<title>', '<title>x'));
  assert.throws(() => buildPages({ ...good, html: other }), /not the build recorded/);
  const weak = Buffer.from(html.toString('utf8').replace(/style-src 'sha256-[^']+'/, "style-src 'unsafe-inline'"));
  assert.throws(() => buildPages({ ...good, html: weak, meta: { ...meta, output: { sha256: sha256(weak) } } }), /not a pure hash CSP/);
  assert.throws(() => buildPages({ ...good, commit: 'cedf1b1' }), /not a full commit SHA/);
  assert.throws(() => buildPages({ ...good, icons: { ...good.icons, 'icon-512.png': good.icons['icon-192.png']! } }), /icon-512\.png is 192x192/);
  assert.throws(() => buildPages({ ...good, icons: { ...good.icons, 'icon-512.png': Buffer.from('<!doctype html>') } }), /not a PNG/);
  assert.throws(() => buildPages({ ...good, app: { ...good.app, kurz: ' ' } }), /kurz missing/);
});
