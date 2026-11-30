// Real-browser gate for the ROADMAP-#6 worker entry (src/worker/tick-worker.ts):
// serves the compiled dist/ over HTTP, runs the tick loop inside a module Web
// Worker in headless Chromium, ships the frames back and hashes them in Node
// with the same functions as the committed evidence. Every checkpoint must be
// bit-identical to evidence/object/instances-number-field-12x12.json.
//
// Not part of `npm run ci` (needs a Chromium build for the pinned playwright
// devDependency). Usage:
//   npm run build && node tools/browser-worker-check.mjs [--write]
// Without --write the committed browser evidence is checked (hashes only; the
// browser version is recorded but not compared, it changes with the host).
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
// Optional local override: GOLHEX_CHROMIUM=/path/to/chrome runs the gate with another Chromium
// build (e.g. a preinstalled one when the pinned Playwright's own browser cannot be downloaded).
// CI leaves it unset and uses the browser installed for the pinned Playwright version.
const chromiumOverride = () => (process.env.GOLHEX_CHROMIUM ? { executablePath: process.env.GOLHEX_CHROMIUM } : {});

// fileURLToPath, not URL.pathname: the latter yields '/C:/...' on Windows (Issue #39 F4).
const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const OUT = 'evidence/object/browser-worker-chromium.json';
const INSTANCE_EVIDENCE = 'evidence/object/instances-number-field-12x12.json';

const load = (path) => import(pathToFileURL(join(root, path)).href);
const { referenceTickInit, instanceFrameHash, INSTANCE_CHECKPOINTS } = await load('dist/src/object/instance-evidence.js');
const { fvmStateHash } = await load('dist/src/replay/event-log.js');
const { TICK_PROTOCOL } = await load('dist/src/worker/tick-engine.js');

const TYPES = { '.js': 'text/javascript', '.html': 'text/html', '.map': 'application/json' };
const PAGE = '<!doctype html><meta charset="utf-8"><title>tick worker gate</title>';
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path === '/') { res.writeHead(200, { 'content-type': 'text/html' }).end(PAGE); return; }
  const file = normalize(join(root, path));
  if (!file.startsWith(join(root, 'dist') + sep) || !existsSync(file)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${server.address().port}`;

let browser;
try {
  const { chromium } = require('playwright');
  browser = await chromium.launch({ ...chromiumOverride() });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}/`);
  const init = referenceTickInit();
  const frames = await page.evaluate(async ({ protocol, init, checkpoints }) => {
    const worker = new Worker('/dist/src/worker/tick-worker.js', { type: 'module' });
    const replies = [];
    let wake = null;
    worker.onmessage = (event) => { replies.push(event.data); if (wake) { const w = wake; wake = null; w(); } };
    worker.onerror = (event) => { replies.push({ type: 'error', message: `worker error: ${event.message}` }); if (wake) wake(); };
    const next = async () => { while (replies.length === 0) await new Promise((ok) => { wake = ok; }); return replies.shift(); };
    const heights = Float64Array.from(init.heights);
    worker.postMessage({ type: 'init', protocol, id: 0, init: { ...init, heights } }, [heights.buffer]);
    const out = [];
    let reply = await next();
    let tick = 0;
    for (const target of checkpoints) {
      if (target > tick) {
        worker.postMessage({ type: 'advance', protocol, id: target, steps: target - tick });
        reply = await next();
      }
      if (reply.type !== 'frame') return { error: reply.message };
      tick = reply.tick;
      out.push({
        tick: reply.tick,
        transferredInit: heights.byteLength === 0,
        field: Array.from(reply.field), matrices: Array.from(reply.matrices), colors: Array.from(reply.colors),
      });
    }
    worker.terminate();
    return { frames: out };
  }, { protocol: TICK_PROTOCOL, init: { ...init, heights: Array.from(init.heights) }, checkpoints: [...INSTANCE_CHECKPOINTS] });
  if (frames.error || errors.length) throw new Error(`browser run failed: ${frames.error ?? ''} ${errors.join('; ')}`);

  const shape = { width: init.width, height: init.height, depth: 1 };
  const expected = JSON.parse(readFileSync(join(root, INSTANCE_EVIDENCE), 'utf8')).checkpoints;
  const checkpoints = frames.frames.map((f, k) => {
    const frame = { matrices: Float32Array.from(f.matrices), colors: Float32Array.from(f.colors) };
    const stateHash = fvmStateHash(Float64Array.from(f.field), shape);
    const frameHash = instanceFrameHash(frame, shape.width * shape.height);
    return { tick: f.tick, stateHash, frameHash, matchesNodeEvidence: stateHash === expected[k].stateHash && frameHash === expected[k].frameHash && f.tick === expected[k].tick };
  });
  // Negative control (Issue #39 F4: described in #38, now executed every run):
  // one flipped matrix bit in the browser frame of the last checkpoint must
  // change its frame hash, otherwise the comparison above proves nothing.
  const last = frames.frames.at(-1);
  const tampered = Float32Array.from(last.matrices);
  new Uint32Array(tampered.buffer)[5] ^= 1; // instance 0, height element, lowest mantissa bit
  const tamperedHash = instanceFrameHash({ matrices: tampered, colors: Float32Array.from(last.colors) }, shape.width * shape.height);
  const negativeControl = { mutation: 'flip bit 0 of matrices[5] at the last checkpoint', detected: tamperedHash !== expected.at(-1).frameHash };
  if (!negativeControl.detected) throw new Error('negative control failed: a flipped bit was not detected');
  const result = {
    schema: 'golhex-browser-worker-gate-v1',
    protocol: TICK_PROTOCOL,
    browser: `chromium ${browser.version()}`,
    entry: 'dist/src/worker/tick-worker.js (module Web Worker, served over HTTP)',
    initHeightsTransferred: frames.frames[0].transferredInit,
    checkpoints,
    allMatchNodeEvidence: checkpoints.every((c) => c.matchesNodeEvidence),
    negativeControl,
    claimBoundary: 'One Chromium build vs Node, both V8: proves the browser entry works and matches bit for bit here. Not a cross-engine (Firefox/Safari) R3 claim (ROADMAP-#14).',
  };
  if (!result.allMatchNodeEvidence || !result.initHeightsTransferred) {
    console.error(JSON.stringify(result, null, 2));
    throw new Error('browser worker frames differ from the Node evidence');
  }
  if (process.argv.includes('--write')) {
    writeFileSync(join(root, OUT), `${JSON.stringify(result, null, 2)}\n`);
    console.log(`wrote ${OUT} (${result.browser}, ${checkpoints.length} checkpoints bit-identical)`);
  } else {
    const committed = JSON.parse(readFileSync(join(root, OUT), 'utf8'));
    const same = JSON.stringify(committed.checkpoints) === JSON.stringify(result.checkpoints);
    console.log(same ? `${OUT}: reproduced on ${result.browser}` : `${OUT}: DRIFTED`);
    process.exitCode = same ? 0 : 1;
  }
} finally {
  await browser?.close();
  server.close();
}
