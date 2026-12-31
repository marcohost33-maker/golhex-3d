import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash, webcrypto } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';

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

type Reply = { status: number; from: string } | 'error';
/** Runs the generated sw.js with simulated network and storage; the 5 s limit is shortened to 40 ms. */
function worker(files: Map<string, Buffer>, net: (path: string, signal?: AbortSignal) => Promise<Response>, stored: Map<string, Map<string, Response>>, putFails = 0) {
  const on: Record<string, (e: unknown) => void> = {};
  let puts = 0, active = false;
  const base = 'https://example.invalid/';
  const path = (f: string): string => (f === './' ? '' : f);
  const caches = {
    has: async (n: string) => stored.has(n), delete: async (n: string) => stored.delete(n), keys: async () => [...stored.keys()],
    open: async (n: string) => {
      const c = stored.get(n) ?? new Map<string, Response>();
      stored.set(n, c);
      return {
        match: async (f: string) => c.get(path(f))?.clone(),
        put: async (f: string, r: Response) => { puts += 1; if (puts === putFails) throw new Error('storage full'); c.set(path(f), r); },
      };
    },
  };
  runInNewContext(text(files, 'sw.js'), {
    URL, Headers, Response, AbortController, TextDecoder, Uint8Array, crypto: webcrypto, clearTimeout, caches, location: { origin: new URL(base).origin, toString: () => `${base}sw.js` },
    setTimeout: (f: () => void) => setTimeout(f, 40),
    Request: class { url: string; constructor(f: string) { this.url = new URL(f, base).href; } },
    fetch: (r: { url: string }, o?: { signal?: AbortSignal }) => net(r.url.slice(base.length), o?.signal),
    self: { addEventListener: (k: string, f: (e: unknown) => void) => { on[k] = f; }, skipWaiting: async () => { active = true; }, clients: { claim: async () => {} } },
  });
  return {
    async install(): Promise<{ active: boolean; puts: number }> {
      let done: Promise<unknown> = Promise.resolve();
      on['install']!({ waitUntil: (p: Promise<unknown>) => { done = p; } });
      await done.catch(() => {});
      return { active, puts };
    },
    async open(): Promise<Reply> {
      let done!: Promise<Response>;
      on['fetch']!({ request: { method: 'GET', mode: 'navigate', url: base }, respondWith: (p: Promise<Response>) => { done = p; } });
      try { const r = await done; return { status: r.status, from: r.headers.get('x-from') ?? (await r.text()) }; } catch { return 'error'; }
    },
  };
}
const nameOf = (files: Map<string, Buffer>): string => /NAME = '(app-[0-9a-f]{16})'/.exec(text(files, 'sw.js'))![1]!;
const HTML = { 'content-type': 'text/html; charset=utf-8' };
const body = (b: Buffer): Uint8Array<ArrayBuffer> => new Uint8Array(b);

test('sw.js, start: a torn, stalled, partial or foreign answer gives the stored version, a complete newer page is shown', async () => {
  const files = buildPages(good);
  const half = (after: (c: ReadableStreamDefaultController, s?: AbortSignal) => void) => (s?: AbortSignal) => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('<html>half')); after(c, s); } }), { headers: HTML });
  const nets: Record<string, (s?: AbortSignal) => Response> = {
    newer: () => new Response('<html>newer</html>\n', { headers: HTML }),
    gone: () => new Response('gone', { status: 404, headers: HTML }),
    broken: () => new Response('broken', { status: 503 }),
    torn: half((c) => setTimeout(() => c.error(new Error('connection lost')), 5)),
    stalled: half((c, s) => { s?.addEventListener('abort', () => c.error(new Error('aborted'))); setTimeout(() => { try { c.enqueue(new TextEncoder().encode('</html>')); c.close(); } catch { /* stopped in time */ } }, 400); }), // whole, but too late
    cut: () => new Response('<html>cut', { headers: HTML }),
    empty: () => new Response('', { headers: HTML }),
    partial: () => new Response('<html>x</html>', { status: 206, headers: HTML }),
    foreign: () => new Response('<html>x</html>', { headers: { 'content-type': 'text/plain' } }),
    offline: () => { throw new Error('no network'); },
  };
  const run = async (kind: string, copy: boolean): Promise<Reply> => {
    const stored = new Map(copy ? [[nameOf(files), new Map([['', new Response('old', { headers: { 'x-from': 'stored' } })]])]] : []);
    return worker(files, async (_p, s) => nets[kind]!(s), stored).open();
  };
  const seen: Record<string, Reply> = {};
  for (const kind of Object.keys(nets)) seen[kind] = await run(kind, true);
  const old = { status: 200, from: 'stored' };
  assert.deepEqual(seen, {
    newer: { status: 200, from: '<html>newer</html>\n' }, gone: { status: 404, from: 'gone' },
    broken: old, torn: old, stalled: old, cut: old, empty: old, partial: old, foreign: old, offline: old,
  });
  // Without a stored copy nothing is held back: a slow or odd answer is still better than none.
  assert.deepEqual([await run('newer', false), await run('cut', false), await run('broken', false), await run('offline', false)],
    [{ status: 200, from: '<html>newer</html>\n' }, { status: 200, from: '<html>cut' }, { status: 503, from: 'broken' }, 'error']);
});

test('sw.js, install: all or nothing, also with a wrong icon and with storage that fills up', async () => {
  const files = buildPages(good);
  const all = Object.keys(ICONS).length + 2;
  const install = async (wrong: string | null, putFails: number, before: Map<string, Map<string, Response>>) => {
    const net = async (p: string): Promise<Response> => new Response(p === wrong ? 'other version' : body(files.get(p || 'index.html')!), { headers: HTML });
    return { ...(await worker(files, net, before, putFails).install()), storages: [...before.keys()] };
  };
  const previous = (): Map<string, Map<string, Response>> => new Map([['app-0000000000000000', new Map()]]);
  assert.deepEqual(await install(null, 0, previous()), { active: true, puts: all, storages: ['app-0000000000000000', nameOf(files)] });
  for (const wrong of ['', 'icon-192.png', 'app.webmanifest']) {
    assert.deepEqual(await install(wrong, 0, previous()), { active: false, puts: 0, storages: ['app-0000000000000000'] }, `wrong: ${wrong || 'page'}`);
  }
  assert.deepEqual(await install(null, 5, previous()), { active: false, puts: 5, storages: ['app-0000000000000000'] });
  // A storage of the same content that was there before belongs to the running version and stays.
  const same = new Map([[nameOf(files), new Map([['', new Response('kept')]])]]);
  assert.deepEqual(await install(null, 1, same), { active: false, puts: 1, storages: [nameOf(files)] });
  assert.equal(await same.get(nameOf(files))!.get('')!.text(), 'kept');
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
