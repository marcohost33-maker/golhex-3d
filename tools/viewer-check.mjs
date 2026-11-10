// Real-browser gate for the offline viewer (ROADMAP-#4/#6). Opens the pinned
// single-file build (tools/build-viewer.mjs) over file:// in headless Chromium
// (SwiftShader WebGL) and checks, fail-closed:
//   G1  build bytes = the pin in evidence/view/viewer-build.json
//   G2  the tick loop runs in a Web Worker (Blob URL under worker-src blob:)
//   G3  the instance buffers held by the THREE.InstancedMesh (= what is uploaded
//       to the GPU) are bit-identical to the Node evidence at ticks 0,1,10,100,1000
//   G4  no rebuild: mesh/geometry ids, instance count and GPU geometry count fixed
//   G5  the scene is actually drawn (non-background pixels, many colours)
//   G6  drag and zoom change the image; "Ansicht zuruecksetzen" restores it bit for bit
//   G7  "Zurueck (Tick 0)" restores the tick-0 frame bit for bit
//   G8  "Schliessen" frees the GPU geometry and removes the canvas
//   G9  zero CSP violations, page errors or console errors during the run
//   G10 the CSP is live, not decorative: an injected <style>, <script> and a
//       network request are each blocked and reported (negative probes)
//   N1  negative control: one flipped matrix bit changes the frame hash
// Screenshots for the visual gate (Marco) go to evidence/view/*.png.
//
// Not part of `npm run ci` (needs a Chromium build for the pinned playwright).
//   node tools/build-viewer.mjs && node tools/viewer-check.mjs [--write]
import { chromium } from 'playwright';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const OUT = 'evidence/view/viewer-browser-chromium.json';
const load = (path) => import(pathToFileURL(join(root, path)).href);
const { instanceFrameHash } = await load('dist/src/object/instance-evidence.js');
const pin = JSON.parse(readFileSync(join(root, 'evidence/view/viewer-build.json'), 'utf8'));
const evidence = JSON.parse(readFileSync(join(root, 'evidence/object/instances-number-field-12x12.json'), 'utf8'));
const htmlPath = join(root, pin.file);
const html = readFileSync(htmlPath);
const failures = [];
const gate = (id, ok, detail) => { if (!ok) failures.push(`${id}: ${detail}`); return ok; };

gate('G1', createHash('sha256').update(html).digest('hex') === pin.sha256, 'built HTML differs from the pin; run tools/build-viewer.mjs first');

const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1000, height: 700 }, deviceScaleFactor: 2 });
  const problems = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e}`));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => window.__csp.push({ directive: e.effectiveDirective, blocked: e.blockedURI }));
  });
  await page.goto(pathToFileURL(htmlPath).href);
  await page.waitForFunction(() => window.golhexViewer !== undefined);
  await page.evaluate(() => window.golhexViewer.ready());

  const snap = () => page.evaluate(() => window.golhexViewer.snapshot());
  // Pixels of the WebGL canvas (preserveDrawingBuffer) -> SHA-256 + coverage stats.
  const image = () => page.evaluate(async () => {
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
    return { sha256: Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join(''), foreground: fg / (data.length / 4), colours: colours.size, width: c.width, height: c.height };
  });
  const frameHash = (s) => instanceFrameHash({ matrices: Float32Array.from(s.matrices), colors: Float32Array.from(s.colors) }, s.count);

  // G2-G4: checkpoints against the Node evidence.
  const first = await snap();
  gate('G2', first.mode === 'worker', `tick loop ran on ${first.mode}`);
  const checkpoints = [];
  let s = first;
  for (const expected of evidence.checkpoints) {
    if (expected.tick > s.tick) {
      await page.evaluate((n) => window.golhexViewer.advance(n), expected.tick - s.tick);
      s = await snap();
    }
    const hash = frameHash(s);
    checkpoints.push({ tick: s.tick, frameHash: hash, matchesNodeEvidence: s.tick === expected.tick && hash === expected.frameHash });
    gate('G4', s.meshId === first.meshId && s.geometryId === first.geometryId && s.count === 144 && s.memory.geometries === first.memory.geometries,
      `rebuild detected at tick ${s.tick}`);
    if (s.tick === 100) await page.screenshot({ path: join(root, 'evidence/view/viewer-tick100.png') });
  }
  gate('G3', checkpoints.every((c) => c.matchesNodeEvidence), 'GPU-side instance buffers differ from the Node evidence');

  // G7 first (back to tick 0), so the image gates run on the tick-0 home view.
  await page.evaluate(() => window.golhexViewer.back());
  const back = await snap();
  const backHash = frameHash(back);
  gate('G7', back.tick === 0 && backHash === evidence.checkpoints[0].frameHash, 'back did not restore the tick-0 frame');
  await page.click('button[data-action=reset]');
  const home = await image();
  await page.screenshot({ path: join(root, 'evidence/view/viewer-home-tick0.png') });
  gate('G5', home.foreground > 0.05 && home.colours > 50, `scene not drawn (foreground ${home.foreground}, colours ${home.colours})`);

  // G6: drag, zoom, reset.
  const box = await page.locator('.stage canvas').boundingBox();
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 140, cy + 30, { steps: 8 });
  await page.mouse.up();
  const dragged = await image();
  await page.mouse.wheel(0, -400);
  await page.waitForTimeout(50);
  const zoomed = await image();
  await page.click('button[data-action=reset]');
  const restored = await image();
  const interactions = {
    dragChangedImage: dragged.sha256 !== home.sha256,
    zoomChangedImage: zoomed.sha256 !== dragged.sha256,
    resetRestoredImage: restored.sha256 === home.sha256,
  };
  gate('G6', Object.values(interactions).every(Boolean), JSON.stringify(interactions));

  // G9 before the deliberate probes.
  const violationsDuringRun = await page.evaluate(() => window.__csp.slice());
  gate('G9', violationsDuringRun.length === 0 && problems.length === 0, JSON.stringify({ violationsDuringRun, problems }));

  // G10: the policy is enforced (each probe must be blocked AND reported).
  const probes = await page.evaluate(async () => {
    const before = window.__csp.length;
    const style = document.createElement('style');
    style.textContent = 'body{border-top:7px solid rgb(255,0,0)}';
    document.head.append(style);
    const script = document.createElement('script');
    script.textContent = 'window.__injected = 1';
    document.body.append(script);
    let network = 'allowed';
    try { await fetch('https://example.com/'); } catch { network = 'blocked'; }
    await new Promise((ok) => setTimeout(ok, 50));
    const reported = window.__csp.slice(before).map((v) => v.directive);
    return {
      inlineStyleApplied: getComputedStyle(document.body).borderTopWidth === '7px',
      inlineScriptRan: window.__injected === 1,
      network,
      reported,
    };
  });
  gate('G10', !probes.inlineStyleApplied && !probes.inlineScriptRan && probes.network === 'blocked'
    && probes.reported.includes('style-src-elem') && probes.reported.includes('script-src-elem') && probes.reported.includes('connect-src'),
  JSON.stringify(probes));

  // G8: close.
  await page.click('button[data-action=close]');
  const closed = await snap();
  const canvasGone = await page.evaluate(() => document.querySelector('canvas') === null);
  gate('G8', closed.closed && closed.memory.geometries === 0 && canvasGone, JSON.stringify({ closed: closed.closed, memory: closed.memory, canvasGone }));

  // N1: negative control on the hash comparison itself.
  const tampered = Float32Array.from(s.matrices);
  new Uint32Array(tampered.buffer)[5] ^= 1;
  const negativeControl = {
    mutation: 'flip bit 0 of matrices[5] at the last checkpoint',
    detected: instanceFrameHash({ matrices: tampered, colors: Float32Array.from(s.colors) }, s.count) !== evidence.checkpoints.at(-1).frameHash,
  };
  gate('N1', negativeControl.detected, 'a flipped bit was not detected');

  const result = {
    schema: 'golhex-viewer-browser-gate-v1',
    browser: `chromium ${browser.version()} (SwiftShader WebGL, headless)`,
    build: { sha256: pin.sha256, csp: pin.csp },
    mode: first.mode,
    checkpoints,
    noRebuild: { meshId: 'constant', geometryId: 'constant', count: 144, gpuGeometries: first.memory.geometries },
    backToTick0: { tick: back.tick, frameHash: backHash },
    interactions,
    cspViolationsDuringRun: violationsDuringRun.length,
    cspProbes: probes,
    closed: { closed: closed.closed, gpuGeometries: closed.memory.geometries, canvasRemoved: canvasGone },
    negativeControl,
    screenshots: ['evidence/view/viewer-home-tick0.png', 'evidence/view/viewer-tick100.png'],
    claimBoundary: 'One Chromium build with SwiftShader WebGL. Bit identity covers the instance buffers handed to WebGL, not rasterised pixels (GPU-dependent). Pixel hashes are compared only within one run; the look itself is the visual gate (Marco). Not a cross-engine claim (ROADMAP-#14).',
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
