// Real-browser gate for the offline viewer (ROADMAP-#4/#6). Opens the pinned
// single-file build (tools/build-viewer.mjs) over file:// in headless Chromium
// (SwiftShader WebGL) and checks, fail-closed:
//   G1  build bytes = the pin in evidence/view/viewer-build.json
//   G2  the tick loop runs in a Web Worker (Blob URL under worker-src blob: + Trusted Types)
//   G3  at ticks 0,1,10,100,1000 BOTH the mesh's CPU arrays AND the bytes read back
//       from the GPU instance buffers (WebGL2 getBufferSubData) equal the Node evidence
//   G4  no rebuild: mesh/geometry ids, instance count and GPU geometry count fixed
//   G5  the scene is actually drawn (non-background pixels, many colours)
//   G6  drag and zoom change the image; "Ansicht zurücksetzen" restores it bit for bit
//   G7  "Zurück (Tick 0)" restores the tick-0 frame bit for bit
//   G8  "Schliessen" frees the GPU geometry, removes the canvas, settles pending requests
//   G9  zero CSP/Trusted-Types violations, page errors or console errors during the run
//   G10 the CSP is live: injected <style>, <script>, fetch, a string script URL and a
//       foreign Trusted Types policy are each blocked and reported (negative probes)
//   G11 WebGL context loss + restore: the viewer redraws and the GPU buffers again
//       hold the current frame
//   G12 a worker that is constructed but fails to load (async error) falls back to
//       the main thread with bit-identical frames
//   G13 phone width (390 px, touch, dark scheme): no horizontal scroll, every button
//       inside the viewport with a target >= 24x24 px (WCAG 2.2 SC 2.5.8), scene drawn
//       on a dark background
//   G14 axe-core (WCAG 2.0/2.1 A+AA rules): no serious or critical violation
//   G15 fullscreen on a user gesture (whole viewer incl. buttons), exit restores the layout bit for bit
//   G16 page lifecycle: hidden pauses, visible resumes (event SIMULATED: headless tabs stay visible)
//   G18 a worker error after the first reply fails closed: later requests reject at once,
//       simulation controls disabled, view controls kept, nothing left pending
//   G17 safe area: with CDP-emulated notch insets the content clears them (viewport-fit=cover + env())
//   N1  negative control: one flipped matrix bit changes the frame hash
// Screenshots for the visual gate (Marco) go to evidence/view/*.png.
//
// Not part of `npm run ci` (needs a Chromium build for the pinned playwright).
//   node tools/build-viewer.mjs && node tools/viewer-check.mjs [--write]
import { chromium } from 'playwright';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
// Optional local override: GOLHEX_CHROMIUM=/path/to/chrome runs the gate with another Chromium
// build (e.g. a preinstalled one when the pinned Playwright's own browser cannot be downloaded).
// CI leaves it unset and uses the browser installed for the pinned Playwright version.
const chromiumOverride = () => (process.env.GOLHEX_CHROMIUM ? { executablePath: process.env.GOLHEX_CHROMIUM } : {});

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const OUT = 'evidence/view/viewer-browser-chromium.json';
// Playwright polls waitForFunction on requestAnimationFrame by default (types.d.ts: "Defaults to
// `raf`"). The runner's Chrome Headless Shell intermittently delivers no frames, which made the
// game gate time out on a condition that already held (CI run 46081858277, fixed in #47). Every
// wait here checks viewer state set by worker messages or input handlers, so it polls on an interval.
const POLL_MS = 50;
const load = (path) => import(pathToFileURL(join(root, path)).href);
const { instanceFrameHash } = await load('dist/src/object/instance-evidence.js');
const pin = JSON.parse(readFileSync(join(root, 'evidence/view/viewer-build.json'), 'utf8'));
const evidence = JSON.parse(readFileSync(join(root, 'evidence/object/instances-number-field-12x12.json'), 'utf8'));
const axeSource = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const axeVersion = JSON.parse(readFileSync(join(root, 'node_modules/axe-core/package.json'), 'utf8')).version;
const htmlPath = join(root, pin.file);
const htmlUrl = pathToFileURL(htmlPath).href;
const CELLS = 144;
const failures = [];
const gate = (id, ok, detail) => { if (!ok) failures.push(`${id}: ${detail}`); return ok; };

gate('G1', createHash('sha256').update(readFileSync(htmlPath)).digest('hex') === pin.sha256, 'built HTML differs from the pin; run tools/build-viewer.mjs first');

// Runs before any page script: records CSP/TT violations, and remembers which
// WebGL2 buffers received the instance matrices (16*144 floats) and colours
// (3*144 floats) so the gate can read the GPU copies back.
function instrument({ matrixLength, colorLength, failWorkerLoad, captureWorker }) {
  window.__csp = [];
  document.addEventListener('securitypolicyviolation', (e) => window.__csp.push({ directive: e.effectiveDirective, blocked: e.blockedURI }));
  window.__glBuffers = {};
  const proto = WebGL2RenderingContext.prototype;
  const bufferData = proto.bufferData;
  proto.bufferData = function (target, data, ...rest) {
    if (target === this.ARRAY_BUFFER && data instanceof Float32Array && (data.length === matrixLength || data.length === colorLength)) {
      window.__gl = this;
      window.__glBuffers[data.length] = this.getParameter(this.ARRAY_BUFFER_BINDING);
    }
    return bufferData.call(this, target, data, ...rest);
  };
  window.__gpuRead = (length) => {
    const gl = window.__gl;
    const buffer = window.__glBuffers[length];
    if (!gl || !buffer || gl.isContextLost()) return null;
    const previous = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
    const out = new Float32Array(length);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.getBufferSubData(gl.ARRAY_BUFFER, 0, out);
    gl.bindBuffer(gl.ARRAY_BUFFER, previous);
    return Array.from(out);
  };
  if (captureWorker) {
    // Keeps a handle on the viewer's worker so the gate can crash it after its first reply (G18).
    const RealWorker = window.Worker;
    window.Worker = class extends RealWorker {
      constructor(url, options) { super(url, options); window.__worker = this; }
    };
  }
  if (failWorkerLoad) {
    // Simulates a worker that is constructed but whose script fails to load:
    // the real worker is stopped and an async 'error' event is delivered.
    const RealWorker = window.Worker;
    window.Worker = class extends RealWorker {
      constructor(url, options) {
        super(url, options);
        this.terminate();
        setTimeout(() => this.dispatchEvent(new ErrorEvent('error', { message: 'simulated load failure' })), 0);
      }
    };
  }
}

async function openViewer(browser, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1000, height: 700 }, deviceScaleFactor: 2, ...options.context });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e}`));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  await page.addInitScript(instrument, { matrixLength: CELLS * 16, colorLength: CELLS * 3, failWorkerLoad: Boolean(options.failWorkerLoad), captureWorker: Boolean(options.captureWorker) });
  if (options.safeAreaInsets) {
    // Experimental CDP override of env(safe-area-inset-*) (Emulation domain); the page opts in with viewport-fit=cover.
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: options.safeAreaInsets });
  }
  await page.goto(htmlUrl);
  page.setDefaultTimeout(30000);
  await page.waitForFunction(() => window.golhexViewer !== undefined, undefined, { polling: POLL_MS });
  // A gate must fail, never hang: the first frame has to arrive within 20 s.
  const ready = await page.evaluate(() => Promise.race([
    window.golhexViewer.ready().then(() => 'ok', (e) => `rejected: ${e.message}`),
    new Promise((ok) => setTimeout(() => ok('timeout: no first frame within 20 s'), 20000)),
  ]));
  if (ready !== 'ok') throw new Error(`viewer did not start (${options.failWorkerLoad ? 'G12' : 'G2'}): ${ready}`);
  return { context, page, problems };
}

const snap = (page) => page.evaluate(() => window.golhexViewer.snapshot());
const gpu = (page) => page.evaluate(([m, c]) => ({ matrices: window.__gpuRead(m), colors: window.__gpuRead(c) }), [CELLS * 16, CELLS * 3]);
const frameHash = (f) => (f.matrices && f.colors ? instanceFrameHash({ matrices: Float32Array.from(f.matrices), colors: Float32Array.from(f.colors) }, CELLS) : null);
// Pixels of the WebGL canvas (preserveDrawingBuffer) -> SHA-256 + coverage stats.
const image = (page) => page.evaluate(async () => {
  const gl = document.querySelector('.stage canvas');
  const c = document.createElement('canvas');
  c.width = gl.width; c.height = gl.height;
  const ctx = c.getContext('2d');
  ctx.drawImage(gl, 0, 0);
  const data = ctx.getImageData(0, 0, c.width, c.height).data;
  const bg = [data[0], data[1], data[2]];
  let fg = 0;
  const colours = new Set();
  for (let i = 0; i < data.length; i += 4) {
    if (Math.abs(data[i] - bg[0]) + Math.abs(data[i + 1] - bg[1]) + Math.abs(data[i + 2] - bg[2]) > 12) fg += 1;
    colours.add((data[i] >> 3) << 10 | (data[i + 1] >> 3) << 5 | (data[i + 2] >> 3));
  }
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return { sha256: Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join(''), foreground: fg / (data.length / 4), colours: colours.size, background: bg };
});
const cameraMoved = (page, before) => page.waitForFunction((b) => {
  const c = window.golhexViewer.snapshot().camera;
  return c.some((v, i) => v !== b[i]);
}, before, { timeout: 5000, polling: POLL_MS });

const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'], ...chromiumOverride() });
try {
  // ---------------------------------------------------------------- main run
  const { page, problems } = await openViewer(browser);
  const first = await snap(page);
  gate('G2', first.mode === 'worker', `tick loop ran on ${first.mode} (${first.modeNote})`);
  const checkpoints = [];
  let s = first;
  for (const expected of evidence.checkpoints) {
    if (expected.tick > s.tick) {
      await page.evaluate((n) => window.golhexViewer.advance(n), expected.tick - s.tick);
      s = await snap(page);
    }
    const cpu = frameHash(s);
    const onGpu = frameHash(await gpu(page));
    checkpoints.push({ tick: s.tick, frameHash: cpu, gpuReadback: onGpu === cpu, matchesNodeEvidence: s.tick === expected.tick && cpu === expected.frameHash && onGpu === expected.frameHash });
    gate('G4', s.meshId === first.meshId && s.geometryId === first.geometryId && s.count === CELLS && s.memory.geometries === first.memory.geometries,
      `rebuild detected at tick ${s.tick}`);
    if (s.tick === 100) await page.screenshot({ path: join(root, 'evidence/view/viewer-tick100.png') });
  }
  gate('G3', checkpoints.every((c) => c.matchesNodeEvidence), `CPU or GPU instance buffers differ from the Node evidence: ${JSON.stringify(checkpoints)}`);

  // G7 first (back to tick 0), so the image gates run on the tick-0 home view.
  await page.click('button[data-action=back]');
  await page.waitForFunction(() => window.golhexViewer.snapshot().tick === 0 && window.golhexViewer.snapshot().pending === 0, undefined, { polling: POLL_MS });
  const back = await snap(page);
  const backHash = frameHash(back);
  gate('G7', back.tick === 0 && backHash === evidence.checkpoints[0].frameHash && frameHash(await gpu(page)) === backHash, 'back did not restore the tick-0 frame');
  await page.click('button[data-action=reset]');
  const home = await image(page);
  await page.screenshot({ path: join(root, 'evidence/view/viewer-home-tick0.png') });
  gate('G5', home.foreground > 0.05 && home.colours > 50, `scene not drawn (foreground ${home.foreground}, colours ${home.colours})`);

  // G6: drag, zoom, reset (waits on the camera, not on a timer).
  const box = await page.locator('.stage canvas').boundingBox();
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  let camera = (await snap(page)).camera;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 140, cy + 30, { steps: 8 });
  await page.mouse.up();
  await cameraMoved(page, camera);
  const dragged = await image(page);
  camera = (await snap(page)).camera;
  await page.mouse.wheel(0, -400);
  await cameraMoved(page, camera);
  const zoomed = await image(page);
  await page.click('button[data-action=reset]');
  const restored = await image(page);
  const interactions = {
    dragChangedImage: dragged.sha256 !== home.sha256,
    zoomChangedImage: zoomed.sha256 !== dragged.sha256,
    resetRestoredImage: restored.sha256 === home.sha256,
  };
  gate('G6', Object.values(interactions).every(Boolean), JSON.stringify(interactions));

  // G11: context loss and restore (WEBGL_lose_context), then redraw + GPU buffers.
  const contextRestore = await page.evaluate(async () => {
    const gl = window.__gl;
    const ext = gl.getExtension('WEBGL_lose_context');
    const canvas = document.querySelector('.stage canvas');
    const once = (type) => new Promise((ok) => canvas.addEventListener(type, ok, { once: true }));
    const lost = Promise.race([once('webglcontextlost'), new Promise((_, no) => setTimeout(() => no(new Error('no webglcontextlost within 10 s')), 10000))]);
    ext.loseContext();
    await lost;
    const duringLoss = window.golhexViewer.snapshot().contextLost;
    // restoreContext() is refused while the lost event is still being dispatched
    // (our await resumes in a microtask inside that dispatch): wait one task.
    await new Promise((ok) => setTimeout(ok, 0));
    const restoredEvent = Promise.race([once('webglcontextrestored'), new Promise((_, no) => setTimeout(() => no(new Error('no webglcontextrestored within 10 s')), 10000))]);
    ext.restoreContext();
    await restoredEvent;
    await new Promise((ok) => requestAnimationFrame(() => ok()));
    return { duringLoss, after: window.golhexViewer.snapshot().contextLost };
  });
  const afterRestore = await image(page);
  const gpuAfterRestore = frameHash(await gpu(page));
  Object.assign(contextRestore, {
    redrawn: afterRestore.sha256 === home.sha256,
    gpuBuffersHoldTick0: gpuAfterRestore === evidence.checkpoints[0].frameHash,
  });
  gate('G11', contextRestore.duringLoss === true && contextRestore.after === false && contextRestore.redrawn && contextRestore.gpuBuffersHoldTick0, JSON.stringify(contextRestore));

  // G15: fullscreen on a user gesture; leaving it restores the layout bit for bit.
  await page.click('button[data-action=fullscreen]');
  // Tolerant wait: a viewer that never reports fullscreen must fail G15 by name, not time out.
  // Waits for the browser state AND the viewer's reaction (aria-pressed is set by its
  // fullscreenchange handler). document.fullscreenElement flips before that event is handled, so
  // waiting for it alone sampled the gap once polling no longer ran inside rAF (Playwright 1.65.1).
  const fsReacted = (on) => page.waitForFunction((want) => (document.fullscreenElement !== null) === want
    && document.querySelector('button[data-action=fullscreen]')?.getAttribute('aria-pressed') === String(want), on, { timeout: 5000, polling: POLL_MS }).catch(() => undefined);
  await fsReacted(true);
  const fsState = await page.evaluate(() => {
    const canvas = document.querySelector('.stage canvas').getBoundingClientRect();
    const button = document.querySelector('button[data-action=fullscreen]');
    return { element: document.fullscreenElement?.id ?? null, ariaPressed: button.getAttribute('aria-pressed'), label: button.textContent,
      canvasWidthShare: canvas.width / window.innerWidth, buttonsVisible: [...document.querySelectorAll('button')].every((b) => b.hidden || document.fullscreenElement?.contains(b) === true) };
  });
  const fsImage = await image(page);
  // Leave fullscreen the way a user would (the button); if the controls are not inside the
  // fullscreen element the button is unreachable -- that IS the G15 finding, so leave via the API.
  if (fsState.buttonsVisible) await page.click('button[data-action=fullscreen]', { timeout: 5000 });
  else await page.evaluate(() => document.exitFullscreen().catch(() => undefined));
  await fsReacted(false);
  await page.click('button[data-action=reset]');
  const afterFullscreen = await image(page);
  const fullscreen = {
    entered: fsState.element === 'app', ariaPressed: fsState.ariaPressed === 'true', controlsInsideFullscreen: fsState.buttonsVisible,
    canvasFillsWidth: fsState.canvasWidthShare > 0.9, drawn: fsImage.foreground > 0.05, exitRestoresLayout: afterFullscreen.sha256 === home.sha256,
  };
  gate('G15', Object.values(fullscreen).every(Boolean), JSON.stringify({ ...fullscreen, fsState }));

  // G16: page lifecycle. Headless Chromium keeps background tabs 'visible', so the
  // visibilitychange event is SIMULATED here (document.visibilityState overridden); this
  // gates the viewer's handler, not the browser's own tab switching.
  const setVisibility = (state) => page.evaluate((v) => {
    if (v === null) delete document.visibilityState;
    else Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
  const settled = () => page.waitForFunction(() => window.golhexViewer.snapshot().pending === 0, undefined, { polling: POLL_MS });
  await page.click('button[data-action=play]');
  const playStart = (await snap(page)).tick;
  await page.waitForFunction((t) => window.golhexViewer.snapshot().tick > t + 2, playStart, { polling: POLL_MS });
  await setVisibility('hidden');
  await settled();
  const hiddenA = await snap(page);
  await page.waitForTimeout(400);
  const hiddenB = await snap(page);
  await setVisibility('visible');
  await page.waitForFunction((t) => window.golhexViewer.snapshot().tick > t + 2, hiddenB.tick, { polling: POLL_MS });
  const resumed = await snap(page);
  await setVisibility(null);
  await page.click('button[data-action=play]'); // pause again
  await settled();
  const lifecycle = {
    simulated: true,
    pausedWhenHidden: hiddenA.playing === false && hiddenA.pausedByVisibility === true,
    noTicksWhileHidden: hiddenB.tick === hiddenA.tick,
    resumedWhenVisible: resumed.playing === true && resumed.pausedByVisibility === false,
  };
  gate('G16', lifecycle.pausedWhenHidden && lifecycle.noTicksWhileHidden && lifecycle.resumedWhenVisible, JSON.stringify(lifecycle));
  await page.click('button[data-action=back]');
  await page.waitForFunction(() => window.golhexViewer.snapshot().tick === 0 && window.golhexViewer.snapshot().pending === 0, undefined, { polling: POLL_MS });

  // G14: axe-core inside the page (evaluate bypasses the page CSP by design; the
  // audit reads the DOM only). WCAG 2.0/2.1 A + AA rule tags.
  await page.evaluate(axeSource);
  const axe = await page.evaluate(async () => {
    const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
    return {
      violations: r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length })),
      passes: r.passes.length,
    };
  });
  const seriousA11y = axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  gate('G14', seriousA11y.length === 0, JSON.stringify(axe.violations));

  // G9 before the deliberate probes.
  const violationsDuringRun = await page.evaluate(() => window.__csp.slice());
  gate('G9', violationsDuringRun.length === 0 && problems.length === 0, JSON.stringify({ violationsDuringRun, problems }));

  // G10: the policy is enforced (each probe must be blocked AND reported).
  const probes = await page.evaluate(async () => {
    const before = window.__csp.length;
    const style = document.createElement('style');
    style.textContent = 'body{border-top:7px solid rgb(255,0,0)}';
    document.head.append(style);
    let inlineScript = 'blocked';
    try {
      const script = document.createElement('script');
      script.textContent = 'window.__injected = 1';
      document.body.append(script);
      if (window.__injected === 1) inlineScript = 'ran';
    } catch { inlineScript = 'blocked (trusted types)'; }
    let stringScriptUrl = 'allowed';
    try { document.createElement('script').src = 'data:text/javascript,window.__x=1'; } catch (e) { stringScriptUrl = `blocked: ${e.name}`; }
    let stringWorkerUrl = 'allowed';
    try { new Worker('data:text/javascript,1'); } catch (e) { stringWorkerUrl = `blocked: ${e.name}`; }
    let foreignPolicy = 'allowed';
    try { trustedTypes.createPolicy('evil', { createScriptURL: (u) => u }); } catch (e) { foreignPolicy = `blocked: ${e.name}`; }
    let network = 'allowed';
    try { await fetch('https://example.com/'); } catch { network = 'blocked'; }
    await new Promise((ok) => setTimeout(ok, 50));
    return {
      inlineStyleApplied: getComputedStyle(document.body).borderTopWidth === '7px',
      inlineScript,
      stringScriptUrl,
      stringWorkerUrl,
      foreignPolicy,
      network,
      reported: [...new Set(window.__csp.slice(before).map((v) => v.directive))].sort(),
    };
  });
  gate('G10', !probes.inlineStyleApplied && probes.inlineScript !== 'ran' && probes.network === 'blocked'
    && probes.stringScriptUrl.startsWith('blocked') && probes.stringWorkerUrl.startsWith('blocked') && probes.foreignPolicy.startsWith('blocked')
    && ['style-src-elem', 'connect-src', 'require-trusted-types-for', 'trusted-types'].every((d) => probes.reported.includes(d)),
  JSON.stringify(probes));

  // G8: close settles everything.
  const pendingAdvance = page.evaluate(() => window.golhexViewer.advance(5000).then(() => 'resolved', (e) => `rejected: ${e.message}`));
  await page.click('button[data-action=close]');
  const closed = await snap(page);
  const pendingOutcome = await pendingAdvance;
  const canvasGone = await page.evaluate(() => document.querySelector('canvas') === null);
  const closeResult = { closed: closed.closed, gpuGeometries: closed.memory.geometries, canvasRemoved: canvasGone, pendingRequest: pendingOutcome.startsWith('rejected') || pendingOutcome === 'resolved' ? 'settled' : pendingOutcome };
  gate('G8', closeResult.closed && closeResult.gpuGeometries === 0 && canvasGone && closeResult.pendingRequest === 'settled', JSON.stringify(closeResult));
  await page.context().close();

  // ---------------------------------------------------------------- G12 async worker failure
  const fb = await openViewer(browser, { failWorkerLoad: true });
  const fbFirst = await snap(fb.page);
  await fb.page.evaluate(() => window.golhexViewer.advance(10));
  const fbTen = await snap(fb.page);
  const fallback = {
    mode: fbFirst.mode,
    note: fbFirst.modeNote,
    tick0: frameHash(fbFirst) === evidence.checkpoints[0].frameHash,
    tick10: fbTen.tick === 10 && frameHash(fbTen) === evidence.checkpoints[2].frameHash,
    errors: fb.problems.length,
  };
  gate('G12', fallback.mode === 'main-thread' && /simulated load failure/.test(fallback.note) && fallback.tick0 && fallback.tick10 && fallback.errors === 0, JSON.stringify(fallback));
  await fb.context.close();

  // ---------------------------------------------------------------- G18 worker crash after first reply
  // Codex review of #40: a fatal worker error after the first frame must fail closed.
  const crash = await openViewer(browser, { captureWorker: true });
  await crash.page.evaluate(() => window.golhexViewer.advance(3));
  const crashResult = await crash.page.evaluate(async () => {
    window.__worker.dispatchEvent(new ErrorEvent('error', { message: 'simulated crash' }));
    const outcome = await Promise.race([
      window.golhexViewer.advance(1).then(() => 'resolved', (e) => `rejected: ${e.message}`),
      new Promise((ok) => setTimeout(() => ok('hung (no settle within 1 s)'), 1000)),
    ]);
    const s = window.golhexViewer.snapshot();
    const disabled = (a) => document.querySelector(`button[data-action=${a}]`).disabled;
    return {
      reported: /simulated crash/.test(s.lastError ?? '') && s.portFailed !== null,
      laterRequestRejected: outcome.startsWith('rejected'),
      outcome,
      nothingPending: s.pending === 0,
      simulationControlsDisabled: disabled('play') && disabled('step') && disabled('back'),
      viewControlsEnabled: !disabled('reset') && !disabled('close'),
      tickKept: s.tick === 3,
    };
  });
  gate('G18', crashResult.reported && crashResult.laterRequestRejected && crashResult.nothingPending
    && crashResult.simulationControlsDisabled && crashResult.viewControlsEnabled && crashResult.tickKept, JSON.stringify(crashResult));
  await crash.context.close();

  // ---------------------------------------------------------------- G13 phone, touch, dark
  const INSETS = { top: 47, right: 0, bottom: 34, left: 0 }; // notch phone in portrait
  const phone = await openViewer(browser, { safeAreaInsets: INSETS, context: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: 'dark' } });
  const layout = await phone.page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const buttons = [...document.querySelectorAll('button')].map((b) => b.getBoundingClientRect());
    return {
      viewport: vw,
      horizontalScroll: document.documentElement.scrollWidth > vw,
      buttonsInside: buttons.every((r) => r.left >= 0 && r.right <= vw),
      minTarget: Math.min(...buttons.map((r) => Math.min(r.width, r.height))),
    };
  });
  const phoneImage = await phone.page.evaluate(() => 0).then(() => image(phone.page));
  await phone.page.screenshot({ path: join(root, 'evidence/view/viewer-phone-dark.png') });
  const bgLuma = (0.2126 * phoneImage.background[0] + 0.7152 * phoneImage.background[1] + 0.0722 * phoneImage.background[2]) / 255;
  const phoneResult = { ...layout, foreground: phoneImage.foreground > 0.05, darkBackground: bgLuma < 0.15, errors: phone.problems.length };
  const phoneViolations = await phone.page.evaluate(() => window.__csp.length);
  // G17: safe area (viewport-fit=cover + env(safe-area-inset-*)): content clears the notch and the home indicator.
  const safeArea = await phone.page.evaluate((insets) => {
    const app = getComputedStyle(document.getElementById('app'));
    const tops = [...document.querySelectorAll('button')].filter((b) => !b.hidden).map((b) => b.getBoundingClientRect().top);
    window.scrollTo(0, document.documentElement.scrollHeight); // measure at the end of the page
    const last = document.getElementById('app').lastElementChild.previousElementSibling.getBoundingClientRect(); // build line (announcer is sr-only)
    const result = { paddingTop: app.paddingTop, paddingBottom: app.paddingBottom, firstButtonTop: Math.min(...tops),
      clearsTop: Math.min(...tops) >= insets.top, contentEndsAboveBottomInset: last.bottom <= window.innerHeight - insets.bottom + 0.5 };
    window.scrollTo(0, 0);
    return result;
  }, INSETS);
  gate('G17', safeArea.paddingTop === `${INSETS.top}px` && safeArea.paddingBottom === `${INSETS.bottom}px` && safeArea.clearsTop && safeArea.contentEndsAboveBottomInset, JSON.stringify(safeArea));
  gate('G13', !layout.horizontalScroll && layout.buttonsInside && layout.minTarget >= 24 && phoneResult.foreground && phoneResult.darkBackground && phoneResult.errors === 0 && phoneViolations === 0,
    JSON.stringify({ ...phoneResult, phoneViolations }));
  await phone.context.close();

  // ---------------------------------------------------------------- N1
  const tampered = Float32Array.from(s.matrices);
  new Uint32Array(tampered.buffer)[5] ^= 1;
  const negativeControl = {
    mutation: 'flip bit 0 of matrices[5] at the last checkpoint',
    detected: instanceFrameHash({ matrices: tampered, colors: Float32Array.from(s.colors) }, CELLS) !== evidence.checkpoints.at(-1).frameHash,
  };
  gate('N1', negativeControl.detected, 'a flipped bit was not detected');

  const result = {
    schema: 'golhex-viewer-browser-gate-v4',
    browser: `chromium ${browser.version()} (SwiftShader WebGL, headless)`,
    build: { sha256: pin.sha256, csp: pin.csp },
    mode: first.mode,
    checkpoints,
    noRebuild: { meshId: 'constant', geometryId: 'constant', count: CELLS, gpuGeometries: first.memory.geometries },
    backToTick0: { tick: back.tick, frameHash: backHash },
    interactions,
    contextRestore,
    fullscreen,
    lifecycle,
    workerLoadFailure: { mode: fallback.mode, tick0: fallback.tick0, tick10: fallback.tick10 },
    workerCrashAfterFirstReply: crashResult,
    safeArea: { insets: INSETS, paddingTop: safeArea.paddingTop, paddingBottom: safeArea.paddingBottom, clearsTop: safeArea.clearsTop, contentEndsAboveBottomInset: safeArea.contentEndsAboveBottomInset },
    phoneDark: { viewport: layout.viewport, horizontalScroll: layout.horizontalScroll, buttonsInside: layout.buttonsInside, minTargetAtLeast24: layout.minTarget >= 24, drawn: phoneResult.foreground, darkBackground: phoneResult.darkBackground },
    accessibility: { engine: `axe-core ${axeVersion}`, tags: 'wcag2a wcag2aa wcag21a wcag21aa', seriousOrCritical: seriousA11y.length, other: axe.violations.filter((v) => !seriousA11y.includes(v)) },
    cspViolationsDuringRun: violationsDuringRun.length,
    cspProbes: probes,
    closed: closeResult,
    negativeControl,
    screenshots: ['evidence/view/viewer-home-tick0.png', 'evidence/view/viewer-tick100.png', 'evidence/view/viewer-phone-dark.png'],
    claimBoundary: 'One Chromium build with SwiftShader WebGL. G3 compares the bytes read back from the WebGL instance buffers, not rasterised pixels (GPU-dependent); pixel hashes are compared only within one run. axe covers automatable WCAG rules only, not a manual audit. The look itself is the visual gate (Marco). Not a cross-engine claim (ROADMAP-#14).',
  };
  if (failures.length) {
    console.error(JSON.stringify(result, null, 2));
    throw new Error(`viewer gate failed:\n  ${failures.join('\n  ')}`);
  }
  // Compared on --check: everything except the host-dependent browser string.
  const stable = (r) => JSON.stringify({ ...r, browser: undefined });
  if (process.argv.includes('--write')) {
    writeFileSync(join(root, OUT), `${JSON.stringify(result, null, 2)}\n`);
    console.log(`wrote ${OUT}: all gates pass on ${result.browser}`);
  } else {
    const committed = JSON.parse(readFileSync(join(root, OUT), 'utf8'));
    const same = stable(committed) === stable(result);
    console.log(same ? `${OUT}: all gates pass, evidence reproduced on ${result.browser}` : `${OUT}: gates pass but evidence DRIFTED`);
    process.exitCode = same ? 0 : 1;
  }
} finally {
  await browser.close();
}
