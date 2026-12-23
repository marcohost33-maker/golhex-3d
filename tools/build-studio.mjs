// Builds the GolHex 3D Field page (STUDIO_NAME, STUDIO_VERSION; studio/dist/index.html) from the UNCHANGED 007acc2 original
// studio/original/GolHex3D_R19_RC1_Central_Studio_2026-12-16.html plus studio/src/ui-hardening.css.
//
// The transform is a fixed list of exact text replacements (each must match its expected number of
// times, otherwise the build fails) + the appended CSS + a recomputed hash-based CSP. Numerical code
// (CA / water / FVM / strict JSON / workspace hashing) is never touched; tests/studio-static.test.ts
// proves byte identity of those regions.
//
//   node tools/build-studio.mjs           check: rebuild in memory, compare with studio/dist/index.html
//   node tools/build-studio.mjs --write   write studio/dist/index.html (+ studio/dist/build.json)
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
export const ORIGINAL_FILE = 'studio/original/GolHex3D_R19_RC1_Central_Studio_2026-12-16.html';
export const ORIGINAL_SHA256 = 'afd6ca0c3f6798e5ccc95969f0f4abfea70cce88b318e0fa19c9da23e35210a7';
export const ORIGINAL_SCRIPT_HASH = 'sha256-Etr4eVOITsYlKaNNH05U/jyH/ccGfKSz5qsIeD3ALfg=';
// Name and SemVer of the Studio line (before 0.3.0: R19.1 .. R19.4). The core stays R19-RC1: the page names it as
// its origin, and files exported by the page keep it as their provenance.
export const STUDIO_NAME = 'GolHex 3D Field';
export const STUDIO_VERSION = '0.3.0';
const CSS_FILE = 'studio/src/ui-hardening.css';
const OUT = 'studio/dist/index.html';
const OUT_META = 'studio/dist/build.json';

const sha256hex = (b) => createHash('sha256').update(b).digest('hex');
const cspHash = (text) => `sha256-${createHash('sha256').update(Buffer.from(text, 'utf8')).digest('base64')}`;

// [description, old, new, expected occurrences]
export const REPLACEMENTS = [
  ['title: studio version, core identity kept at the end (self test checks endsWith R19-RC1)',
    '<title>GolHex 3D · Offline Studio R19-RC1</title>', `<title>${STUDIO_NAME} ${STUDIO_VERSION} · Offline Studio · Kern R19-RC1</title>`, 1],
  ['meta description', '<meta name="description" content="GolHex 3D Offline Studio R19-RC1: ', `<meta name="description" content="${STUDIO_NAME} ${STUDIO_VERSION} (Kern R19-RC1), Offline Studio: `, 1],
  ['header name', '<div class="brand-name">GolHex <em>3D</em> ', '<div class="brand-name">GolHex <em>3D</em> Field ', 1],
  ['header tag', '<span class="tag">R19-RC1 · OFFLINE STUDIO</span>', `<span class="tag">${STUDIO_VERSION} · OFFLINE STUDIO</span>`, 1],
  ['status bar version', '<span>16.12.2026 · R19-RC1 · Standalone ', `<span>${STUDIO_NAME} ${STUDIO_VERSION} · Kern R19-RC1 (16.12.2026) · Standalone `, 1],
  ['about dialog version', '<p><b>GolHex 3D Standalone R19-RC1 · 2026-12-16</b>', `<p><b>${STUDIO_NAME} ${STUDIO_VERSION} · Kern R19-RC1 · 2026-12-16</b>`, 1],
  ['skip link as first focus stop (absolute, outside the grid flow)',
    '<body>\n<div class="app">', '<body>\n<div class="app"><a class="skip-link" href="#scene">Zum 3D-Feld springen</a>', 1],
  ['style attr -> class: worker switch', '<input type="checkbox" id="workerSwitch" style="width:auto;vertical-align:middle"', '<input type="checkbox" id="workerSwitch" class="u-inline-check"', 1],
  ['style attr -> class: inline check fields', '<label class="field" style="grid-template-columns:auto 1fr;align-items:center"', '<label class="field u-field-inline"', 2],
  ['style attr -> class: 19px checkboxes', ' style="width:19px;height:19px;margin:0;accent-color:var(--a)"', ' class="u-check19"', 2],
  ['style attr -> class: help button', '<button id="helpBtn" style="width:100%">', '<button id="helpBtn" class="u-full">', 1],
  ['style attr -> CSS: mission progress start width', '<span id="missionProgress" style="width:0%">', '<span id="missionProgress">', 1],
  ['style attr -> class: kv spacing', '<div class="kv" style="margin-bottom:12px">', '<div class="kv u-mb12">', 1],
  ['style attr -> class: lab buttons span the grid', 'class="primary" style="grid-column:1/-1"', 'class="primary u-span-all"', 4],
  ['style attr -> class: lab canvases (inside script templates)', ' style="width:100%;height:auto;display:block"', ' class="u-canvas-fluid"', 2],
  ['no account name in the artefact: repository-relative source', '<code>marcohost33-maker/golhex-3d/docs/ROADMAP.md</code>', '<code>golhex-3d: docs/ROADMAP.md</code>', 1],
  ['generator meta', '<meta name="viewport" ', `<meta name="generator" content="${STUDIO_NAME} ${STUDIO_VERSION} (Kern R19-RC1 ${ORIGINAL_SHA256.slice(0, 12)}, tools/build-studio.mjs)">\n<meta name="viewport" `, 1],
  // R19.4 HTML boundary (CodeQL js/xss-through-dom #3-#6): modal() puts its body into innerHTML, the only
  // HTML sink of the script. Every dynamic ${...} in a modal() body is escaped; literal-only interpolations
  // stay (list in tests/studio-static.test.ts S8). The values are numbers today (import validators), the
  // escaping makes the dialog safe without relying on them. Plain strings: ${...} below is literal text.
  ['xss: escapeHtml helper next to the only HTML sink (escapes & < > " \')',
    'let previousFocus=null;function modal(title,body){',
    'let previousFocus=null;function escapeHtml(v){return String(v).replace(/[&<>"\']/g,c=>({\'&\':\'&amp;\',\'<\':\'&lt;\',\'>\':\'&gt;\',\'"\':\'&quot;\',"\'":\'&#39;\'})[c])}function modal(title,body){', 1],
  ['xss: water lab rows', '${waterLab.rows}', '${escapeHtml(waterLab.rows)}', 1],
  ['xss: water lab cols', '${waterLab.cols}', '${escapeHtml(waterLab.cols)}', 1],
  ['xss: water lab layers', '${waterLab.layers}', '${escapeHtml(waterLab.layers)}', 1],
  ['xss: water lab c', '${waterLab.c}', '${escapeHtml(waterLab.c)}', 1],
  ['xss: water lab layer max', '${waterLab.layers-1}', '${escapeHtml(waterLab.layers-1)}', 1],
  ['xss: CA lab rows', '${caLab.rows}', '${escapeHtml(caLab.rows)}', 1],
  ['xss: CA lab cols', '${caLab.cols}', '${escapeHtml(caLab.cols)}', 1],
  ['xss: FVM lab parameter values', '${fvrLab[k]}', '${escapeHtml(fvrLab[k])}', 1],
  ['xss: FVM lab layer max', '${fvrLab.layers-1}', '${escapeHtml(fvrLab.layers-1)}', 1],
  ['xss: FVM lab layer start', '${Math.floor(fvrLab.layers/2)}', '${escapeHtml(Math.floor(fvrLab.layers/2))}', 1],
  ['xss: mesh audit shells', '${components.components}', '${escapeHtml(components.components)}', 1],
  ['xss: mesh audit triangles', '${surface.triangles}', '${escapeHtml(surface.triangles)}', 1],
  ['xss: mesh audit vertices', '${surface.vertices}', '${escapeHtml(surface.vertices)}', 1],
  ['xss: mesh audit Euler', '${components.badEuler}', '${escapeHtml(components.badEuler)}', 1],
  ['xss: mesh audit volume', '${components.badVolume}', '${escapeHtml(components.badVolume)}', 1],
  ['xss: self test summary', '<strong>${good}/${tests.length} bestanden</strong>', '<strong>${escapeHtml(good)}/${escapeHtml(tests.length)} bestanden</strong>', 1],
  ['xss: self test lines (names + error messages)', "${tests.join('\\n')}", "${escapeHtml(tests.join('\\n'))}", 1],
  ['xss: worker consistency count', 'PASS – ${passes}/30', 'PASS – ${escapeHtml(passes)}/30', 1],
  // The desktop action bar scrolls sideways. Browsers leave a focused button alone that is already partly visible,
  // so with wide fonts (Linux) keyboard focus landed on a half hidden button.
  ['a11y: focus in the action bar scrolls the button fully into view',
    'function status(m,err=false){',
    "document.querySelector('.top-actions').addEventListener('focusin',e=>e.target.scrollIntoView({block:'nearest',inline:'nearest'}));function status(m,err=false){", 1],
  // download() hands a blob: URL to <a href download>. Only non-active types (all current callers): a future
  // text/html or SVG export would otherwise open same-origin where a browser ignores the download attribute.
  ['download: content-type allowlist before the blob: URL',
    'function download(bytes,name,mime){const blob=bytes instanceof Blob?bytes:new Blob([bytes],{type:mime});let url=URL.createObjectURL(blob),',
    'function download(bytes,name,mime){const blob=bytes instanceof Blob?bytes:new Blob([bytes],{type:mime});if(![\'application/json\',\'text/csv;charset=utf-8\',\'image/png\',\'model/gltf-binary\'].includes(blob.type))throw Error(\'Export blockiert: Dateityp nicht freigegeben\');let url=URL.createObjectURL(blob),', 1],
];

const count = (hay, needle) => { let n = 0, i = 0; while ((i = hay.indexOf(needle, i)) >= 0) { n++; i += needle.length; } return n; };
const one = (re, text, what) => { const m = [...text.matchAll(re)]; if (m.length !== 1) throw new Error(`expected exactly one ${what}, found ${m.length}`); return m[0]; };
// Body of the single raw-text block <script>/<style>. HTML tag names are case-insensitive and allow
// whitespace/attributes before '>', so every start tag is counted that way (a second <SCRIPT>, <script >
// or <script type=..> must not slip past the "exactly one" invariant; CodeQL js/bad-tag-filter). The one
// block must then be the plain lowercase form this transform and the CSP hash are written for.
const rawBlock = (text, tag) => {
  const opens = [...text.matchAll(new RegExp(`<${tag}(?=[\\s/>])[^>]*>`, 'gi'))];
  if (opens.length !== 1) throw new Error(`expected exactly one <${tag}> block, found ${opens.length} start tags (any case)`);
  if (opens[0][0] !== `<${tag}>`) throw new Error(`the <${tag}> block must be written exactly as <${tag}>, found ${opens[0][0]}`);
  const closes = [...text.matchAll(new RegExp(`</${tag}[\\s>]`, 'gi'))];
  if (closes.length !== 1) throw new Error(`expected exactly one <${tag}> block, found ${closes.length} end tags (any case)`);
  return one(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g'), text, `<${tag}> block`)[1];
};

/**
 * Pure transform. Returns { html: Buffer, meta }. Throws on any unexpected input shape.
 *
 * opts.verifyOriginal (default true): the input must carry the pinned R19-RC1 script (positive control
 * of the hash function against ORIGINAL_SCRIPT_HASH, and the exact original CSP). Only the
 * discrimination runs (tools/studio-check.mjs --from-source) pass false: they mutate the original's
 * script on purpose, and the check must then die in the browser at its own assertion, not here.
 * With false the original CSP must still have the exact original shape; only its script hash may differ.
 */
export function buildStudio(originalBytes, css = readFileSync(join(root, CSS_FILE), 'utf8'), { verifyOriginal = true } = {}) {
  const original = new TextDecoder('utf-8', { fatal: true }).decode(originalBytes);
  // Positive control of the hash function: it must reproduce the original's own script hash.
  const origScript = rawBlock(original, 'script');
  if (verifyOriginal && cspHash(origScript) !== ORIGINAL_SCRIPT_HASH) throw new Error(`CSP hash function does not reproduce the original script hash (${cspHash(origScript)})`);
  let html = original;
  const applied = [];
  for (const [desc, oldText, newText, expected] of REPLACEMENTS) {
    const n = count(html, oldText);
    if (n !== expected) throw new Error(`replacement "${desc}": expected ${expected} match(es), found ${n}`);
    html = html.split(oldText).join(newText);
    applied.push({ desc, count: n });
  }
  if (count(html, '</style>') !== 1) throw new Error('expected exactly one </style>');
  if (css.includes('</style') || css.includes('<')) throw new Error('CSS must not contain markup');
  html = html.replace('</style>', `${css}</style>`);
  if (/\sstyle="/.test(html)) throw new Error('an inline style attribute survived the transform');
  const script = rawBlock(html, 'script');
  const style = rawBlock(html, 'style');
  const cspOld = one(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/g, html, 'CSP meta')[1];
  const expectedOld = `default-src 'none'; connect-src 'none'; script-src '${verifyOriginal ? ORIGINAL_SCRIPT_HASH : /script-src '(sha256-[A-Za-z0-9+/=]{44})'/.exec(cspOld)?.[1]}'; worker-src blob:; style-src 'unsafe-inline'; img-src data: blob:; object-src 'none'; base-uri 'none'; form-action 'none'`;
  if (cspOld !== expectedOld) throw new Error(`unexpected CSP in the original: ${cspOld}`);
  const csp = `default-src 'none'; connect-src 'none'; script-src '${cspHash(script)}'; worker-src blob:; style-src '${cspHash(style)}'; img-src data: blob:; object-src 'none'; base-uri 'none'; form-action 'none'`;
  html = html.replace(`content="${cspOld}"`, `content="${csp}"`);
  const out = Buffer.from(html, 'utf8');
  return {
    html: out,
    meta: {
      studioName: STUDIO_NAME,
      studioVersion: STUDIO_VERSION,
      original: { file: ORIGINAL_FILE, sha256: sha256hex(originalBytes) },
      css: { file: CSS_FILE, sha256: sha256hex(Buffer.from(css, 'utf8')) },
      output: { file: OUT, sha256: sha256hex(out), bytes: out.length },
      csp,
      replacements: applied,
    },
  };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const originalBytes = readFileSync(join(root, ORIGINAL_FILE));
  const got = sha256hex(originalBytes);
  if (got !== ORIGINAL_SHA256) { console.error(`original pin mismatch: ${got}`); process.exit(1); }
  const { html, meta } = buildStudio(originalBytes);
  const metaText = `${JSON.stringify(meta, null, 2)}\n`;
  if (process.argv.includes('--write')) {
    mkdirSync(join(root, 'studio/dist'), { recursive: true });
    for (const [file, data] of [[OUT, html], [OUT_META, metaText]]) {
      const tmp = join(root, `${file}.tmp`);
      writeFileSync(tmp, data);
      renameSync(tmp, join(root, file));
    }
    console.log(`wrote ${OUT} sha256 ${meta.output.sha256} (${meta.output.bytes} bytes)`);
  } else {
    let ok = true;
    for (const [file, data] of [[OUT, html], [OUT_META, Buffer.from(metaText)]]) {
      let cur = null;
      try { cur = readFileSync(join(root, file)); } catch { /* missing */ }
      if (!cur || !cur.equals(Buffer.from(data))) { console.error(`${file} is not reproducible from the original + transform (run with --write)`); ok = false; }
    }
    if (!ok) process.exit(1);
    console.log(`OK ${OUT} reproducible, sha256 ${meta.output.sha256}`);
  }
}
