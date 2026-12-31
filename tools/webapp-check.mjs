// Real-browser gate for the installable web version (publish folder of tools/build-pages.mjs).
// A local server answers like Cloudflare Pages: _headers applied, *.html redirected to the short path, unknown
// paths get 404.html with status 404, or index.html with status 200 where the folder has no 404.html.
//
//   install   the browser reads the manifest without errors, reports the page as installable, the service worker
//             controls the page and holds exactly one storage
//   csp       zero CSP messages during start, self tests and the Studio's own blob worker (30/30 steps);
//             negative probes: an inline script and a network request from the page stay blocked
//   offline   server switched off: reload starts the app, self tests and blob worker still pass
//   update    same address, old version installed: the next start shows the new one, the old storage is gone,
//             and offline the new one starts
//   partial   a deploy with one missing file: the old storage stays whole and starts offline; same with status 503
//   torn      status 200, then the connection breaks or stands still in the middle of the page: the stored version
//             starts; without a stored copy the same server really fails (control)
//   paths     unknown path is 404, the single file is byte-identical to studio/dist/index.html
//   controls  the gate can see the two known faults: page CSP as header on every file -> the worker never installs;
//             worker-src without blob: -> the Studio's own worker is blocked
//
// Usage: node tools/webapp-check.mjs [--dir build/pages] [--only a,b] [--port 5196]
// Without --dir the folder is built in memory from the working tree.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { buildPages, readInputs, SINGLE_FILE } from './build-pages.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const arg = (name, dflt) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? dflt : process.argv[i + 1]; };
const ALL = ['install', 'csp', 'offline', 'update', 'partial', 'torn', 'paths', 'controls'];
const only = arg('only', ALL.join(',')).split(',');
for (const o of only) assert.ok(ALL.includes(o), `unknown check: ${o}`);
const port = Number(arg('port', '5196'));
const url = `http://127.0.0.1:${port}/`;

const inputs = readInputs();
const commit = { commit: '0'.repeat(40), commitTime: '2026-01-01T00:00:00Z' };
const dir = arg('dir', null);
const current = dir
  ? new Map(readdirSync(resolve(dir)).map((n) => [n, readFileSync(join(resolve(dir), n))]))
  : buildPages({ ...inputs, ...commit });
// The version before: same page with another title (outside the hashed blocks), its own storage name.
const OLD_TITLE = 'GolHex 3D Field 0.0.1-old · Kern R19-RC1';
const older = (() => {
  const html = Buffer.from(inputs.html.toString('utf8').replace(/<title>[^<]*<\/title>/, `<title>${OLD_TITLE}</title>`));
  return buildPages({ ...inputs, ...commit, html, meta: { ...inputs.meta, output: { sha256: createHash('sha256').update(html).digest('hex') } } });
})();
const currentTitle = /<title>([^<]*)<\/title>/.exec(current.get('index.html').toString('utf8'))[1];
assert.notEqual(currentTitle, OLD_TITLE);

const TYPES = { html: 'text/html; charset=utf-8', js: 'application/javascript', json: 'application/json', png: 'image/png', webmanifest: 'application/manifest+json' };
function headersFor(files, path) {
  const out = {};
  let match = false;
  for (const line of (files.get('_headers') ?? Buffer.from('')).toString('utf8').split('\n')) {
    if (!line.trim()) continue;
    if (!/^\s/.test(line)) { match = line === '/*' || line === path; continue; }
    if (!match) continue;
    const at = line.indexOf(':'), name = line.slice(0, at).trim().toLowerCase(), value = line.slice(at + 1).trim();
    out[name] = out[name] ? `${out[name]}, ${value}` : value;
  }
  return out;
}
const site = { files: current, status: 0, page: 'whole' };
let server = null;
async function online() {
  server = createServer((req, res) => {
    const path = new URL(req.url, url).pathname, files = site.files;
    const send = (status, name) => { res.writeHead(status, { 'content-type': TYPES[name.split('.').at(-1)] ?? 'application/octet-stream', ...headersFor(files, path) }); res.end(files.get(name)); };
    if (site.status) { res.writeHead(site.status); res.end('broken'); return; }
    if (path === '/' && site.page !== 'whole') {
      const b = files.get('index.html');
      res.writeHead(200, { 'content-type': TYPES.html, 'content-length': b.length, ...headersFor(files, path) });
      res.write(b.subarray(0, b.length >> 1), () => { if (site.page === 'torn') setTimeout(() => res.destroy(), 50); });
      return;
    }
    if (path === '/') return send(200, 'index.html');
    const name = path.slice(1);
    if (name.endsWith('.html') && files.has(name)) { res.writeHead(308, { location: name === 'index.html' ? '/' : `/${name.slice(0, -5)}` }); res.end(); return; }
    if (name !== '_headers' && files.has(name)) return send(200, name);
    if (files.has(`${name}.html`)) return send(200, `${name}.html`);
    return files.has('404.html') ? send(404, '404.html') : send(200, 'index.html');
  });
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(port, '127.0.0.1', ok); });
}
async function offline() {
  const s = server;
  server = null;
  if (s) { s.closeAllConnections(); await new Promise((ok) => s.close(ok)); }
}

const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] });
async function visit(files) {
  site.files = files; site.status = 0; site.page = 'whole';
  if (!server) await online();
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 } });
  const page = await ctx.newPage();
  const messages = [];
  page.on('console', (m) => { if (/content security policy|refused to|violates/i.test(m.text())) messages.push(m.text().slice(0, 300)); });
  page.on('pageerror', (e) => messages.push(`pageerror ${e}`));
  await page.goto(url);
  await started(page);
  return { ctx, page, messages };
}
const started = (page) => page.waitForFunction(() => !!window.GolHexDiagnostics, null, { timeout: 15000, polling: 50 });
const reload = async (page) => { await page.reload({ timeout: 15000 }); await started(page); };
const storages = (page) => page.evaluate(() => caches.keys());
async function controlled(page) {
  await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated', null, { timeout: 20000, polling: 50 })
    .catch(() => assert.fail('no active service worker controls the page'));
}
async function appWorks(page) {
  const selftest = await page.evaluate(() => { GolHexDiagnostics.runTests(); const t = document.querySelector('#modalBody').innerText; document.getElementById('closeModal').click(); return t; });
  const m = /(\d+)\/(\d+) bestanden/.exec(selftest);
  assert.ok(m && m[1] === m[2] && Number(m[2]) >= 71, `self tests: ${selftest.slice(0, 80)}`);
  await page.evaluate(() => document.getElementById('workerTestBtn').click());
  await page.waitForFunction(() => /30\/30/.test(document.querySelector('#modalBody').innerText), null, { timeout: 20000, polling: 50 })
    .catch(() => assert.fail('the Studio blob worker did not answer 30/30 steps'));
  await page.evaluate(() => document.getElementById('closeModal').click());
  return m[0];
}

const failures = [];
async function check(name, fn) {
  if (!only.includes(name)) return;
  const t0 = Date.now(), took = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;
  try { const detail = await fn(); console.log(`PASS ${name} ${took()} ${JSON.stringify(detail)}`); } catch (e) { failures.push(name); console.log(`FAIL ${name} ${took()}: ${String(e.message).split('\n')[0]}`); }
  for (const c of browser.contexts()) await c.close();
}

await check('install', async () => {
  const { ctx, page } = await visit(current);
  const cdp = await ctx.newCDPSession(page);
  const m = await cdp.send('Page.getAppManifest');
  assert.equal(m.url, `${url}app.webmanifest`, `manifest address is "${m.url}"`);
  assert.deepEqual(m.errors, []);
  const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
  // A Playwright context counts as incognito; that is the only accepted entry.
  assert.deepEqual(installabilityErrors.map((e) => e.errorId).filter((e) => e !== 'in-incognito'), []);
  await controlled(page);
  const names = await storages(page);
  assert.equal(names.length, 1);
  const icons = await page.evaluate(async (list) => Promise.all(list.map(async (src) => { const i = new Image(); i.src = src; await i.decode(); return `${i.naturalWidth}x${i.naturalHeight}`; })), JSON.parse(m.data).icons.map((i) => i.src));
  assert.deepEqual(icons, JSON.parse(m.data).icons.map((i) => i.sizes));
  return { name: JSON.parse(m.data).name, installabilityErrors: installabilityErrors.map((e) => e.errorId), storage: names[0], icons };
});

await check('csp', async () => {
  const { page, messages } = await visit(current);
  await controlled(page);
  const tests = await appWorks(page);
  assert.deepEqual(messages, []);
  const probe = await page.evaluate(async () => {
    const s = document.createElement('script'); s.textContent = 'window.__injected=1'; document.head.append(s);
    return { injected: window.__injected ?? null, net: await fetch('version.json').then(() => 'open', () => 'blocked') };
  });
  assert.deepEqual(probe, { injected: null, net: 'blocked' });
  assert.ok(messages.length >= 2, 'the probes must be reported, otherwise zero messages prove nothing');
  return { tests, blobWorker: '30/30', messages: 0, probesReported: messages.length };
});

await check('offline', async () => {
  const { page, messages } = await visit(current);
  await controlled(page);
  await offline();
  await assert.rejects(fetch(url), 'the server is really off');
  await reload(page);
  assert.equal(await page.title(), currentTitle);
  const tests = await appWorks(page);
  assert.deepEqual(messages, []);
  return { tests, blobWorker: '30/30' };
});

await check('update', async () => {
  const { page } = await visit(older);
  await controlled(page);
  assert.equal(await page.title(), OLD_TITLE);
  const [before] = await storages(page);
  site.files = current;
  await reload(page);
  assert.equal(await page.title(), currentTitle, 'the first start after the update shows the new version');
  // own loop: waitForFunction takes the promise of an async predicate for a hit
  const replaced = await page.evaluate(async (n) => {
    for (let i = 0; i < 200; i += 1) { const k = await caches.keys(); if (k.length === 1 && k[0] !== n) return true; await new Promise((ok) => setTimeout(ok, 100)); }
    return false;
  }, before);
  assert.ok(replaced, 'the new version never replaced the old storage');
  const [after] = await storages(page);
  await offline();
  await reload(page);
  assert.equal(await page.title(), currentTitle, 'offline start after the update');
  return { before, after };
});

await check('partial', async () => {
  const { page } = await visit(older);
  await controlled(page);
  const [before] = await storages(page);
  const torn = new Map(current); torn.delete('icon-512.png');
  site.files = torn;
  await reload(page);
  // update() rejects when the new worker fails to install; wait for that end instead of a fixed time
  await page.evaluate(async () => { const r = await navigator.serviceWorker.ready; await r.update().catch(() => {}); const w = r.installing; if (w) await new Promise((ok) => { w.onstatechange = () => ['redundant', 'activated'].includes(w.state) && ok(); }); });
  assert.deepEqual(await storages(page), [before], 'an incomplete deploy must not touch the storage');
  site.status = 503;
  await reload(page);
  assert.equal(await page.title(), OLD_TITLE, 'status 503 -> stored version');
  await offline();
  await reload(page);
  assert.equal(await page.title(), OLD_TITLE, 'offline after an incomplete deploy -> whole old version');
  return { storage: before };
});

await check('torn', async () => {
  const { page } = await visit(older);
  await controlled(page);
  site.files = current;
  const took = {};
  for (const kind of ['torn', 'stalled']) {
    site.page = kind;
    const t = Date.now();
    await reload(page);
    took[kind] = Date.now() - t;
    assert.equal(await page.title(), OLD_TITLE, `${kind} page -> stored version`);
    assert.equal(await page.evaluate(() => GolHexDiagnostics !== undefined && document.readyState), 'complete');
  }
  assert.ok(took.stalled >= 4500, `the stalled page must reach the time limit, took ${took.stalled} ms`);
  site.page = 'torn';
  const bare = await (await browser.newContext()).newPage();
  await bare.goto(url, { waitUntil: 'commit', timeout: 5000 }).catch(() => {});
  await bare.waitForTimeout(1500); // the whole page starts in about 0.5 s, see the torn time above
  assert.equal(await bare.evaluate(() => typeof window.GolHexDiagnostics), 'undefined', 'control: without a stored copy the torn page does not start');
  return took;
});

await check('paths', async () => {
  site.files = current; site.status = 0; site.page = 'whole';
  if (!server) await online();
  const missing = await fetch(`${url}gibt-es-nicht`);
  assert.equal(missing.status, 404);
  const single = Buffer.from(await (await fetch(`${url}${SINGLE_FILE}`)).arrayBuffer());
  assert.ok(single.equals(inputs.html), `${SINGLE_FILE} differs from studio/dist/index.html`);
  return { missing: missing.status, singleFileBytes: single.length };
});

await check('controls', async () => {
  const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(older.get('index.html').toString('utf8'))[1];
  const withHeader = new Map(older);
  withHeader.set('_headers', Buffer.from(older.get('_headers').toString('utf8').replace(/Content-Security-Policy: .*/, () => `Content-Security-Policy: ${csp}; frame-ancestors 'none'`)));
  const a = await visit(withHeader);
  // register again and follow this worker to its end, so a slow machine cannot pass for a blocked install
  const end = await a.page.evaluate(async () => {
    const r = await navigator.serviceWorker.register('sw.js');
    const w = r.installing ?? r.waiting ?? r.active;
    while (!['redundant', 'activated'].includes(w.state)) await new Promise((ok) => w.addEventListener('statechange', ok, { once: true }));
    return w.state;
  });
  assert.equal(end, 'redundant', 'page CSP as header must stop the worker');
  const noBlob = new Map(older);
  noBlob.set('index.html', Buffer.from(older.get('index.html').toString('utf8').replace("worker-src blob: 'self'", "worker-src 'self'")));
  const b = await visit(noBlob);
  await assert.rejects(appWorks(b.page), /blob worker/, 'worker-src without blob: must stop the Studio worker');
  return { headerCsp: 'worker not installed', workerSrcSelf: 'blob worker blocked' };
});

await browser.close();
await offline();
if (failures.length) { console.error(`webapp-check: ${failures.length} failed: ${failures.join(', ')}`); process.exit(1); }
console.log(`webapp-check: OK (${only.length} groups, ${currentTitle})`);
