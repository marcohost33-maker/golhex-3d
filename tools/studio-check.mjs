// Real-browser gate for the GolHex 3D Studio line (studio/dist/index.html, R19.x).
// Every check is a named group; `--only a,b` restricts the run. Assertions use node:assert, so a
// failing check exits non-zero with ERR_ASSERTION (readable by the discrimination tool).
//
//   boot        app starts (GolHexDiagnostics present), no page errors
//   selftests   the 71 built-in self tests pass inside the browser
//   csp         served over a local HTTP server WITH the CSP as response header (plus the meta tag):
//               zero CSP violations during boot, self tests, a lab dialog and a WebGL2 toggle;
//               negative probes: an injected inline style attribute, <style> and <script> are blocked
//   network     zero http(s) requests during the whole run
//   filestart   the same file opened via file:// boots and passes the self tests
//   skiplink    first Tab stop is a visible skip link; activating it moves focus to the 3D field
//   focus       WCAG 2.4.11: every Tab stop (desktop 1440x900, phone 390x844) is inside the viewport
//               and not covered by another element (centre point hit test)
//   dialog      no window.alert/confirm/prompt calls; the dialog is role=dialog + aria-modal, opens
//               via keyboard, keeps Tab inside, closes on Escape and returns focus to the opener
//   targets     visible primary actions are at least 44x44 CSS px (desktop + phone)
//   overflow    320x640 and 360x740: no horizontal page overflow, header controls inside viewport;
//               again with the WCAG 1.4.12 text-spacing override (font-width independent)
//   themes      always dark: prefers-color-scheme light AND dark give the same dark colours, computed
//               color-scheme is dark, axe color-contrast clean in both
//   forced      forced-colors: active -> focused button keeps a visible outline, buttons keep a border
//   motion      prefers-reduced-motion: reduce -> sidebar transition <= 10 ms
//   print       print media: toolbars/dock/playbar hidden, page background white
//   webgl       WebGL2 path: backend webgl2 with instances; records the UNMASKED renderer string.
//               --gpu=hardware fails on a software rasteriser (SwiftShader/llvmpipe/WARP)
//   xss         hostile text in the water / CA / FVM lab state (bypassing the import validators) opens the
//               dialog as TEXT: no element or attribute is created from it, the field shows it unchanged;
//               legitimate values render unchanged (control); download() refuses text/html and SVG
//
// Usage:
//   node tools/studio-check.mjs [--html studio/dist/index.html] [--from-source] [--only a,b]
//                               [--gpu=software|hardware] [--port 5194] [--browser chromium|firefox]
//                               [--shot file.png]   also save a 1440x900 screenshot of the start view
// --from-source builds the page in memory from studio/original + tools/build-studio.mjs (no pin
// check, no original-script-hash check: buildStudio(..., { verifyOriginal: false })) -- used by the
// discrimination runs, which mutate the transform inputs including the original's own script.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const { chromium, firefox } = require('playwright');
const axeSource = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

const arg = (name, dflt) => {
  const i = process.argv.findIndex((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (i < 0) return dflt;
  const a = process.argv[i];
  return a.includes('=') ? a.slice(a.indexOf('=') + 1) : process.argv[i + 1];
};
const has = (name) => process.argv.includes(`--${name}`);
const ALL = ['boot', 'selftests', 'csp', 'network', 'filestart', 'skiplink', 'focus', 'dialog', 'targets', 'overflow', 'themes', 'forced', 'motion', 'print', 'webgl', 'xss'];
const onlyRaw = arg('only', '');
const only = onlyRaw ? onlyRaw.split(',').map((s) => s.trim()).filter(Boolean) : ALL;
for (const o of only) assert.ok(ALL.includes(o), `unknown check: ${o}`);
const gpuMode = arg('gpu', 'software');
assert.ok(['software', 'hardware'].includes(gpuMode), `--gpu must be software|hardware, got ${gpuMode}`);
const port = Number(arg('port', '5194'));
assert.ok(Number.isInteger(port) && port > 1023 && port < 65536, `bad --port ${port}`);
const browserName = arg('browser', 'chromium');
assert.ok(['chromium', 'firefox'].includes(browserName), `--browser must be chromium|firefox`);

let html;
if (has('from-source')) {
  const { buildStudio } = await import(pathToFileURL(join(root, 'tools/build-studio.mjs')).href);
  // verifyOriginal:false -- a mutated original script must reach the browser (DK runs D1/D2).
  html = buildStudio(readFileSync(join(root, 'studio/original/GolHex3D_R19_RC1_Central_Studio_2026-12-16.html')), undefined, { verifyOriginal: false }).html;
} else {
  html = readFileSync(join(root, arg('html', 'studio/dist/index.html')));
}
const htmlText = Buffer.from(html).toString('utf8');
const metaCsp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(htmlText)?.[1];
assert.ok(metaCsp, 'page has no CSP meta tag');

// Probe copy for the `xss` check ONLY (served at /xss-probe, never written anywhere): the page under test plus
// ONE appended line inside the script closure that hands the lab state and dialog functions to the test, and
// the CSP script hash recomputed for that script. The studio keeps its state private (closure, frozen
// diagnostics), so this is the only way to put hostile text into the state past the import validators and
// measure the escaping at the HTML boundary alone. Everything else is byte-identical (asserted below).
const PROBE_ANCHOR = "\ninit(5,'life',1701);resize();requestAnimationFrame(tick);\n})();";
const PROBE_HOOK = "\nwindow.__zzProbe=Object.freeze({show:{water:waterShow,ca:caShow,fvm:fvrShow},get:{water:()=>waterLab,ca:()=>caLab,fvm:()=>fvrLab},set:{water:s=>{waterLab=s},ca:s=>{caLab=s},fvm:s=>{fvrLab=s}},closeModal,modal,escapeHtml:typeof escapeHtml==='function'?escapeHtml:null,download});";
const scriptHash = (text) => `sha256-${createHash('sha256').update(Buffer.from(/<script>([\s\S]*?)<\/script>/.exec(text)[1], 'utf8')).digest('base64')}`;
assert.equal(htmlText.split(PROBE_ANCHOR).length - 1, 1, 'xss probe: anchor must occur exactly once');
const probeText = (() => {
  const withHook = htmlText.replace(PROBE_ANCHOR, `${PROBE_HOOK}${PROBE_ANCHOR}`);
  const oldHash = scriptHash(htmlText), newHash = scriptHash(withHook);
  assert.equal(withHook.split(`script-src '${oldHash}'`).length - 1, 1, 'xss probe: page CSP does not carry its own script hash');
  const out = withHook.replace(`script-src '${oldHash}'`, `script-src '${newHash}'`);
  assert.equal(out.replace(PROBE_HOOK, '').replace(newHash, oldHash), htmlText, 'xss probe differs from the page beyond hook + hash');
  return out;
})();
const probeCsp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(probeText)[1];

// Local HTTP server: the page with the CSP as a real response header (meta stays, both enforced).
const server = createServer((req, res) => {
  const probe = req.url === '/xss-probe';
  if (req.url !== '/' && req.url !== '/index.html' && !probe) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': `${probe ? probeCsp : metaCsp}; frame-ancestors 'none'`,
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'cache-control': 'no-store',
  });
  res.end(probe ? probeText : html);
});
await new Promise((ok, fail) => { server.once('error', fail); server.listen(port, '127.0.0.1', ok); });
const url = `http://127.0.0.1:${port}/`;

const swArgs = ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'];
const hwArgs = ['--use-angle=d3d11', '--ignore-gpu-blocklist'];
const launchOpts = browserName === 'firefox'
  ? (process.env.GOLHEX_FIREFOX ? { executablePath: process.env.GOLHEX_FIREFOX } : {})
  : { args: gpuMode === 'hardware' ? hwArgs : swArgs, ...(process.env.GOLHEX_CHROMIUM ? { executablePath: process.env.GOLHEX_CHROMIUM } : {}) };
const browser = await (browserName === 'firefox' ? firefox : chromium).launch(launchOpts);
const report = { browser: `${browserName} ${browser.version()}`, gpuMode, url, checks: {}, failures: [] };

// Recorders injected before any page script.
const INIT = () => {
  window.__cspViolations = [];
  document.addEventListener('securitypolicyviolation', (e) => window.__cspViolations.push({ d: e.violatedDirective, b: e.blockedURI, s: (e.sample || '').slice(0, 60) }));
  window.__nativeDialogs = [];
  for (const k of ['alert', 'confirm', 'prompt']) window[k] = (...a) => { window.__nativeDialogs.push(k); return k === 'confirm' ? false : null; };
};
const requests = [];
const pageErrors = [];
async function open(viewport = { width: 1440, height: 900 }, target = url, opts = {}) {
  const ctx = await browser.newContext({ viewport, ...opts });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('request', (r) => requests.push(r.url()));
  page.on('dialog', (d) => { pageErrors.push(`native dialog: ${d.type()}`); d.dismiss().catch(() => {}); });
  await page.addInitScript(INIT);
  await page.goto(target, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !!window.GolHexDiagnostics, null, { timeout: 15000, polling: 50 });
  return { ctx, page };
}
const runSelftests = (page) => page.evaluate(() => { GolHexDiagnostics.runTests(); const t = document.querySelector('#modalBody').innerText; document.getElementById('closeModal').click(); return t; });

async function check(name, fn) {
  if (!only.includes(name)) return;
  const t0 = Date.now();
  const note = {}; // partial results, reported even when an assertion fails
  try {
    const detail = await fn(note);
    report.checks[name] = { status: 'PASS', ms: Date.now() - t0, ...(detail === undefined ? {} : { detail }) };
  } catch (e) {
    report.checks[name] = { status: 'FAIL', ms: Date.now() - t0, error: String(e && e.message || e).slice(0, 1500), partial: note };
    report.failures.push({ name, error: e });
  }
}

// Visible focus stops reached with real Tab presses, with an occlusion test at the centre point.
// Linux CI draws wider glyphs than Windows. Verdana (Windows) and DejaVu Sans (Linux) have the same wide metrics.
const wideFont = (page) => page.evaluate(() => { const s = new CSSStyleSheet(); s.replaceSync('*{font-family:"DejaVu Sans",Verdana!important}'); document.adoptedStyleSheets = [...document.adoptedStyleSheets, s]; });

async function focusStops(page, max) {
  const stops = [];
  await page.evaluate(() => { document.activeElement?.blur(); window.scrollTo(0, 0); });
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    const s = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const r = el.getBoundingClientRect();
      const vw = innerWidth, vh = innerHeight;
      const cx = Math.min(Math.max(r.left + r.width / 2, 0), vw - 1), cy = Math.min(Math.max(r.top + r.height / 2, 0), vh - 1);
      const top = document.elementFromPoint(cx, cy);
      const inView = r.bottom > 0 && r.right > 0 && r.top < vh && r.left < vw && r.width > 0 && r.height > 0;
      const hit = !!top && (top === el || el.contains(top) || top.contains(el) && top.tagName === 'LABEL');
      const style = getComputedStyle(el);
      const ring = style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0 || style.boxShadow !== 'none';
      const id = el.id ? `#${el.id}` : `${el.tagName.toLowerCase()}.${[...el.classList].join('.')}`;
      return { id, inView, hit, ring, coveredBy: hit ? null : (top ? (top.id ? `#${top.id}` : `${top.tagName.toLowerCase()}.${[...top.classList].join('.')}`) : 'nothing'), rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] };
    });
    if (!s) continue;
    if (stops.length && stops[0].id === s.id && stops.length > 2) break; // wrapped around
    stops.push(s);
  }
  return stops;
}

try {
  let main;
  await check('boot', async () => {
    main = await open();
    const v = await main.page.evaluate(() => ({ title: document.title, csp: window.__cspViolations.length }));
    assert.deepEqual(pageErrors, [], 'page errors during boot');
    return v;
  });
  if (!main) main = await open();
  const { page } = main;

  await check('selftests', async () => {
    const t = await runSelftests(page);
    const m = /(\d+)\/(\d+) bestanden/.exec(t);
    assert.ok(m, 'self test summary missing');
    assert.equal(m[1], m[2], `self tests: ${m[0]}`);
    assert.ok(!/\nFAIL /.test(t) && !t.startsWith('FAIL '), 'a self test reports FAIL');
    return m[0];
  });

  await check('csp', async () => {
    // exercise a lab dialog and the WebGL2 toggle under the header CSP
    await page.evaluate(() => { document.getElementById('labBtn').click(); });
    await page.waitForTimeout(200);
    await page.evaluate(() => document.getElementById('closeModal').click());
    await page.evaluate(() => document.getElementById('gpuToggle').click());
    await page.waitForTimeout(300);
    await page.evaluate(() => document.getElementById('gpuToggle').click());
    const before = await page.evaluate(() => window.__cspViolations.slice());
    assert.deepEqual(before, [], `CSP violations during normal use: ${JSON.stringify(before).slice(0, 400)}`);
    const probe = await page.evaluate(async () => {
      const d = document.createElement('div'); d.setAttribute('style', 'width:123px'); document.body.append(d);
      const s = document.createElement('style'); s.textContent = '#zzprobe{color:red}'; document.head.append(s);
      const sc = document.createElement('script'); sc.textContent = 'window.__zzScriptRan=true'; document.head.append(sc);
      await new Promise((r) => setTimeout(r, 100));
      const res = { inlineStyleApplied: d.getBoundingClientRect().width === 123, scriptRan: !!window.__zzScriptRan, violations: window.__cspViolations.map((v) => v.d) };
      d.remove(); s.remove(); sc.remove(); window.__cspViolations.length = 0;
      return res;
    });
    assert.equal(probe.inlineStyleApplied, false, 'inline style attribute was applied (style-src allows inline)');
    assert.equal(probe.scriptRan, false, 'injected inline script ran');
    assert.ok(probe.violations.some((d) => d.startsWith('style-src')) && probe.violations.some((d) => d.startsWith('script-src')), `negative probes not reported: ${probe.violations}`);
    assert.ok(!/unsafe-/.test(metaCsp), `CSP contains unsafe-*: ${metaCsp}`);
    return { policy: metaCsp, probe };
  });

  await check('skiplink', async () => {
    const res = {};
    for (const [label, vp, o] of [['desktop', { width: 1440, height: 900 }, {}], ['phone', { width: 390, height: 844 }, { isMobile: true, hasTouch: true }]]) {
      const { ctx, page: p } = await open(vp, url, o); // fresh page: the first Tab starts at the document
      await p.keyboard.press('Tab');
      const first = await p.evaluate(() => { const el = document.activeElement, r = el.getBoundingClientRect(); return { tag: el.tagName, cls: el.className, href: el.getAttribute('href'), text: el.textContent.trim(), vis: r.width > 0 && r.height > 0 && r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth }; });
      assert.equal(first.tag, 'A', `${label}: first Tab stop is ${first.tag}.${first.cls}, not a skip link`);
      assert.ok(first.href && first.href.startsWith('#'), `${label}: skip link has no in-page target`);
      assert.ok(first.vis, `${label}: focused skip link is not fully visible`);
      await p.keyboard.press('Enter');
      await p.waitForTimeout(80);
      const after = await p.evaluate(() => ({ focus: document.activeElement?.id || document.activeElement?.tagName, shifted: [document.scrollingElement, document.querySelector('.workspace'), document.querySelector('.canvas-wrap')].map((e) => e.scrollTop + e.scrollLeft) }));
      await ctx.close();
      assert.equal(after.focus, first.href.slice(1), `${label}: skip link moved focus to ${after.focus}`);
      assert.deepEqual(after.shifted, [0, 0, 0], `${label}: skip link scrolled an overflow:hidden container ${after.shifted}`);
      res[label] = { first: first.text, focus: after.focus };
    }
    return res;
  });

  await check('focus', async (note) => {
    const res = note;
    for (const [label, vp] of [['desktop', { width: 1440, height: 900 }], ['tablet', { width: 1024, height: 768 }], ['tablet-wide-font', { width: 1024, height: 768 }], ['phone', { width: 390, height: 844 }]]) {
      const { ctx, page: p } = await open(vp, url, label === 'phone' ? { isMobile: true, hasTouch: true } : {});
      if (label === 'tablet-wide-font') await wideFont(p);
      const stops = await focusStops(p, 140);
      await ctx.close();
      const bad = stops.filter((s) => !s.inView || !s.hit);
      const noRing = stops.filter((s) => !s.ring);
      res[label] = { stops: stops.length, obscured: bad, withoutRing: noRing.map((s) => s.id) };
    }
    for (const label of Object.keys(res)) {
      assert.ok(res[label].stops >= 10, `${label}: only ${res[label].stops} tab stops reached`);
      assert.deepEqual(res[label].obscured, [], `${label}: focus obscured/outside: ${JSON.stringify(res[label].obscured).slice(0, 600)}`);
      assert.deepEqual(res[label].withoutRing, [], `${label}: focus without visible ring: ${res[label].withoutRing}`);
    }
    return res;
  });

  await check('dialog', async () => {
    await page.evaluate(() => { document.getElementById('helpBtn').scrollIntoView(); document.getElementById('helpBtn').focus(); });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(100);
    const opened = await page.evaluate(() => {
      const m = document.getElementById('modal'), d = m.querySelector('[role=dialog]');
      return { open: m.classList.contains('open'), role: !!d, modal: d?.getAttribute('aria-modal'), labelled: !!(d && document.getElementById(d.getAttribute('aria-labelledby'))?.textContent.trim()), focusInside: m.contains(document.activeElement) };
    });
    assert.deepEqual(opened, { open: true, role: true, modal: 'true', labelled: true, focusInside: true }, `dialog open state ${JSON.stringify(opened)}`);
    for (let i = 0; i < 12; i++) await page.keyboard.press(i % 3 === 2 ? 'Shift+Tab' : 'Tab');
    assert.ok(await page.evaluate(() => document.getElementById('modal').contains(document.activeElement)), 'Tab left the open dialog');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(50);
    const closed = await page.evaluate(() => ({ open: document.getElementById('modal').classList.contains('open'), focus: document.activeElement?.id }));
    assert.deepEqual(closed, { open: false, focus: 'helpBtn' }, `after Escape ${JSON.stringify(closed)}`);
    const native = await page.evaluate(() => window.__nativeDialogs.slice());
    assert.deepEqual(native, [], `native dialogs used: ${native}`);
    assert.ok(!/\b(?:window\.)?(?:alert|confirm|prompt)\(/.test(htmlText.replace(/GolHexDiagnostics\.[a-zA-Z]+\(/g, '')), 'source calls alert/confirm/prompt');
    return { opened, closed };
  });

  const PRIMARY = '.top-actions button, .playbar button, button.primary, .mobile-dock button, #closeModal, .mobile-toggle';
  await check('targets', async (note) => {
    const res = note;
    for (const [label, vp, o] of [['desktop', { width: 1440, height: 900 }, {}], ['phone', { width: 390, height: 844 }, { isMobile: true, hasTouch: true }], ['landscape', { width: 740, height: 360 }, { isMobile: true, hasTouch: true }], ['narrow', { width: 320, height: 640 }, { isMobile: true, hasTouch: true }]]) {
      const { ctx, page: p } = await open(vp, url, o);
      res[label] = await p.evaluate((sel) => [...document.querySelectorAll(sel)].filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden' && !e.closest('[hidden]')).map((e) => { const r = e.getBoundingClientRect(); return { id: e.id || e.className, w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10 }; }), PRIMARY);
      await ctx.close();
    }
    const small = Object.entries(res).flatMap(([k, v]) => v.filter((t) => t.w < 44 || t.h < 44).map((t) => ({ vp: k, ...t })));
    assert.ok(res.desktop.length >= 5 && res.phone.length >= 5, 'too few primary actions found');
    assert.deepEqual(small, [], `primary actions below 44x44: ${JSON.stringify(small).slice(0, 600)}`);
    return { desktop: res.desktop.length, phone: res.phone.length };
  });

  await check('overflow', async () => {
    const res = {};
    // Second pass per viewport: WCAG 2.2 SC 1.4.12 text-spacing override (letter .12em, word .16em,
    // line-height 1.5, paragraph 2em). It stands in for wider platform fonts too: CI R19.1 failed
    // 362/360 on Linux (DejaVu) while Windows (Segoe UI) passed -- the header's nowrap brand set the
    // min-content of the implicit grid track. Injected through a constructed stylesheet (CSSOM is not
    // inline style, the page CSP stays enforced); the computed letter-spacing proves it applied.
    const TEXT_SPACING = '*{letter-spacing:.12em!important;word-spacing:.16em!important;line-height:1.5!important}p{margin-bottom:2em!important}';
    for (const [w, h, spacing] of [[320, 640], [360, 740], [740, 360], [1024, 768], [320, 640, true], [360, 740, true], [390, 844, true], [740, 360, true]]) {
      const { ctx, page: p } = await open({ width: w, height: h }, url, w < 900 ? { isMobile: true, hasTouch: true } : {});
      if (spacing) {
        const applied = await p.evaluate((css) => { const s = new CSSStyleSheet(); s.replaceSync(css); document.adoptedStyleSheets = [...document.adoptedStyleSheets, s]; return getComputedStyle(document.querySelector('.brand-name')).letterSpacing; }, TEXT_SPACING);
        assert.ok(parseFloat(applied) > 1, `${w}x${h} text-spacing override did not apply (letter-spacing ${applied})`);
      }
      res[`${w}x${h}${spacing ? '+spacing' : ''}`] = await p.evaluate(() => {
        const vw = document.documentElement.clientWidth;
        const out = [...document.querySelectorAll('header *, nav.mobile-dock *, .playbar *')].filter((e) => e.getClientRects().length && !e.closest('[hidden]') && getComputedStyle(e).visibility !== 'hidden' && !e.closest('.top-actions:not(.open)')).map((e) => ({ e, r: e.getBoundingClientRect() })).filter(({ r }) => r.width > 0 && (r.right > vw + 0.5 || r.left < -0.5)).map(({ e, r }) => `${e.id || e.tagName}:${Math.round(r.left)}..${Math.round(r.right)}`);
        return { vw, scrollWidth: document.documentElement.scrollWidth, bodyScroll: document.body.scrollWidth, outside: out };
      });
      await ctx.close();
    }
    for (const [w, r] of Object.entries(res)) {
      assert.ok(r.scrollWidth <= r.vw && r.bodyScroll <= r.vw, `${w}px: horizontal overflow ${r.scrollWidth}/${r.vw}`);
      assert.deepEqual(r.outside, [], `${w}px: controls outside viewport ${r.outside}`);
    }
    // The floating bars of the stage must not cover each other (found on the 0.3.0 screenshot).
    for (const [w, h] of [[841, 700], [844, 390], [932, 430], [1024, 768], [1180, 820], [1181, 800], [1280, 720], [1366, 768], [1440, 900], [1600, 900], [1920, 1080], [390, 844], [360, 740]]) {
      const { ctx, page: p } = await open({ width: w, height: h });
      await wideFont(p);
      const bars = await p.evaluate(() => {
        const boxes = ['.scenetop .chip', '.preset-strip', '.tool-strip', '.playbar', '.scene-legend', '.view-toolbar button']
          .flatMap((s) => [...document.querySelectorAll(s)].map((e) => ({ s, r: e.getBoundingClientRect() })))
          .filter(({ r }) => r.width > 0 && r.height > 0);
        const hits = [];
        boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => {
          const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
          const y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
          if (x > 0.5 && y > 0.5) hits.push(`${a.s} x ${b.s} ${Math.round(x)}x${Math.round(y)}`);
        }));
        return { seen: boxes.length, hits };
      });
      await ctx.close();
      assert.ok(bars.seen >= 6, `${w}x${h}: only ${bars.seen} stage bars found`);
      assert.deepEqual(bars.hits, [], `${w}x${h}: stage bars overlap`);
      res[`bars ${w}x${h}`] = bars.seen;
    }
    return res;
  });

  await check('themes', async (note) => {
    const res = note;
    for (const scheme of ['dark', 'light']) {
      const { ctx, page: p } = await open({ width: 1440, height: 900 }, url, { colorScheme: scheme });
      await p.evaluate(axeSource);
      // axe cannot measure text over gradients/images: those nodes land in `incomplete` (reported, not hidden).
      const ax = await p.evaluate(async () => { const r = await axe.run(document, { runOnly: { type: 'rule', values: ['color-contrast'] } }); const f = (list) => list.flatMap((v) => v.nodes.map((n) => `${n.target.join(' ')} ${(n.any[0]?.message || '').slice(0, 90)}`)); return { violations: f(r.violations), incomplete: f(r.incomplete).length }; });
      const paint = (sel) => p.evaluate((sel) => { const s = getComputedStyle(document.querySelector(sel)); return `${s.backgroundColor} ${s.backgroundImage}`; }, sel);
      const colorScheme = await p.evaluate(() => getComputedStyle(document.documentElement).colorScheme);
      const emulated = await p.evaluate(() => (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'));
      res[scheme] = { emulated, colorScheme, bg: await paint('body'), panel: await paint('.sidebar'), top: await paint('.top'), status: await paint('.status'), contrastViolations: ax.violations, contrastIncomplete: ax.incomplete };
      await ctx.close();
    }
    // Every solid colour of a painted surface (background-color and gradient stops) must be dark, so "the same in
    // both schemes" cannot pass with one light theme for all.
    const brightest = (css) => Math.max(...[...css.matchAll(/rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)/g)].filter((m) => m[4] !== '0').map((m) => Math.max(+m[1], +m[2], +m[3])));
    for (const s of ['dark', 'light']) assert.equal(res[s].emulated, s, `colorScheme ${s} is not emulated`);
    for (const k of ['bg', 'panel', 'top', 'status']) {
      assert.equal(res.light[k], res.dark[k], `not always dark: ${k} differs between prefers-color-scheme light and dark`);
      assert.ok(brightest(res.dark[k]) < 80, `not dark: ${k} paints ${res.dark[k]}`);
    }
    for (const s of ['dark', 'light']) assert.equal(res[s].colorScheme, 'dark', `${s}: computed color-scheme ${res[s].colorScheme}`);
    for (const s of ['dark', 'light']) assert.deepEqual(res[s].contrastViolations, [], `${s}: color-contrast violations ${res[s].contrastViolations.length}: ${res[s].contrastViolations.slice(0, 8).join(' | ')}`);
    return res;
  });

  await check('forced', async () => {
    const { ctx, page: p } = await open({ width: 1440, height: 900 }, url, { forcedColors: 'active' });
    await p.evaluate(() => document.getElementById('helpBtn').focus({ focusVisible: true }));
    await p.keyboard.press('Shift+Tab'); await p.keyboard.press('Tab');
    const r = await p.evaluate(() => { const el = document.activeElement, s = getComputedStyle(el); const b = getComputedStyle(document.getElementById('stepBtn')); return { id: el.id, outline: `${s.outlineStyle} ${s.outlineWidth}`, border: `${b.borderTopStyle} ${b.borderTopWidth}`, forced: matchMedia('(forced-colors: active)').matches }; });
    await ctx.close();
    assert.ok(r.forced, 'forced-colors emulation not active');
    assert.ok(!r.outline.startsWith('none') && parseFloat(r.outline.split(' ')[1]) >= 2, `focus outline in forced colors: ${r.outline}`);
    assert.ok(!r.border.startsWith('none') && parseFloat(r.border.split(' ')[1]) >= 1, `button border in forced colors: ${r.border}`);
    return r;
  });

  await check('motion', async () => {
    const { ctx, page: p } = await open({ width: 390, height: 844 }, url, { reducedMotion: 'reduce', isMobile: true, hasTouch: true });
    const d = await p.evaluate(() => getComputedStyle(document.querySelector('.sidebar')).transitionDuration);
    await ctx.close();
    const ms = Math.max(...d.split(',').map((x) => parseFloat(x) * (x.trim().endsWith('ms') ? 1 : 1000)));
    assert.ok(ms <= 10, `reduced motion: sidebar transition ${d}`);
    return d;
  });

  await check('print', async () => {
    const { ctx, page: p } = await open({ width: 1200, height: 900 });
    await p.emulateMedia({ media: 'print' });
    const r = await p.evaluate(() => {
      const hidden = (sel) => [...document.querySelectorAll(sel)].every((e) => getComputedStyle(e).display === 'none');
      return { toolbars: hidden('.top-actions, .playbar, .mobile-dock, .view-toolbar, .mobile-toggle, .skip-link'), bg: getComputedStyle(document.body).backgroundColor, color: getComputedStyle(document.body).color };
    });
    await ctx.close();
    assert.equal(r.toolbars, true, 'print: interactive toolbars still displayed');
    assert.equal(r.bg, 'rgb(255, 255, 255)', `print background ${r.bg}`);
    return r;
  });

  await check('webgl', async () => {
    await page.evaluate(() => document.getElementById('gpuToggle').click());
    await page.waitForFunction(() => GolHexDiagnostics.getRendererInfo().backend !== 'canvas2d' || GolHexDiagnostics.getRendererInfo().fallbacks > 0, null, { timeout: 5000, polling: 50 }).catch(() => {});
    await page.waitForTimeout(300);
    const info = await page.evaluate(() => GolHexDiagnostics.getRendererInfo());
    const gl = await page.evaluate(() => { const c = document.createElement('canvas').getContext('webgl2'); const e = c && c.getExtension('WEBGL_debug_renderer_info'); return c ? { vendor: e ? c.getParameter(e.UNMASKED_VENDOR_WEBGL) : null, renderer: e ? c.getParameter(e.UNMASKED_RENDERER_WEBGL) : c.getParameter(c.RENDERER) } : null; });
    await page.evaluate(() => document.getElementById('gpuToggle').click());
    assert.ok(gl, 'WebGL2 unavailable in this browser');
    assert.equal(info.backend, 'webgl2', `renderer backend ${info.backend}`);
    assert.ok(info.instances > 0, 'no instances drawn');
    const software = /swiftshader|llvmpipe|softpipe|warp|basic render|software/i.test(`${gl.vendor} ${gl.renderer}`);
    if (gpuMode === 'hardware') assert.equal(software, false, `hardware GPU requested, got software renderer: ${gl.renderer}`);
    return { backend: info.backend, instances: info.instances, renderer: gl.renderer, vendor: gl.vendor, software };
  });

  await check('xss', async () => {
    // CodeQL js/xss-through-dom (#3-#6, PR #57): lab state (file / workspace import, form values) reaches the
    // modal() HTML. Today the import validators keep it numeric; this check bypasses that line of defence on
    // purpose (probe copy, see PROBE_HOOK) and writes hostile text straight into the state, so only the escaping
    // at the HTML boundary is measured. All in ONE synchronous evaluate: the real state is restored before any
    // timer or frame callback can see the hostile one.
    const HOSTILE = `" data-zz-attr="1"><img src=x id=zzXss><b id=zzB>B</b>'&amp;`;
    const { ctx: pctx, page: pp } = await open({ width: 1440, height: 900 }, `${url}xss-probe`);
    const r = await pp.evaluate((P) => {
      const Z = window.__zzProbe;
      const injected = () => document.querySelectorAll('#zzXss, #zzB, [data-zz-attr], #modalBody img').length;
      // [lab, state field, input id, legitimate value shown by a fresh lab]
      const labs = [['water', 'rows', 'waterRows', '16'], ['ca', 'rows', 'caRows', '24'], ['fvm', 'radius', 'fvr_radius', '5']];
      const out = {};
      for (const [name, field, inputId, legit] of labs) {
        const res = {};
        try { Z.show[name](); } finally { res.legit = { value: document.getElementById(inputId)?.getAttribute('value') ?? null, injected: injected() }; Z.closeModal(); }
        const keep = Z.get[name]();
        res.validState = !!keep && String(keep[field]) === legit;
        try {
          Z.set[name]({ ...keep, [field]: P });
          try { Z.show[name](); } catch (e) { res.showError = String(e && e.message || e).slice(0, 120); }
          res.hostile = { value: document.getElementById(inputId)?.getAttribute('value') ?? null, injected: injected() };
        } finally { Z.set[name](keep); Z.closeModal(); }
        out[name] = res;
      }
      // text context: the helper keeps the text exactly (no entity left over, nothing parsed)
      if (Z.escapeHtml) { Z.modal('xss-probe', `<pre id="zzPre">${Z.escapeHtml(P)}</pre>`); out.text = { text: document.getElementById('zzPre')?.textContent ?? null, injected: injected() }; Z.closeModal(); } else out.text = 'escapeHtml missing';
      // download(): active content types must not get a blob: URL; an allowed type still works (control)
      const tryDl = (mime) => { try { Z.download('{}', 'zz-probe', mime); return 'accepted'; } catch (e) { return 'refused'; } };
      out.download = { html: tryDl('text/html'), svg: tryDl('image/svg+xml'), json: tryDl('application/json') };
      return out;
    }, HOSTILE);
    await pctx.close();
    for (const name of ['water', 'ca', 'fvm']) {
      const x = r[name];
      assert.ok(x.validState, `${name}: lab state did not hold the expected legitimate value before the probe`);
      assert.deepEqual(x.legit, { value: { water: '16', ca: '24', fvm: '5' }[name], injected: 0 }, `${name}: legitimate value not shown unchanged ${JSON.stringify(x.legit)}`);
      assert.equal(x.hostile.injected, 0, `${name}: hostile lab text created elements/attributes (HTML injection) ${JSON.stringify(x)}`);
      assert.equal(x.hostile.value, HOSTILE, `${name}: hostile lab text not shown verbatim as the field value ${JSON.stringify(x.hostile)}`);
    }
    assert.deepEqual(r.text, { text: HOSTILE, injected: 0 }, `text context ${JSON.stringify(r.text)}`);
    assert.deepEqual(r.download, { html: 'refused', svg: 'refused', json: 'accepted' }, `download content types ${JSON.stringify(r.download)}`);
    return r;
  });

  await check('filestart', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'golhex-studio-'));
    const f = join(dir, 'index.html');
    writeFileSync(f, html);
    try {
      const { ctx, page: p } = await open({ width: 1440, height: 900 }, pathToFileURL(f).href);
      const t = await runSelftests(p);
      const csp = await p.evaluate(() => window.__cspViolations.length);
      await ctx.close();
      const m = /(\d+)\/(\d+) bestanden/.exec(t);
      assert.ok(m && m[1] === m[2], `file:// self tests ${m && m[0]}`);
      assert.equal(csp, 0, 'CSP violations under file://');
      return m[0];
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  await check('network', async () => {
    const net = requests.filter((u) => /^https?:/.test(u) && !u.startsWith(url));
    assert.deepEqual(net, [], `external requests: ${net}`);
    assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.slice(0, 3)}`);
    return { requestsTotal: requests.length, ownPageLoads: requests.filter((u) => u.startsWith(url)).length };
  });
  const shot = arg('shot', '');
  if (shot) {
    const { ctx, page: p } = await open({ width: 1440, height: 900 });
    await p.waitForTimeout(500);
    await p.screenshot({ path: shot });
    await ctx.close();
  }
} finally {
  await browser.close();
  server.close();
}

const summary = Object.fromEntries(Object.entries(report.checks).map(([k, v]) => [k, v.status]));
console.log(JSON.stringify({ ...report, failures: undefined, summary }, null, 1));
if (report.failures.length) {
  // Re-throw the first assertion so the process dies with ERR_ASSERTION (readable by tooling).
  const f = report.failures[0];
  console.error(`FAILED checks: ${report.failures.map((x) => x.name).join(', ')}`);
  throw f.error;
}
