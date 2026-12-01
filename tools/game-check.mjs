// Real-browser gate for the playable offline file (tools/build-game.mjs). Opens the pinned
// single file over file:// in headless Chromium (SwiftShader WebGL) and checks, fail-closed:
//   G1  built bytes = the pin in evidence/game/game-build.json
//   G2  the automaton runs in a Web Worker (Blob URL under worker-src blob: + Trusted Types)
//   G3  parity IN THE BROWSER: for all 32 evidenced profiles, the 24x24 play-scale start of the
//       v3 Golden Vector is loaded and advanced tick by tick; after EVERY tick the canonical state
//       hash equals HexGol's production stepLife (64 ticks x 32 profiles)
//   G4  a mouse click on a cell toggles exactly that cell (several cells, on and off again)
//   G5  a touch tap toggles a cell (touch context)
//   G6  "Malen" + drag sets a stroke of cells
//   G7  keyboard: arrows move the cell cursor, Enter toggles, N steps, Space starts/pauses
//   G8  Zufall / Leeren / Regel / Rand / Grösse change the state as labelled
//   G9  height mode: 'Alter' gives several column heights for different ages, 'Zustand' one
//   G10 FVM mode: diffusion advances; back to Spiel restores the board untouched
//   G11 zero CSP/Trusted-Types violations, page errors or console errors in the main run;
//       the CSP is live: injected inline script and fetch are blocked and reported
//   G12 the scene is drawn (foreground share, colour count)
//   G13 phone 390 px, touch, dark: no horizontal scroll, every control inside the viewport
//       with a target >= 24x24 px (WCAG 2.2 SC 2.5.8), scene drawn on a dark background
//   G14 axe-core (WCAG 2.0/2.1 A+AA): no serious or critical violation (desktop and phone)
//   G15 prefers-reduced-motion: default tempo 2/s instead of 10/s, nothing auto-starts
//   G16 version visible: title, heading and footer carry v<package.json version>
//   N1  negative control: the same G3 comparison run against a NEIGHBOURING rule's vector
//       must mismatch (the parity check can fail), and one flipped cell changes the hash
// Mode "Wasser" (v0.2.0, HexGol stepWater as a layered volume, src/worker/water-engine.ts):
//   W1  water parity IN THE BROWSER, in the worker: both rows of the canonical HexGol water
//       contract (golhex-planar-water-golden-v1), every checkpoint: float32 bit patterns, state
//       hash and the contract's mass diagnostic
//   W2  slice parity in the browser: the seed stacked in 4 layers with layer exchange 1/8 keeps
//       EVERY layer on the producer checkpoints, and the game reports the layers as equal
//   WN1 negative controls: the torus seed under the edge row gives the contract's counterexample
//       hash (not the checkpoint); a stack with one emptied layer leaves the planar run
//   W3  exact mass audit in the browser: 300 audited steps of a random 24x24x4 volume, none
//       outside the rounding budget, and the status line says so
//   W4  a click on a cell fills it through every layer, a second click empties it
//   W5  "Malen" + drag fills a stroke; keyboard: arrows + Enter fill the cursor cell, N steps
//   W6  Rand / Schichten / Schichtausgleich / Szene / Zufall / Leeren change the state as labelled;
//       the dam scene stays layer-identical under layer exchange (no layer flux)
//   W7  mode switches keep both states: Spiel board untouched by the water run, water volume
//       kept when coming back; only the meshes and controls of the current mode are shown
//   W8  the water scene is drawn: exactly the cells at or above the display threshold have a
//       non-zero instance, and the picture has foreground
//   W9  phone 390 px, touch, dark, in water mode: a tap fills a cell, no horizontal scroll,
//       every shown control inside the viewport with a target >= 24x24 px
//   W10 the status line and the legend SAY what the engine reports (tick, amount, boundary,
//       layers, layer exchange, audit, layers equal or different), in every situation above
//   W11 late replies and requests in flight: a water frame arriving after a switch to Spiel
//       shows nothing of the water mode; an edit during a volume start or a scene change is
//       dropped; changing the scene stops a running simulation
//   W12 every water state the gate waited for was reached (no wait ran into its timeout)
// W10-W12 and the extensions of W4 (a click on a cell less than half full FILLS it, at least
// half full empties it), W5 (all four arrow keys) and W7 (back plate, floor, legends, cursor)
// close blind spots an independent second reading showed with mutants of game/app.ts (2026-11-27).
// Screenshots for the visual gate (Marco): evidence/game/*.png.
//   node tools/build-game.mjs && node tools/game-check.mjs [--write]
import { chromium } from 'playwright';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
// Optional local override: GOLHEX_CHROMIUM=/path/to/chrome runs the gate with another Chromium
// build (e.g. a preinstalled one when the pinned Playwright's own browser cannot be downloaded).
// CI leaves it unset and uses the browser installed for the pinned Playwright version.
const chromiumOverride = () => (process.env.GOLHEX_CHROMIUM ? { executablePath: process.env.GOLHEX_CHROMIUM } : {});

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const OUT = 'evidence/game/game-browser-chromium.json';
// Playwright polls waitForFunction on requestAnimationFrame by default. On the CI runner's
// Chrome Headless Shell rAF intermittently delivers no frames, so a condition that already held
// was never evaluated and G7 timed out although the cell had toggled (CI run 46081858277:
// announced "lebend", col = 1). The gates wait for automaton state delivered by worker messages,
// not for frames, so they poll on a fixed interval.
const POLL_MS = 50;
const pin = JSON.parse(readFileSync(join(root, 'evidence/game/game-build.json'), 'utf8'));
const axeSource = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const axeVersion = JSON.parse(readFileSync(join(root, 'node_modules/axe-core/package.json'), 'utf8')).version;
const htmlPath = join(root, pin.file);
const htmlUrl = pathToFileURL(htmlPath).href;
const WATER_DIR = join(root, 'contracts/golhex-planar-water-golden-v1');
const waterContracts = readdirSync(WATER_DIR).filter((f) => f.endsWith('.json')).sort().map((f) => JSON.parse(readFileSync(join(WATER_DIR, f), 'utf8')));
const waterProfileOf = (boundary) => `rval:water|odd-r|${boundary}|float32`;
const ONE_BITS = 0x3f800000; // binary32 bit pattern of 1
const V3 = join(root, 'contracts/golhex-planar-golden-v3');
const contracts = readdirSync(V3).filter((f) => f !== 'index.json').sort()
  .map((f) => JSON.parse(readFileSync(join(V3, f), 'utf8')));
const failures = [];
const results = {};
const gate = (id, ok, detail) => { results[id] = ok ? 'ok' : `FAIL: ${detail}`; if (!ok) failures.push(`${id}: ${detail}`); return ok; };
const sha = (t) => createHash('sha256').update(t, 'utf8').digest('hex');
const canonical = (s) => JSON.stringify({ tick: s.tick, col: s.col, age: s.age, ghost: new Array(s.col.length).fill(0) });
mkdirSync(join(root, 'evidence/game'), { recursive: true });

gate('G1', createHash('sha256').update(readFileSync(htmlPath)).digest('hex') === pin.sha256, 'built HTML differs from the pin; run tools/build-game.mjs first');

function instrument() {
  window.__csp = [];
  document.addEventListener('securitypolicyviolation', (e) => window.__csp.push({ directive: e.effectiveDirective, blocked: e.blockedURI }));
}

async function open(browser, context = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 800 }, deviceScaleFactor: 1, ...context });
  const page = await ctx.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e}`));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  await page.addInitScript(instrument);
  await page.goto(htmlUrl);
  page.setDefaultTimeout(30000);
  await page.waitForFunction(() => window.golhexGame !== undefined, undefined, { polling: POLL_MS });
  const ready = await page.evaluate(() => Promise.race([
    window.golhexGame.ready().then(() => 'ok', (e) => `rejected: ${e.message}`),
    new Promise((ok) => setTimeout(() => ok('timeout'), 20000)),
  ]));
  if (ready !== 'ok') throw new Error(`game did not start: ${ready}`);
  await page.waitForFunction(() => window.golhexGame.snapshot().population > 0, undefined, { polling: POLL_MS }); // initial random board arrived
  return { ctx, page, problems };
}

const snap = (page) => page.evaluate(() => window.golhexGame.snapshot());
const state = (page) => page.evaluate(() => window.golhexGame.state());
const image = (page) => page.evaluate(() => {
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
  return { foreground: fg / (data.length / 4), colours: colours.size, background: bg };
});
const waterState = (page) => page.evaluate(() => window.golhexGame.waterState());
/** The contract's state hash: uint32le(tick) || float32le cells (here from the bit patterns). */
const waterSha = (tick, bits) => {
  const buf = Buffer.alloc(4 + bits.length * 4);
  buf.writeUInt32LE(tick, 0);
  bits.forEach((b, i) => buf.writeUInt32LE(b, 4 + i * 4));
  return createHash('sha256').update(buf).digest('hex');
};
const loadWater = (page, profileId, rows, cols, layers, c, bits) =>
  page.evaluate(([p, r, co, l, ex, b]) => window.golhexGame.loadWater(p, r, co, l, ex, b), [profileId, rows, cols, layers, c, bits]);
const waitWater = (page, fn, arg) => page.waitForFunction(fn, arg, { timeout: 8000, polling: POLL_MS }).then(() => true, () => false);
/** Like waitWater, but a wait that runs into its timeout is recorded and fails W12 (no silent continue). */
const unmetWaits = [];
const mustWait = async (page, fn, arg) => {
  const ok = await waitWater(page, fn, arg);
  if (!ok) unmetWaits.push(fn.toString().replace(/\s+/g, ' ').slice(0, 140));
  return ok;
};
/** W10: what the status line and the legends show against the state the engine reports. */
const statusChecks = [];
const checkStatus = async (page, label) => {
  const [w, text, s] = [await waterState(page), await page.textContent('.status'), await snap(page)];
  const row = w.profileId.includes('|torus|') ? 'Torus' : 'Becken';
  const exchange = w.layerExchange === 0 ? '0' : `1/${Math.round(1 / w.layerExchange)}`;
  const expected = [
    `Tick ${w.tick}Wassermenge ${w.massFloat64.toFixed(3)}Wasser · ${row} · ${w.layers} ${w.layers === 1 ? 'Schicht' : 'Schichten'} · Ausgleich ${exchange}`,
    `Mengen-Audit: ${w.audit.steps} Schritte, ${w.audit.outsideBudget} ausserhalb des Rundungsbudgets`,
    ...(w.layers > 1 ? [` · Schichten ${w.layersIdentical ? 'gleich' : 'verschieden'}`] : []),
  ];
  const missing = expected.filter((e) => !text.includes(e));
  const spurious = w.layers === 1 && text.includes('Schichten ');
  statusChecks.push({ label, ok: missing.length === 0 && !spurious && s.waterLegendShown && !s.legendShown, missing, text });
};
/** Rendered controls only (the fields of the other mode are display:none). */
const shownControls = () => {
  const vw = document.documentElement.clientWidth;
  const controls = [...document.querySelectorAll('button, select, summary')].filter((e) => e.getClientRects().length > 0).map((e) => {
    const r = e.getBoundingClientRect();
    return { name: (e.dataset.action ?? e.textContent.trim()).slice(0, 20), w: r.width, h: r.height, left: r.left, right: r.right };
  });
  return { scrollW: document.documentElement.scrollWidth, vw, controls };
};
const liveOf = (play) => { const a = new Array(play.rows * play.cols).fill(0); for (const [r, c] of play.liveCoordinates) a[r * play.cols + c] = 1; return a; };
const waitCell = (page, i, v) => page.waitForFunction(([i, v]) => window.golhexGame.state()?.col[i] === v, [i, v], { timeout: 5000, polling: POLL_MS }).then(() => true, () => false);

/** Loads a play-scale start and compares every tick with `expected`; returns mismatching ticks. */
async function parityRun(page, profileId, play, expected) {
  await page.evaluate(([p, r, c, l]) => window.golhexGame.load(p, r, c, l), [profileId, play.rows, play.cols, liveOf(play)]);
  const bad = [];
  for (const exp of expected) {
    if (exp.tick > 0) await page.evaluate(() => window.golhexGame.advance(1));
    const s = await state(page);
    if (s.tick !== exp.tick || sha(canonical(s)) !== exp.sha256 || s.population !== exp.population) bad.push(exp.tick);
  }
  return bad;
}

const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'], ...chromiumOverride() });
const record = { schema: 'golhex-game-browser-gate-v1', version: pin.version, file: pin.file, sha256: pin.sha256 };
try {
  const { page, problems } = await open(browser);
  const s0 = await snap(page);
  gate('G2', s0.workerMode === 'worker', `mode ${s0.workerMode} (${s0.modeNote})`);
  gate('G15a', s0.tempo === 10 && s0.playing === false, `tempo ${s0.tempo}, playing ${s0.playing}`);
  const title = await page.title();
  const heading = await page.textContent('h1');
  const footer = await page.textContent('.build');
  gate('G16', title === `GolHex 3D v${pin.version}` && heading.includes(`v${pin.version}`) && footer.includes(`v${pin.version}`), `${title} | ${heading} | ${footer}`);
  await page.waitForTimeout(300);
  const img0 = await image(page);
  gate('G12', img0.foreground > 0.05 && img0.colours > 20, JSON.stringify(img0));
  await page.screenshot({ path: join(root, 'evidence/game/game-desktop.png') });

  // G3 parity in the browser, all profiles, every tick.
  const parity = [];
  for (const c of contracts) {
    const bad = await parityRun(page, c.profile, c.playScale, c.playScale.ticks);
    parity.push({ profile: c.profileId, ticks: c.playScale.ticks.length, mismatches: bad.length });
  }
  const parityBad = parity.filter((p) => p.mismatches > 0);
  gate('G3', parityBad.length === 0 && parity.length === 32, JSON.stringify(parityBad));
  record.parity = { profiles: parity.length, ticksPerProfile: 65, mismatching: parityBad };

  // N1: the same comparison against the neighbouring rule's expectation must fail.
  const a = contracts.find((c) => c.profileId === 'b2s34-oddr-torus');
  const b = contracts.find((c) => c.profileId === 'b2s35-oddr-torus');
  const crossed = await parityRun(page, b.profile, a.playScale, a.playScale.ticks);
  const flipped = await (async () => { const s = await state(page); const h = sha(canonical(s)); s.col[0] ^= 1; return h !== sha(canonical(s)); })();
  gate('N1', crossed.length > 0 && flipped, `crossed mismatches ${crossed.length}, flip detected ${flipped}`);
  record.negativeControl = { b2s35RunAgainstB2s34Vector: { firstMismatchTick: crossed[0] ?? null, mismatches: crossed.length }, flippedCellChangesHash: flipped };

  // G4 clicks on an empty board.
  const torus = contracts.find((c) => c.profileId === 'b2s34-oddr-torus').profile;
  await page.evaluate(([p]) => window.golhexGame.load(p, 24, 24, new Array(576).fill(0)), [torus]);
  await page.evaluate(() => window.golhexGame.advance(1)); // also lets the home view settle
  const targets = [12 * 24 + 12, 3 * 24 + 4, 20 * 24 + 18, 11 * 24 + 1, 0 * 24 + 23];
  let clicks = 0;
  const clickLog = [];
  for (const i of targets) {
    const p = await page.evaluate((i) => window.golhexGame.cellClientPoint(i), i);
    await page.mouse.click(p.x, p.y);
    const on = await waitCell(page, i, 1);
    const pop1 = (await state(page)).population;
    await page.mouse.click(p.x, p.y);
    const off = await waitCell(page, i, 0);
    if (on && off && pop1 === 1) clicks += 1;
    clickLog.push({ i, p, on, off, pop1 });
  }
  gate('G4', clicks === targets.length, `${clicks}/${targets.length} clicks toggled exactly their cell ${JSON.stringify(clickLog)}`);

  // G6 paint stroke along one row.
  await page.keyboard.press('m');
  const paintOn = (await snap(page)).paint;
  const row = 10;
  const pts = [];
  for (let c = 4; c <= 14; c += 1) pts.push(await page.evaluate((i) => window.golhexGame.cellClientPoint(i), row * 24 + c));
  await page.mouse.move(pts[0].x, pts[0].y);
  await page.mouse.down();
  for (const p of pts.slice(1)) await page.mouse.move(p.x, p.y, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  const painted = (await state(page)).col.slice(row * 24 + 4, row * 24 + 15).filter((v) => v === 1).length;
  await page.keyboard.press('m');
  gate('G6', paintOn && painted === 11 && (await snap(page)).paint === false, `paint ${paintOn}, painted ${painted}/11`);

  // G7 keyboard.
  await page.evaluate(([p]) => window.golhexGame.load(p, 24, 24, new Array(576).fill(0)), [torus]);
  await page.focus('.stage canvas');
  const c0 = (await snap(page)).cursor;
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  const c1 = (await snap(page)).cursor;
  await page.keyboard.press('Enter');
  const keyToggled = await waitCell(page, c1, 1);
  const keyDiag = await page.evaluate(() => {
    const s = window.golhexGame.snapshot();
    return { said: document.querySelector('.sr-only')?.textContent ?? null, pending: s.pending, playing: s.playing, caTick: s.caTick, cell: s.col[s.cursor] };
  });
  await page.focus('[data-action="random"]');
  await page.evaluate(() => document.activeElement.blur());
  const t0 = (await state(page)).tick;
  await page.keyboard.press('n');
  await page.waitForFunction((t) => window.golhexGame.state().tick === t + 1, t0, { timeout: 5000, polling: POLL_MS }).catch(() => undefined);
  const t1 = (await state(page)).tick;
  await page.keyboard.press(' ');
  const playingOn = (await snap(page)).playing && (await page.getAttribute('[data-action="play"]', 'aria-pressed')) === 'true';
  await page.keyboard.press(' ');
  const playingOff = !(await snap(page)).playing;
  // Arrow moves are clamped at the board edge (the cursor may start on the last clicked cell).
  const expectedC1 = Math.min(23, Math.floor(c0 / 24) + 1) * 24 + Math.min(23, (c0 % 24) + 1);
  gate('G7', c1 === expectedC1 && c1 !== c0 && keyToggled && t1 === t0 + 1 && playingOn && playingOff,
    JSON.stringify({ c0, c1, keyToggled, keyDiag, t0, t1, playingOn, playingOff }));

  // G8 controls.
  const seedBefore = (await snap(page)).randomSeed;
  await page.click('[data-action="random"]');
  await page.waitForFunction(() => window.golhexGame.snapshot().population > 50, undefined, { polling: POLL_MS });
  const rnd = await snap(page);
  await page.click('[data-action="clear"]');
  await page.waitForFunction(() => window.golhexGame.snapshot().population === 0, undefined, { polling: POLL_MS });
  await page.selectOption('[data-action="rule"]', '1');
  await page.waitForFunction(() => window.golhexGame.snapshot().profileId.startsWith('H:B2/S35|odd-r|torus'), undefined, { polling: POLL_MS });
  await page.selectOption('[data-action="boundary"]', 'edge');
  await page.waitForFunction(() => window.golhexGame.snapshot().profileId === 'H:B2/S35|odd-r|edge|single-color|no-modifiers', undefined, { polling: POLL_MS });
  await page.selectOption('[data-action="size"]', '16x16');
  await page.waitForFunction(() => window.golhexGame.snapshot().rows === 16 && window.golhexGame.snapshot().population > 0, undefined, { polling: POLL_MS });
  const sized = await snap(page);
  gate('G8', rnd.randomSeed === seedBefore + 1 && sized.cols === 16 && sized.profileId.includes('edge'), JSON.stringify({ seedBefore, seed: rnd.randomSeed, rows: sized.rows }));

  // G9 height modes.
  await page.selectOption('[data-action="rule"]', '0');
  await page.waitForFunction(() => window.golhexGame.snapshot().profileId.startsWith('H:B2/S34|'), undefined, { polling: POLL_MS });
  await page.evaluate(() => window.golhexGame.advance(6));
  const heights = async () => {
    const s = await snap(page);
    const hs = new Set();
    s.col.forEach((v, i) => { if (v) hs.add(s.columnMatrices[i * 16 + 5]); });
    return { distinct: hs.size, ages: new Set(s.age.filter((x) => x > 0)).size };
  };
  const hAge = await heights();
  await page.keyboard.press('h');
  const hState = await heights();
  await page.keyboard.press('h');
  gate('G9', hAge.ages > 1 && hAge.distinct === hAge.ages && hState.distinct === 1, JSON.stringify({ hAge, hState }));

  // G10 FVM mode and back.
  const before = await state(page);
  await page.selectOption('[data-action="mode"]', 'fvm');
  await page.waitForFunction(() => window.golhexGame.snapshot().mode === 'fvm' && window.golhexGame.snapshot().fvmMatrices.some((v) => v !== 0), undefined, { polling: POLL_MS });
  const f0 = (await snap(page)).fvmMatrices;
  await page.click('[data-action="step"]');
  await page.waitForFunction(() => window.golhexGame.snapshot().tick === 1, undefined, { polling: POLL_MS });
  const f1 = await snap(page);
  await page.waitForTimeout(200);
  await page.screenshot({ path: join(root, 'evidence/game/game-fvm.png') });
  const fvmDisabled = await page.isDisabled('[data-action="random"]');
  await page.selectOption('[data-action="mode"]', 'ca');
  const after = await state(page);
  gate('G10', f1.mode === 'fvm' && f1.fvmMatrices.some((v, i) => v !== f0[i]) && fvmDisabled
    && after.tick === before.tick && sha(canonical(after)) === sha(canonical(before)), 'fvm step or restore failed');

  // ---------------------------------------------------------------- mode "Wasser"
  const caBeforeWater = await state(page);
  await page.selectOption('[data-action="mode"]', 'water');
  const waterStarted = await mustWait(page, () => window.golhexGame.snapshot().mode === 'water' && window.golhexGame.waterState() !== null);
  const fieldsShown = await page.evaluate(() => Object.fromEntries(['rule', 'boundary', 'size', 'height', 'water-boundary', 'water-size', 'layers', 'exchange', 'scene']
    .map((a) => [a, document.querySelector(`[data-action="${a}"]`).getClientRects().length > 0])));

  // W1 parity in the browser, both rows, every checkpoint.
  const waterParity = [];
  for (const c of waterContracts) {
    const { rows, cols, boundary } = c.topology;
    await loadWater(page, waterProfileOf(boundary), rows, cols, 1, 0, c.checkpoints[0].wBits);
    const bad = [];
    for (const exp of c.checkpoints) {
      if (exp.tick > 0) await page.evaluate(() => window.golhexGame.advance(1));
      const w = await waterState(page);
      const same = w.tick === exp.tick && w.wBits.length === exp.wBits.length && w.wBits.every((b, i) => b === exp.wBits[i]);
      if (!same || waterSha(w.tick, w.wBits) !== exp.stateSha256 || w.massFloat64 !== exp.massFloat64) bad.push(exp.tick);
    }
    waterParity.push({ profile: c.profileId, checkpoints: c.checkpoints.length, mismatches: bad });
  }
  gate('W1', waterStarted && waterParity.length === 2 && waterParity.every((p) => p.checkpoints === 13 && p.mismatches.length === 0), JSON.stringify({ waterStarted, waterParity }));

  // W2 slice parity: 4 identical layers, layer exchange 1/8.
  const sliceParity = [];
  for (const c of waterContracts) {
    const { rows, cols, boundary } = c.topology;
    const sheet = rows * cols;
    const seed = c.checkpoints[0].wBits;
    await loadWater(page, waterProfileOf(boundary), rows, cols, 4, 0.125, [...seed, ...seed, ...seed, ...seed]);
    const bad = [];
    for (const exp of c.checkpoints) {
      if (exp.tick > 0) await page.evaluate(() => window.golhexGame.advance(1));
      const w = await waterState(page);
      let ok = w.tick === exp.tick && w.layersIdentical === true && w.diagnostics.layerExchanges === 0;
      for (let l = 0; l < 4 && ok; l += 1) ok = exp.wBits.every((b, i) => w.wBits[l * sheet + i] === b);
      if (!ok) bad.push(exp.tick);
    }
    sliceParity.push({ profile: c.profileId, layers: 4, layerExchange: 0.125, mismatches: bad });
    await checkStatus(page, `slice parity ${boundary}: 4 equal layers`);
  }
  gate('W2', sliceParity.every((p) => p.mismatches.length === 0), JSON.stringify(sliceParity));

  // WN1 negative controls.
  const torusC = waterContracts.find((c) => c.topology.boundary === 'torus');
  const edgeC = waterContracts.find((c) => c.topology.boundary === 'edge');
  const cx = torusC.counterexample;
  await loadWater(page, waterProfileOf('edge'), torusC.topology.rows, torusC.topology.cols, 1, 0, torusC.checkpoints[0].wBits);
  await page.evaluate((n) => window.golhexGame.advance(n), cx.firstDivergingTick);
  const wrongRow = await waterState(page);
  const wrongRowSha = waterSha(wrongRow.tick, wrongRow.wBits);
  const eSheet = edgeC.topology.rows * edgeC.topology.cols;
  const eSeed = edgeC.checkpoints[0].wBits;
  await loadWater(page, waterProfileOf('edge'), edgeC.topology.rows, edgeC.topology.cols, 3, 0.125, [...eSeed, ...new Array(eSheet).fill(0), ...eSeed]);
  const unequal0 = await waterState(page);
  await page.evaluate(() => window.golhexGame.advance(1));
  const unequal1 = await waterState(page);
  await checkStatus(page, 'unequal stack: layers differ');
  const leftPlanar = !edgeC.checkpoints[1].wBits.every((b, i) => unequal1.wBits[i] === b);
  gate('WN1', cx.changes === 'boundary' && wrongRowSha === cx.stateSha256AtFirstDivergingTick && wrongRowSha !== torusC.checkpoints[cx.firstDivergingTick].stateSha256
    && unequal0.layersIdentical === false && leftPlanar && unequal1.diagnostics.layerExchanges > 0,
    JSON.stringify({ wrongRowSha, expected: cx.stateSha256AtFirstDivergingTick, layersIdentical: unequal0.layersIdentical, leftPlanar }));
  record.water = {
    contract: 'golhex-planar-water-golden-v1 (HexGol #227)', parity: waterParity, sliceParity,
    negativeControl: { torusSeedUnderEdgeRowHitsCounterexample: wrongRowSha === cx.stateSha256AtFirstDivergingTick, unequalStackLeavesPlanarRun: leftPlanar },
  };

  // W6 (first half) + W3: the UI starts a 24x24 volume with 4 layers; random scene; 300 audited steps.
  await page.selectOption('[data-action="water-size"]', '16x16');
  await mustWait(page, () => window.golhexGame.waterState().rows === 16);
  await page.selectOption('[data-action="water-size"]', '24x24');
  const sized24 = await mustWait(page, () => { const w = window.golhexGame.waterState(); return w.rows === 24 && w.cols === 24 && w.layers === 4 && w.layerExchange === 0.125 && w.tick === 0; });
  const seed0 = (await snap(page)).waterSeed;
  await page.click('[data-action="random"]');
  const randomOk = await mustWait(page, (s) => window.golhexGame.snapshot().waterSeed === s + 1 && window.golhexGame.waterState().massFloat64 > 100, seed0);
  const mass0 = (await waterState(page)).massFloat64;
  for (let k = 0; k < 6; k += 1) await page.evaluate(() => window.golhexGame.advance(50));
  const audited = await waterState(page);
  await checkStatus(page, 'random 24x24x4 after 300 steps');
  const auditText = await page.textContent('.status');
  await page.waitForTimeout(200);
  await page.screenshot({ path: join(root, 'evidence/game/game-water.png') });
  const waterImg = await image(page);
  const drawn = await page.evaluate(() => {
    const s = window.golhexGame.snapshot();
    const w = window.golhexGame.waterState();
    const levels = new Float32Array(Uint32Array.from(w.wBits).buffer);
    let shouldDraw = 0; let isDrawn = 0; let wrong = 0;
    for (let k = 0; k < levels.length; k += 1) {
      const a = levels[k] >= 1 / 1024;
      const b = s.waterMatrices[k * 16] !== 0;
      if (a) shouldDraw += 1;
      if (b) isDrawn += 1;
      if (a !== b) wrong += 1;
    }
    return { cells: levels.length, shouldDraw, isDrawn, wrong, waterVisible: s.waterVisible, columnsVisible: s.columnsVisible };
  });
  gate('W3', sized24 && randomOk && audited.tick === 300 && audited.audit.steps === 300 && audited.audit.outsideBudget === 0
    && audited.audit.worstShare > 0 && audited.audit.worstShare < 1 && Math.abs(audited.massFloat64 - mass0) < 1e-3
    && auditText.includes('300 Schritte, 0 ausserhalb des Rundungsbudgets'),
    JSON.stringify({ sized24, randomOk, audit: audited.audit, mass0, mass: audited.massFloat64, auditText }));
  gate('W8', drawn.wrong === 0 && drawn.isDrawn > 100 && drawn.cells === 24 * 24 * 4 && drawn.waterVisible && !drawn.columnsVisible
    && waterImg.foreground > 0.05 && waterImg.colours > 20, JSON.stringify({ drawn, waterImg }));
  record.water.audit = { grid: '24x24x4', layerExchange: 0.125, scene: `random seed ${seed0 + 1}`, steps: audited.audit.steps, outsideBudget: audited.audit.outsideBudget,
    exactlyConserved: audited.audit.exactlyConserved, worstShareOfBudget: audited.audit.worstShare, massFloat64Start: mass0, massFloat64End: audited.massFloat64 };

  // W4 clicks on an empty volume: fill through every layer, then empty again.
  await page.click('[data-action="clear"]');
  const cleared = await mustWait(page, () => { const w = window.golhexGame.waterState(); return w.tick === 0 && w.massFloat64 === 0; });
  const sheet24 = 24 * 24;
  const columnIs = (page, i, bits) => mustWait(page, ([i, bits, sheet]) => { const w = window.golhexGame.waterState(); return [0, 1, 2, 3].every((l) => w.wBits[l * sheet + i] === bits); }, [i, bits, sheet24]);
  let waterClicks = 0;
  const waterClickLog = [];
  for (const i of [0 * 24 + 23, 3 * 24 + 4, 20 * 24 + 18, 11 * 24 + 1, 12 * 24 + 12]) { // an inner cell last: W5 starts from its cursor
    const p = await page.evaluate((i) => window.golhexGame.cellClientPoint(i), i);
    await page.mouse.click(p.x, p.y);
    const on = await columnIs(page, i, ONE_BITS);
    const massOn = (await waterState(page)).massFloat64;
    const p2 = await page.evaluate((i) => window.golhexGame.cellClientPoint(i), i); // now the front face of the filled cell
    await page.mouse.click(p2.x, p2.y);
    const off = await columnIs(page, i, 0);
    const massOff = (await waterState(page)).massFloat64;
    if (on && off && massOn === 4 && massOff === 0) waterClicks += 1;
    waterClickLog.push({ i, on, off, massOn, massOff });
  }
  // Threshold "filled" = at least half full over the depth. One of four layers full (mean 0.25):
  // a click FILLS the cell. Two of four (mean 0.5): a click empties it.
  const cellT = 12 * 24 + 12;
  const partial = (fullLayers) => { const b = new Array(sheet24 * 4).fill(0); for (let l = 0; l < fullLayers; l += 1) b[l * sheet24 + cellT] = ONE_BITS; return b; };
  await loadWater(page, waterProfileOf('edge'), 24, 24, 4, 0.125, partial(1));
  const pq = await page.evaluate((i) => window.golhexGame.cellClientPoint(i), cellT);
  await page.mouse.click(pq.x, pq.y);
  const quarterFills = await columnIs(page, cellT, ONE_BITS);
  await loadWater(page, waterProfileOf('edge'), 24, 24, 4, 0.125, partial(2));
  const ph = await page.evaluate((i) => window.golhexGame.cellClientPoint(i), cellT);
  await page.mouse.click(ph.x, ph.y);
  const halfEmpties = await columnIs(page, cellT, 0);
  await page.click('[data-action="clear"]');
  await mustWait(page, () => { const w = window.golhexGame.waterState(); return w.tick === 0 && w.massFloat64 === 0; });
  gate('W4', cleared && waterClicks === 5 && quarterFills && halfEmpties, JSON.stringify({ cleared, waterClickLog, quarterFills, halfEmpties }));

  // W5 paint stroke along one row, then keyboard.
  await page.keyboard.press('m');
  const wPaintOn = (await snap(page)).paint;
  const wPts = [];
  for (let c = 4; c <= 14; c += 1) wPts.push(await page.evaluate((i) => window.golhexGame.cellClientPoint(i), 10 * 24 + c));
  await page.mouse.move(wPts[0].x, wPts[0].y);
  await page.mouse.down();
  for (const p of wPts.slice(1)) await page.mouse.move(p.x, p.y, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  const strokeState = await waterState(page);
  const strokeCells = strokeState.wBits.map((b, k) => (b === ONE_BITS ? k % sheet24 : -1)).filter((k) => k >= 0);
  const strokeOk = strokeState.massFloat64 === 44 && strokeCells.every((k) => Math.floor(k / 24) === 10 && k % 24 >= 4 && k % 24 <= 14) && strokeState.layersIdentical;
  await page.keyboard.press('m');
  await page.click('[data-action="clear"]');
  await mustWait(page, () => window.golhexGame.waterState().massFloat64 === 0);
  await page.focus('.stage canvas');
  const wc0 = (await snap(page)).cursor;
  const arrowLog = [];
  for (const [key, delta] of [['ArrowRight', 1], ['ArrowDown', 24], ['ArrowLeft', -1], ['ArrowLeft', -1], ['ArrowUp', -24], ['ArrowUp', -24]]) {
    const before = (await snap(page)).cursor;
    await page.keyboard.press(key);
    arrowLog.push({ key, ok: (await snap(page)).cursor === before + delta });
  }
  const cursorSnap = await snap(page);
  const wc1 = cursorSnap.cursor;
  // The cursor tile lies on the back plate tile of its (empty) cell and is upright (second reading B3).
  const cursorOnCell = await page.evaluate((i) => {
    const s = window.golhexGame.snapshot();
    const p = window.golhexGame.cellClientPoint(i);
    return { upright: s.cursorUpright, position: s.cursorPosition, target: p };
  }, wc1);
  await page.keyboard.press('Enter');
  const keyFilled = await columnIs(page, wc1, ONE_BITS);
  await page.focus('[data-action="random"]');
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('n');
  const keyStepped = await mustWait(page, () => window.golhexGame.waterState().tick === 1);
  // A click on the cursor centre edits the cursor cell: after Enter filled it, the cursor sits on its water.
  const afterFill = await snap(page);
  const cursorMoved = afterFill.cursorPosition[2] > cursorOnCell.position[2];
  gate('W5', wPaintOn && strokeOk && (await snap(page)).paint === false && wc0 === 12 * 24 + 12 && wc1 === wc0 - 1 - 24 && arrowLog.every((a) => a.ok)
    && cursorOnCell.upright && cursorMoved && keyFilled && keyStepped,
    JSON.stringify({ wPaintOn, strokeMass: strokeState.massFloat64, strokeOk, wc0, wc1, arrowLog, cursorOnCell, cursorMoved, keyFilled, keyStepped }));

  // W6 controls.
  await page.selectOption('[data-action="water-boundary"]', 'torus');
  const torusOk = await mustWait(page, () => window.golhexGame.waterState().profileId === 'rval:water|odd-r|torus|float32');
  await page.selectOption('[data-action="exchange"]', '0');
  const exchangeOk = await mustWait(page, () => window.golhexGame.waterState().layerExchange === 0);
  await checkStatus(page, 'torus, layer exchange 0');
  await page.selectOption('[data-action="exchange"]', '0.0625');
  await mustWait(page, () => window.golhexGame.waterState().layerExchange === 0.0625);
  await checkStatus(page, 'torus, layer exchange 1/16');
  await page.selectOption('[data-action="exchange"]', '0.125');
  await page.selectOption('[data-action="layers"]', '8');
  const layersOk = await mustWait(page, () => { const w = window.golhexGame.waterState(); return w.layers === 8 && w.tick === 0 && w.layerExchange === 0.125; });
  await page.selectOption('[data-action="scene"]', 'dam');
  const damOk = await mustWait(page, () => { const w = window.golhexGame.waterState(); return w.tick === 0 && w.massFloat64 === 8 * 24 * 8; });
  await page.evaluate(() => window.golhexGame.advance(40));
  const dam = await waterState(page);
  await checkStatus(page, 'dam 24x24x8 after 40 steps');
  await page.waitForTimeout(200);
  await page.screenshot({ path: join(root, 'evidence/game/game-water-dam.png') });
  // Changing the scene stops a running simulation.
  await page.click('[data-action="play"]');
  const wasPlaying = (await snap(page)).playing;
  await page.selectOption('[data-action="scene"]', 'drop');
  const dropOk = await mustWait(page, () => { const w = window.golhexGame.waterState(); return w.tick === 0 && w.massFloat64 === 6 * 8 && w.layersIdentical === false; });
  const sceneStops = wasPlaying && !(await snap(page)).playing && (await page.getAttribute('[data-action="play"]', 'aria-pressed')) === 'false';
  await page.evaluate(() => window.golhexGame.advance(5));
  const drop = await waterState(page);
  await checkStatus(page, 'drop 24x24x8, layers differ');
  await page.selectOption('[data-action="layers"]', '4');
  await mustWait(page, () => window.golhexGame.waterState().layers === 4);
  await page.selectOption('[data-action="water-boundary"]', 'edge');
  await mustWait(page, () => window.golhexGame.waterState().profileId === 'rval:water|odd-r|edge|float32');
  gate('W6', torusOk && exchangeOk && layersOk && damOk && dam.layersIdentical === true && dam.diagnostics.layerExchanges === 0 && dam.audit.outsideBudget === 0
    && dropOk && drop.diagnostics.layerExchanges > 0 && sceneStops && fieldsShown['water-boundary'] && fieldsShown.scene && !fieldsShown.rule && !fieldsShown.height,
    JSON.stringify({ torusOk, exchangeOk, layersOk, damOk, damIdentical: dam.layersIdentical, dropOk, dropFlux: drop.diagnostics.layerExchanges, sceneStops, fieldsShown }));

  // W7 mode switches keep both states.
  const waterBefore = await waterState(page);
  await page.selectOption('[data-action="mode"]', 'ca');
  await mustWait(page, () => window.golhexGame.snapshot().mode === 'ca');
  const caAfterWater = await state(page);
  const caView = await page.evaluate(() => {
    const s = window.golhexGame.snapshot();
    const shown = (a) => document.querySelector(`[data-action="${a}"]`).getClientRects().length > 0;
    return { waterVisible: s.waterVisible, plateVisible: s.plateVisible, columnsVisible: s.columnsVisible, floorVisible: s.floorVisible, fvmVisible: s.fvmVisible,
      legendShown: s.legendShown, waterLegendShown: s.waterLegendShown, cursorUpright: s.cursorUpright,
      rule: shown('rule'), scene: shown('scene'), status: document.querySelector('.status').textContent };
  });
  await page.selectOption('[data-action="mode"]', 'water');
  await mustWait(page, () => window.golhexGame.snapshot().mode === 'water');
  const waterAfter = await waterState(page);
  const waterView = await page.evaluate(() => {
    const s = window.golhexGame.snapshot();
    return { waterVisible: s.waterVisible, plateVisible: s.plateVisible, columnsVisible: s.columnsVisible, floorVisible: s.floorVisible, fvmVisible: s.fvmVisible,
      legendShown: s.legendShown, waterLegendShown: s.waterLegendShown, cursorUpright: s.cursorUpright };
  });
  await checkStatus(page, 'back in water mode: the kept volume');
  gate('W7', sha(canonical(caAfterWater)) === sha(canonical(caBeforeWater)) && caAfterWater.tick === caBeforeWater.tick
    && !caView.waterVisible && !caView.plateVisible && caView.columnsVisible && caView.floorVisible && !caView.fvmVisible
    && caView.legendShown && !caView.waterLegendShown && !caView.cursorUpright
    && caView.rule && !caView.scene && !caView.status.includes('Audit') && !caView.status.includes('Wassermenge') && caView.status.includes('Lebend')
    && waterAfter.tick === waterBefore.tick && waterSha(waterAfter.tick, waterAfter.wBits) === waterSha(waterBefore.tick, waterBefore.wBits)
    && waterView.waterVisible && waterView.plateVisible && !waterView.columnsVisible && !waterView.floorVisible && !waterView.fvmVisible
    && !waterView.legendShown && waterView.waterLegendShown && waterView.cursorUpright,
    JSON.stringify({ caView, waterView, waterTick: [waterBefore.tick, waterAfter.tick] }));

  // W11 late replies and requests in flight (still in water mode).
  // (a) A water frame for ANOTHER grid arrives after the switch to Spiel: the rebuilt water meshes
  //     stay hidden, the Spiel labels, legend and cursor stay.
  await page.evaluate(async () => {
    const pending = window.golhexGame.loadWater('rval:water|odd-r|edge|float32', 16, 16, 1, 0, new Array(256).fill(0));
    const mode = document.querySelector('[data-action="mode"]');
    mode.value = 'ca';
    mode.dispatchEvent(new Event('change'));
    await pending;
  });
  const late = await page.evaluate(() => {
    const s = window.golhexGame.snapshot();
    return { mode: s.mode, waterRows: s.waterRows, waterLayers: s.waterLayers, waterVisible: s.waterVisible, plateVisible: s.plateVisible, columnsVisible: s.columnsVisible,
      floorVisible: s.floorVisible, legendShown: s.legendShown, waterLegendShown: s.waterLegendShown, cursorUpright: s.cursorUpright, status: document.querySelector('.status').textContent };
  });
  const lateOk = late.mode === 'ca' && late.waterRows === 16 && late.waterLayers === 1 && !late.waterVisible && !late.plateVisible && late.columnsVisible && late.floorVisible
    && late.legendShown && !late.waterLegendShown && !late.cursorUpright && late.status.includes('Lebend') && !late.status.includes('Wassermenge');
  // (b) An edit while a volume start is in flight is dropped (its indices belong to the old layout).
  await page.selectOption('[data-action="mode"]', 'water');
  await mustWait(page, () => window.golhexGame.snapshot().mode === 'water');
  await page.selectOption('[data-action="scene"]', 'empty');
  await mustWait(page, () => { const w = window.golhexGame.waterState(); return w.tick === 0 && w.massFloat64 === 0 && window.golhexGame.snapshot().startsInFlight === 0; });
  const enterOnCanvas = () => {
    const canvas = document.querySelector('.stage canvas');
    canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  };
  // Positive control: the same synthetic Enter, with nothing in flight, DOES fill the cursor cell.
  await page.evaluate(enterOnCanvas);
  const enterFills = await mustWait(page, () => window.golhexGame.waterState().massFloat64 === 1); // 16x16x1 from (a): one layer
  await page.evaluate(enterOnCanvas);
  const enterWorks = enterFills && await mustWait(page, () => window.golhexGame.waterState().massFloat64 === 0); // empty again: the next Enter would FILL
  await page.evaluate(() => {
    const size = document.querySelector('[data-action="water-size"]');
    size.value = '32x32';
    size.dispatchEvent(new Event('change'));
    document.querySelector('.stage canvas').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });
  const startDropsEdit = await mustWait(page, () => { const w = window.golhexGame.waterState(); const s = window.golhexGame.snapshot(); return w.rows === 32 && w.tick === 0 && s.startsInFlight === 0 && s.pending === 0; });
  const afterStart = await page.evaluate(() => ({ mass: window.golhexGame.waterState().massFloat64, lastError: window.golhexGame.snapshot().lastError }));
  // (c) An edit while a scene change is in flight is dropped too: "Leeren" and, in the same task,
  //     Enter on a cell that was empty in the old scene must leave the basin empty.
  await page.selectOption('[data-action="water-size"]', '24x24');
  await mustWait(page, () => window.golhexGame.waterState().rows === 24);
  await page.selectOption('[data-action="scene"]', 'dam');
  await mustWait(page, () => { const w = window.golhexGame.waterState(); return w.tick === 0 && w.massFloat64 === 8 * 24 * w.layers && window.golhexGame.snapshot().startsInFlight === 0; });
  await page.focus('.stage canvas');
  for (let k = 0; k < 24; k += 1) await page.keyboard.press('ArrowRight'); // last column: outside the dam
  const cursorOutsideDam = (await snap(page)).cursor % 24 === 23;
  await page.evaluate(() => {
    document.querySelector('[data-action="clear"]').click();
    document.querySelector('.stage canvas').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });
  await mustWait(page, () => { const s = window.golhexGame.snapshot(); return window.golhexGame.waterState().tick === 0 && s.startsInFlight === 0 && s.pending === 0 && s.waterScene === 'empty'; });
  const afterScene = await page.evaluate(() => ({ mass: window.golhexGame.waterState().massFloat64, lastError: window.golhexGame.snapshot().lastError }));
  gate('W11', lateOk && enterWorks && startDropsEdit && afterStart.mass === 0 && afterStart.lastError === null
    && cursorOutsideDam && afterScene.mass === 0 && afterScene.lastError === null,
    JSON.stringify({ late, lateOk, enterWorks, startDropsEdit, afterStart, cursorOutsideDam, afterScene }));
  // Leave the page as the following gates expect it: default water volume, then Spiel.
  await page.selectOption('[data-action="layers"]', '4');
  await mustWait(page, () => { const w = window.golhexGame.waterState(); return w.rows === 24 && w.layers === 4; });
  await page.selectOption('[data-action="mode"]', 'ca');
  await mustWait(page, () => window.golhexGame.snapshot().mode === 'ca');

  // G11 CSP live + clean run.
  const cleanProblems = [...problems];
  const cleanCsp = await page.evaluate(() => window.__csp.slice());
  const probes = await page.evaluate(async () => {
    const out = {};
    try {
      const s = document.createElement('script');
      s.textContent = 'window.__injected = true'; // Trusted Types sink: must throw
      document.body.append(s);
    } catch { out.trustedTypesThrew = true; }
    out.inlineScriptBlocked = window.__injected !== true;
    try { await fetch('https://example.org/'); out.fetchBlocked = false; } catch { out.fetchBlocked = true; }
    await new Promise((r) => setTimeout(r, 100));
    return out;
  });
  const csp = await page.evaluate(() => window.__csp);
  const directives = csp.map((c) => c.directive);
  gate('G11', cleanProblems.length === 0 && cleanCsp.length === 0
    && probes.inlineScriptBlocked && probes.fetchBlocked && probes.trustedTypesThrew === true
    && directives.includes('connect-src') && directives.includes('require-trusted-types-for'),
    JSON.stringify({ cleanProblems, cleanCsp, probes, csp }));
  record.csp = { probes, violationsFromProbesOnly: csp };

  // G14 axe desktop.
  await page.evaluate(axeSource);
  const axe = await page.evaluate(async () => {
    const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length }));
  });
  await page.selectOption('[data-action="mode"]', 'water');
  await mustWait(page, () => window.golhexGame.snapshot().mode === 'water');
  const axeWater = await page.evaluate(async () => {
    const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length }));
  });
  const seriousDesktop = [...axe, ...axeWater].filter((v) => v.impact === 'serious' || v.impact === 'critical');

  // G5 + G13 phone, touch, dark.
  const phone = await open(browser, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: 'dark', deviceScaleFactor: 2 });
  await phone.page.evaluate(([p]) => window.golhexGame.load(p, 24, 24, new Array(576).fill(0)), [torus]);
  await phone.page.evaluate(() => window.golhexGame.advance(1));
  const tapCell = 12 * 24 + 10;
  const tp = await phone.page.evaluate((i) => window.golhexGame.cellClientPoint(i), tapCell);
  // Diagnostics for a failing G5 (CI run 46484196565 failed it once on the first touch of the fresh
  // phone page while the later water-mode tap worked): which input events reached the page, what it
  // announced, which cells are alive, and whether the cell toggles late. Reported only on failure.
  await phone.page.evaluate(() => {
    window.__g5Events = [];
    for (const type of ['touchstart', 'touchend', 'touchcancel', 'pointerdown', 'pointerup', 'pointercancel', 'click']) {
      document.addEventListener(type, (e) => window.__g5Events.push(`${type}@${Math.round(performance.now())}${e.target instanceof HTMLCanvasElement ? '' : `:${e.target?.nodeName ?? '?'}`}`), { capture: true, passive: true });
    }
  });
  await phone.page.touchscreen.tap(tp.x, tp.y);
  const tapped = await waitCell(phone.page, tapCell, 1);
  const g5Diag = tapped ? null : await phone.page.evaluate(async (i) => {
    const s = window.golhexGame.snapshot();
    const col = window.golhexGame.state()?.col ?? [];
    const late = await new Promise((done) => {
      const t0 = performance.now();
      const timer = setInterval(() => {
        const on = window.golhexGame.state()?.col[i] === 1;
        if (on || performance.now() - t0 > 10000) { clearInterval(timer); done({ toggled: on, afterMs: Math.round(performance.now() - t0) }); }
      }, 50);
    });
    return { events: window.__g5Events, said: document.querySelector('.sr-only')?.textContent ?? null, mode: s.mode, pending: s.pending, lastError: s.lastError,
      population: s.population, alive: col.flatMap((v, k) => (v ? [k] : [])).slice(0, 12), pointNow: window.golhexGame.cellClientPoint(i), late };
  }, tapCell);
  gate('G5', tapped, `touch tap at ${JSON.stringify(tp)} did not toggle cell ${tapCell}: ${JSON.stringify(g5Diag)}`);
  await phone.page.evaluate(() => window.golhexGame.load('H:B2/S34|odd-r|torus|single-color|no-modifiers', 24, 24, Array.from({ length: 576 }, (_, i) => (i * 7919) % 10 < 3 ? 1 : 0)));
  const layout = await phone.page.evaluate(shownControls);
  await phone.page.waitForTimeout(300);
  const phoneImg = await image(phone.page);
  const smallOrOut = layout.controls.filter((c) => c.w < 24 || c.h < 24 || c.left < 0 || c.right > layout.vw + 0.5);
  const darkBg = phoneImg.background.every((v) => v < 60);
  gate('G13', layout.scrollW <= layout.vw && smallOrOut.length === 0 && phoneImg.foreground > 0.03 && darkBg,
    JSON.stringify({ scrollW: layout.scrollW, vw: layout.vw, smallOrOut, phoneImg }));
  await phone.page.screenshot({ path: join(root, 'evidence/game/game-phone-dark.png') });
  await phone.page.evaluate(axeSource);
  const axePhone = await phone.page.evaluate(async () => {
    const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length }));
  });
  // W9 phone in water mode: tap, layout, picture; axe again in this mode.
  await phone.page.selectOption('[data-action="mode"]', 'water');
  await mustWait(phone.page, () => window.golhexGame.snapshot().mode === 'water' && window.golhexGame.waterState() !== null);
  await phone.page.tap('[data-action="clear"]');
  await mustWait(phone.page, () => window.golhexGame.waterState().massFloat64 === 0);
  const wTapCell = 12 * 24 + 10;
  const wtp = await phone.page.evaluate((i) => window.golhexGame.cellClientPoint(i), wTapCell);
  await phone.page.touchscreen.tap(wtp.x, wtp.y);
  const wTapped = await mustWait(phone.page, (i) => { const w = window.golhexGame.waterState(); return w.massFloat64 === 4 && [0, 1, 2, 3].every((l) => w.wBits[l * 576 + i] === 0x3f800000); }, wTapCell);
  await phone.page.selectOption('[data-action="scene"]', 'dam');
  await mustWait(phone.page, () => window.golhexGame.waterState().massFloat64 === 8 * 24 * 4);
  await phone.page.evaluate(() => window.golhexGame.advance(30));
  const wLayoutPhone = await phone.page.evaluate(shownControls);
  await phone.page.waitForTimeout(300);
  const wPhoneImg = await image(phone.page);
  const wSmallOrOut = wLayoutPhone.controls.filter((c) => c.w < 24 || c.h < 24 || c.left < 0 || c.right > wLayoutPhone.vw + 0.5);
  gate('W9', wTapped && wLayoutPhone.scrollW <= wLayoutPhone.vw && wSmallOrOut.length === 0 && wLayoutPhone.controls.some((c) => c.name === 'scene')
    && !wLayoutPhone.controls.some((c) => c.name === 'rule') && wPhoneImg.foreground > 0.03 && wPhoneImg.background.every((v) => v < 60),
    JSON.stringify({ wTapped, scrollW: wLayoutPhone.scrollW, vw: wLayoutPhone.vw, wSmallOrOut, wPhoneImg }));
  await phone.page.screenshot({ path: join(root, 'evidence/game/game-water-phone-dark.png') });
  const axePhoneWater = await phone.page.evaluate(async () => {
    const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length }));
  });
  await checkStatus(phone.page, 'phone: dam 24x24x4 after 30 steps');
  const badStatus = statusChecks.filter((c) => !c.ok);
  gate('W10', statusChecks.length >= 10 && badStatus.length === 0, JSON.stringify({ checks: statusChecks.length, badStatus }));
  gate('W12', unmetWaits.length === 0, JSON.stringify(unmetWaits));
  record.water.statusLine = { situations: statusChecks.map((c) => c.label), mismatches: badStatus.length };
  const seriousPhone = [...axePhone, ...axePhoneWater].filter((v) => v.impact === 'serious' || v.impact === 'critical');
  gate('G14', seriousDesktop.length === 0 && seriousPhone.length === 0, JSON.stringify({ axe, axeWater, axePhone, axePhoneWater }));
  record.accessibility = { engine: `axe-core ${axeVersion}`, desktop: axe, desktopWater: axeWater, phone: axePhone, phoneWater: axePhoneWater };
  const phoneProblems = phone.problems.length;
  await phone.ctx.close();

  // G15 reduced motion.
  const rm = await open(browser, { reducedMotion: 'reduce' });
  const rms = await snap(rm.page);
  gate('G15', rms.reducedMotion === true && rms.tempo === 2 && rms.playing === false && results.G15a === 'ok', JSON.stringify({ tempo: rms.tempo, reducedMotion: rms.reducedMotion }));
  await rm.ctx.close();
  delete results.G15a;
  record.phoneProblems = phoneProblems;
} finally {
  await browser.close();
}

record.browser = `chromium (playwright ${JSON.parse(readFileSync(join(root, 'node_modules/playwright/package.json'), 'utf8')).version}), SwiftShader WebGL, headless`;
record.gates = results;
record.screenshots = ['evidence/game/game-desktop.png', 'evidence/game/game-phone-dark.png', 'evidence/game/game-fvm.png',
  'evidence/game/game-water.png', 'evidence/game/game-water-dam.png', 'evidence/game/game-water-phone-dark.png'];
record.claimBoundary = 'One Chromium build with SwiftShader WebGL. G3 compares automaton state hashes (col/age) after every tick with HexGol production vectors, not rasterised pixels. W1/W2 compare float32 bit patterns of the water state with the canonical HexGol water contract; W3 reports the exact mass audit the worker computes on every step (hand-derived budget, docs/WATER.md). The water mode is a game automaton, not hydrodynamics. axe covers automatable WCAG rules only. Touch is emulated (CDP), not a device test. The look is the visual gate (Marco). Not a cross-engine claim.';
console.log(JSON.stringify(results, null, 2));
if (failures.length) {
  console.error(`game gate FAILED:\n${failures.join('\n')}`);
  process.exitCode = 1;
} else {
  console.log('game gate: all gates ok');
  if (process.argv.includes('--write')) {
    writeFileSync(join(root, OUT), `${JSON.stringify(record, null, 2)}\n`);
  } else {
    // Check mode (CI job `browser`): the committed evidence must be reproduced, compared on
    // everything except the host-dependent browser string (same rule as tools/viewer-check.mjs).
    // Before this, check mode never read the committed file, so stale evidence passed.
    const stable = (r) => JSON.stringify({ ...r, browser: undefined });
    const same = stable(JSON.parse(readFileSync(join(root, OUT), 'utf8'))) === stable(record);
    console.log(same ? `${OUT}: evidence reproduced` : `${OUT}: gates pass but evidence DRIFTED (rerun with --write and review the diff)`);
    if (!same) process.exitCode = 1;
  }
}
