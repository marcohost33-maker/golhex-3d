import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * Static gates for the GolHex 3D Studio line (studio/, GolHex 3D Field, built from the unchanged 007acc2
 * R19-RC1 original by tools/build-studio.mjs). Browser behaviour is checked by tools/studio-check.mjs.
 *
 *  S1 the original is byte-identical to the 007acc2 handoff (sha256 pin) and provenance names it
 *  S2 studio/dist/index.html is byte-reproducible from original + transform (no hand edits)
 *  S3 CSP: no 'unsafe-*', script-src/style-src hashes equal the hashes of the actual blocks,
 *     no inline style attribute, no inline event handler attribute, no external URL in src/href
 *  S4 numerical parity: the protected engine regions (seeding, oneStep, water, CA, FVM reference,
 *     strict JSON + workspace hashing) are byte-identical to the original, and the whole script
 *     differs from the original ONLY by the declared script-affecting replacements
 *  S5 no alert/confirm/prompt calls; no local path or account name in the artefact
 *  S10 name + version visible in title, header, status bar, about dialog and generator meta; always dark
 */
function repoRoot(): string {
  let current = dirname(fileURLToPath(import.meta.url));
  for (let depth = 0; depth < 8; depth += 1) {
    if (existsSync(join(current, 'package.json')) && existsSync(join(current, 'studio', 'original'))) return current;
    current = dirname(current);
  }
  throw new Error('repository root not found');
}
const root = repoRoot();
const ORIGINAL = join(root, 'studio/original/GolHex3D_R19_RC1_Central_Studio_2026-12-16.html');
const DIST = join(root, 'studio/dist/index.html');
const PIN = 'afd6ca0c3f6798e5ccc95969f0f4abfea70cce88b318e0fa19c9da23e35210a7';
const sha256 = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex');
const cspHash = (s: string): string => `sha256-${createHash('sha256').update(Buffer.from(s, 'utf8')).digest('base64')}`;
const block = (html: string, tag: 'script' | 'style'): string => {
  const all = [...html.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g'))];
  assert.equal(all.length, 1, `exactly one <${tag}> block`);
  return all[0]![1]!;
};
const original = readFileSync(ORIGINAL);
const dist = readFileSync(DIST);
const originalText = original.toString('utf8');
const distText = dist.toString('utf8');

type Build = {
  buildStudio: (b: Buffer, css?: string, opts?: { verifyOriginal?: boolean }) => { html: Buffer; meta: { output: { sha256: string } } };
  REPLACEMENTS: Array<[string, string, string, number]>;
};
const loadBuild = async (): Promise<Build> => (await import(pathToFileURL(join(root, 'tools/build-studio.mjs')).href)) as Build;

// [start marker, end marker] in source order; both must exist exactly once.
const PROTECTED: Array<[string, string]> = [
  ['function prngSeed(', 'function syncSlice('],
  ['function oneStep(', 'function canAdvance('],
  ['const WATER_CONTRACT=', 'let waterLab='],
  ['const CA_SCHEMA=', 'let caLab='],
  ['const FVR_SCHEMA=', 'let fvrLab='],
  ['function strictScientificJSON(', 'function wsCapture('],
];
function region(text: string, [a, b]: [string, string]): { start: number; end: number; body: string } {
  const start = text.indexOf(a);
  assert.ok(start >= 0 && text.indexOf(a, start + 1) < 0, `marker ${a} must occur exactly once`);
  const end = text.indexOf(b, start);
  assert.ok(end > start && text.indexOf(b, end + 1) < 0, `marker ${b} must occur exactly once after ${a}`);
  return { start, end, body: text.slice(start, end) };
}

test('S1 original is the pinned 007acc2 R19-RC1 artefact and provenance names it', () => {
  assert.equal(sha256(original), PIN);
  const prov = JSON.parse(readFileSync(join(root, 'studio/PROVENANCE.json'), 'utf8')) as { original: { sha256: string }; chain: Array<{ release: string; htmlSha256: string }> };
  assert.equal(prov.original.sha256, PIN);
  assert.equal(prov.chain.at(-1)?.release, 'R19-RC1');
  assert.equal(prov.chain.at(-1)?.htmlSha256, PIN);
  assert.equal(prov.chain[0]?.release, 'R17');
});

test('S2 dist is byte-reproducible from original + transform', async () => {
  const { buildStudio } = await loadBuild();
  const built = buildStudio(original);
  assert.equal(sha256(built.html), sha256(dist), 'studio/dist/index.html differs from a fresh build (run node tools/build-studio.mjs --write)');
  const meta = JSON.parse(readFileSync(join(root, 'studio/dist/build.json'), 'utf8')) as { output: { sha256: string } };
  assert.equal(meta.output.sha256, sha256(dist));
});

test('S3 CSP is hash-based, without unsafe-*, and matches the actual blocks', () => {
  const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(distText)?.[1];
  assert.ok(csp, 'CSP meta present');
  assert.doesNotMatch(csp, /unsafe-/);
  const dir = (name: string): string => csp.split(';').map((s) => s.trim()).find((s) => s.startsWith(`${name} `)) ?? '';
  assert.equal(dir('script-src'), `script-src '${cspHash(block(distText, 'script'))}'`);
  assert.equal(dir('style-src'), `style-src '${cspHash(block(distText, 'style'))}'`);
  for (const d of ["default-src 'none'", "connect-src 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'none'"]) assert.ok(csp.includes(d), d);
  assert.doesNotMatch(distText, /\sstyle\s*=\s*["']/, 'no inline style attribute (markup or script templates)');
  assert.doesNotMatch(distText.replace(block(distText, 'script'), ''), /\son[a-z]+\s*=\s*["']/i, 'no inline event handler attribute in the markup');
  assert.doesNotMatch(distText, /\s(?:src|href)\s*=\s*["'](?:https?:)?\/\//i, 'no external src/href');
});

test('S4 numerical engine regions are byte-identical; script differs only by declared replacements', async () => {
  const os = block(originalText, 'script');
  const ds = block(distText, 'script');
  for (const pair of PROTECTED) {
    const o = region(os, pair);
    const d = region(ds, pair);
    assert.ok(o.body.length > 200, `region ${pair[0]} unexpectedly small`);
    assert.equal(sha256(d.body), sha256(o.body), `protected region ${pair[0]} changed`);
  }
  const { REPLACEMENTS } = await loadBuild();
  let expected = os;
  for (const [desc, oldText, newText] of REPLACEMENTS) {
    if (!os.includes(oldText)) continue; // markup-only replacement
    for (const pair of PROTECTED) {
      const r = region(os, pair);
      assert.ok(!r.body.includes(oldText), `replacement "${desc}" would touch protected region ${pair[0]}`);
    }
    expected = expected.split(oldText).join(newText);
  }
  assert.equal(sha256(ds), sha256(expected), 'the script differs from the original beyond the declared replacements');
});

test('S6 verifyOriginal: default rejects a mutated original script; false (DK path only) rebuilds its CSP hash and still pins the CSP shape', async () => {
  const { buildStudio } = await loadBuild();
  const mutated = Buffer.from(originalText.replace("if(e.key==='Escape'){e.preventDefault();closeModal();return}", "if(e.key==='Escape'){e.preventDefault();return}"), 'utf8');
  assert.notEqual(sha256(mutated), PIN, 'mutation applied');
  assert.throws(() => buildStudio(mutated), /does not reproduce the original script hash/);
  const built = buildStudio(mutated, undefined, { verifyOriginal: false }).html.toString('utf8');
  // plain substring, no RegExp built from data (CodeQL js/incomplete-sanitization on the former escape)
  assert.ok(built.includes(`script-src '${cspHash(block(built, 'script'))}'`), 'rebuilt CSP carries the hash of the mutated script');
  // positive control: verifyOriginal:false on the untouched original gives the pinned dist byte for byte
  assert.equal(sha256(buildStudio(original, undefined, { verifyOriginal: false }).html), sha256(dist));
  const otherCsp = Buffer.from(originalText.replace("style-src 'unsafe-inline'", "style-src 'self'"), 'utf8');
  assert.throws(() => buildStudio(otherCsp, undefined, { verifyOriginal: false }), /unexpected CSP in the original/);
});

test('S7 exactly one script/style block, counted case-insensitively and with tag whitespace (CodeQL js/bad-tag-filter)', async () => {
  const { buildStudio } = await loadBuild();
  // positive control: the untouched original still builds
  assert.equal(sha256(buildStudio(original).html), sha256(dist));
  for (const extra of ['<SCRIPT>boot()</SCRIPT>', '<script >boot()</script >', '<Script type="module">boot()</sCript>', '<STYLE>p{}</STYLE>']) {
    const smuggled = Buffer.from(originalText.replace('</body>', `${extra}\n</body>`), 'utf8');
    assert.notEqual(sha256(smuggled), PIN, `injection applied: ${extra}`);
    assert.throws(() => buildStudio(smuggled), /expected exactly one <(script|style)> block/, `second block accepted: ${extra}`);
  }
});

// ---- S8/S9: HTML injection (CodeQL js/xss-through-dom #3-#6 on PR #57) ----------------------------------
// A tiny scanner for the single classic script: quoted strings, template literals (with nested ${...}) and
// brackets. Regex literals are not modelled; inside modal() arguments there are none, and an unbalanced
// scan fails the test (fail closed) instead of skipping a call.
// exprs: the ${...} texts; before: the template's literal text from its backtick up to that ${ (HTML context),
// with every earlier ${...} replaced by one letter, so quotes inside an expression cannot shift the context
type Template = { exprs: string[]; before: string[] };
function skipQuoted(s: string, i: number): number {
  const q = s[i];
  for (i += 1; i < s.length; i += 1) {
    if (s[i] === '\\') { i += 1; continue; }
    if (s[i] === q) return i + 1;
  }
  throw new Error('unterminated string literal');
}
// i = first character after the opening backtick; returns the index after the closing backtick
function scanTemplate(s: string, i: number, out: Template): number {
  let from = i;
  let literal = '';
  for (; i < s.length; i += 1) {
    if (s[i] === '\\') { i += 1; continue; }
    if (s[i] === '`') return i + 1;
    if (s[i] === '$' && s[i + 1] === '{') {
      const end = scanBalanced(s, i + 2);
      out.exprs.push(s.slice(i + 2, end));
      literal += s.slice(from, i);
      out.before.push(literal);
      literal += 'x';
      i = end;
      from = end + 1;
    }
  }
  throw new Error('unterminated template literal');
}
// i = first character after an opening bracket; returns the index of the matching closing bracket.
// commas: if given, receives the indices of top-level commas.
function scanBalanced(s: string, i: number, commas?: number[]): number {
  let depth = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === "'" || c === '"') { i = skipQuoted(s, i); continue; }
    if (c === '`') { i = scanTemplate(s, i + 1, { exprs: [], before: [] }); continue; }
    if (c === '(' || c === '{' || c === '[') depth += 1;
    else if (c === ')' || c === '}' || c === ']') { if (depth === 0) return i; depth -= 1; } else if (c === ',' && depth === 0) commas?.push(i);
    i += 1;
  }
  throw new Error('unbalanced expression');
}
// true only if the WHOLE expression is one escapeHtml(...) call (not escapeHtml('')+x, not escapeHtml(x).y)
function isEscapeCall(expr: string): boolean {
  const e = expr.trim();
  if (!e.startsWith('escapeHtml(')) return false;
  return scanBalanced(e, 'escapeHtml('.length) === e.length - 1;
}
// Interpolations in modal() bodies that may stay unescaped: built ONLY from literals in the code. Exact text,
// so any change inside them (e.g. dropping escapeHtml from fvrLab[k]) makes them unknown again.
const MODAL_CONSTANT_EXPRESSIONS = new Set([
  "waterLab.boundary==='edge'?'selected':''",
  "waterLab.boundary==='torus'?'selected':''",
  "CA_RULES.map(r=>`<option value=\"${r}\">${r.toUpperCase().replace('S','/S')}</option>`).join('')",
  "[['radius','Radius',2,16,1],['layers','Schichten',1,8,1],['a','Hexkante a',.01,100,'any'],['h','Höhe h',.01,100,'any'],['D','Diffusion D',0,100,'any'],['dt','Zeitschritt Δτ',0,100,'any']].map(([k,label,min,max,step])=>`<label>${label}<input id=\"fvr_${k}\" type=\"number\" min=\"${min}\" max=\"${max}\" step=\"${step}\" value=\"${escapeHtml(fvrLab[k])}\"></label>`).join('')",
  "stack?'3D-Schichtenstapel':'Einzelschnitt'",
  "surface.ok?'PASS':'FAIL'",
]);
type ModalCall = { at: number; title: string; body: string };
function modalCalls(script: string): ModalCall[] {
  const calls: ModalCall[] = [];
  for (const m of script.matchAll(/(?<![\w.$])modal\(/g)) {
    if (script.slice(Math.max(0, m.index - 9), m.index) === 'function ') continue; // the definition
    const open = m.index + m[0].length;
    const commas: number[] = [];
    const close = scanBalanced(script, open, commas);
    assert.equal(commas.length, 1, `modal() call at ${m.index} must have exactly two arguments`);
    calls.push({ at: m.index, title: script.slice(open, commas[0]).trim(), body: script.slice(commas[0]! + 1, close).trim() });
  }
  return calls;
}
// HTML escaping is only correct in element text and in the QUOTED value of an inert attribute. This is an
// allowlist: a context the walker does not recognise is a violation (tag name, attribute name, unquoted value
// with or without a prefix, URL / srcdoc / style / event attribute, raw text, foreign content, comment).
// It models the plain markup of the dialogs, not HTML in general.
const INERT_ATTRIBUTE = /^(?:value|title|alt|placeholder|min|max|step|id|class|for|aria-label|data-[a-z-]+)$/;
const OPAQUE_ELEMENT = /^(?:script|style|textarea|title|iframe|noscript|noembed|noframes|xmp|plaintext|template|svg|math)$/;
type HtmlContext = 'text' | 'quoted' | 'attribute name' | `unsafe: ${string}`;
function htmlContext(before: string): HtmlContext {
  let i = 0;
  for (;;) {
    const lt = before.indexOf('<', i);
    if (lt < 0) return 'text';
    const tag = /^<(\/?)([a-z][a-z0-9-]*)(?=[\s/>])/i.exec(before.slice(lt));
    if (!tag) return 'unsafe: tag name, comment or unknown markup';
    i = lt + tag[0].length;
    for (;;) {
      const rest = before.slice(i);
      const close = /^[\s/]*>/.exec(rest);
      if (close) { i += close[0].length; break; }
      const done = /^[\s/]+[a-z][\w:-]*(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>=`]+))?(?=[\s/>])/i.exec(rest);
      if (done) { i += done[0].length; continue; }
      const open = /^[\s/]+([a-z][\w:-]*)\s*=\s*(?:"[^"]*|'[^']*)$/i.exec(rest);
      if (open) return INERT_ATTRIBUTE.test(open[1]!.toLowerCase()) ? 'quoted' : `unsafe: attribute ${open[1]!}`;
      return /^\s+$/.test(rest) ? 'attribute name' : 'unsafe: unquoted value or part of a name';
    }
    const name = tag[2]!.toLowerCase();
    if (!tag[1] && OPAQUE_ELEMENT.test(name)) {
      // HTML: the end tag name must be followed by white space, "/" or ">"; </scriptx> does not close <script>
      const end = before.slice(i).search(new RegExp(`</${name}(?=[\\s/>])`, 'i'));
      if (end < 0) return `unsafe: inside <${name}>`;
      i += end;
    }
  }
}
function modalViolations(script: string): { calls: number; bad: string[] } {
  const calls = modalCalls(script);
  const bad: string[] = [];
  for (const c of calls) {
    if (/^'[^'\\]*'$/.test(c.body)) continue; // plain string literal without interpolation
    if (!(c.body.startsWith('`') && c.body.endsWith('`'))) { bad.push(`@${c.at} body is not a literal: ${c.body.slice(0, 80)}`); continue; }
    const t: Template = { exprs: [], before: [] };
    if (scanTemplate(c.body, 1, t) !== c.body.length) { bad.push(`@${c.at} body is more than one template literal`); continue; }
    t.exprs.forEach((e, k) => {
      const constant = MODAL_CONSTANT_EXPRESSIONS.has(e);
      if (!isEscapeCall(e) && !constant) bad.push(`@${c.at} unescaped \${${e.slice(0, 120)}}`);
      const where = htmlContext(t.before[k]!);
      // only a literal-only constant ('selected' or '') may stand where an attribute name goes
      if (where !== 'text' && where !== 'quoted' && !(constant && where === 'attribute name')) bad.push(`@${c.at} ${where}: \${${e.slice(0, 80)}}`);
    });
  }
  return { calls: calls.length, bad };
}
const HTML_SINK = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|createContextualFragment|DOMParser|srcdoc|setHTMLUnsafe|parseHTMLUnsafe)\b|document\.write/g;
const HOSTILE = `" data-zz-attr="1"><img src=x id=zzXss><b id=zzB>B</b>'&amp;`;
const decodeEntities = (s: string): string => s.replace(/&(amp|lt|gt|quot|#39);/g, (_m, n: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[n] ?? '');

test('S8 no file/DOM/state text reaches modal() HTML unescaped; one HTML sink only; escapeHtml escapes all five meta-characters', async () => {
  const { buildStudio } = await loadBuild();
  // the freshly built page (S2 pins dist to it): a mutated transform is seen here without a rebuild
  const script = block(buildStudio(original).html.toString('utf8'), 'script');
  // (a) exactly one HTML-parsing sink in the whole script: the dialog body; the title is text
  const sinks = [...script.matchAll(HTML_SINK)].map((m) => script.slice(Math.max(0, m.index - 15), m.index + m[0].length + 6));
  assert.deepEqual(sinks, ["$('modalBody').innerHTML=body;"], `HTML sinks: ${JSON.stringify(sinks)}`);
  assert.equal(script.split("$('modalTitle').textContent=title;").length - 1, 1, 'dialog title must be set as text');
  // (b) every modal() body is a literal whose interpolations are escapeHtml(...) or literal-only constants
  const { calls, bad } = modalViolations(script);
  assert.ok(calls >= 10, `expected at least 10 modal() calls, found ${calls}`);
  assert.deepEqual(bad, [], `unsafe interpolation in a modal() body:\n${bad.join('\n')}`);
  // the checker itself: each forger below must be caught, the legitimate forms must pass
  const probe = (body: string): string[] => modalViolations(`modal('t',${body});`).bad;
  for (const forged of ['`<p>${x}</p>`', '`<p>${escapeHtml(\'\')+x}</p>`', '`<p>${escapeHtml(x).trim()}</p>`', '`<input value=${escapeHtml(x)}>`',
    '`<a href="${escapeHtml(x)}">`', '`<img src=\'${escapeHtml(x)}\'>`', '`<b onclick="${escapeHtml(x)}">`', '`<b style="${escapeHtml(x)}">`',
    '`<script>${escapeHtml(x)}</script>`', '`<STYLE>${escapeHtml(x)}</STYLE>`', 'x', '\'<p>\'+x',
    // review 2026-12-17 (GH-S8-F1): accepted by the former denylist
    '`<input value=pre${escapeHtml(x)}>`', '`<p ${escapeHtml(x)}="1">`', '`<${escapeHtml(x)}>`', '`<iframe srcdoc="${escapeHtml(x)}">`',
    // variants of the same class
    '`<p data-${escapeHtml(x)}="1">`', '`</${escapeHtml(x)}>`', '`<h${escapeHtml(x)}>`', '`<object data="${escapeHtml(x)}">`', '`<a ping="${escapeHtml(x)}">`',
    '`<!--${escapeHtml(x)}-->`', '`<svg><a>${escapeHtml(x)}</a></svg>`', '`<p title="a>b" onclick="${escapeHtml(x)}">`',
    '`<p title="${escapeHtml(y+\'"\')}" onclick="${escapeHtml(x)}">`', '`<input value="${escapeHtml(y)}"${escapeHtml(x)}>`',
    // review 2026-12-23: a longer tag name does not close raw text
    '`<script>1</scriptx>${escapeHtml(x)}</script>`', '`<style>p{}</style-x>${escapeHtml(x)}</style>`',
    '`<option ${x?\'selected\':\'\'}>`', '`<a href="${stack?\'3D-Schichtenstapel\':\'Einzelschnitt\'}">`']) {
    assert.ok(probe(forged).length > 0, `checker accepted a forger: ${forged}`);
  }
  for (const legit of ['`<p>${escapeHtml(x)}</p>`', '`<input value="${escapeHtml(x)}">`', '`<p title=\'${escapeHtml(x)}\'>${escapeHtml(y)}</p>`', '\'<p>fest</p>\'',
    '`<style>p{}</style><p>${escapeHtml(x)}</p>`', '`<p title="a>b">${escapeHtml(x)}</p>`', '`<input disabled value="pre ${escapeHtml(x)}" min=1>${escapeHtml(y)}`',
    '`<p title="${escapeHtml(y+\'"\')}">${escapeHtml(x)}</p>`', '`<option ${waterLab.boundary===\'edge\'?\'selected\':\'\'}>`', '`<p>${stack?\'3D-Schichtenstapel\':\'Einzelschnitt\'}</p>`']) {
    assert.deepEqual(probe(legit), [], `checker rejected a legitimate form: ${legit}`);
  }
  // (c) the helper exists once and escapes & < > " ' (behaviour, run in an empty VM context)
  assert.equal(script.split('function escapeHtml(').length - 1, 1, 'escapeHtml must be declared exactly once');
  assert.doesNotMatch(script, /(?<![\w.$])escapeHtml\s*=(?!=)/, 'escapeHtml must not be reassigned');
  // the helper holds a regex literal (not modelled by the scanner): take it up to the adjacent modal()
  const start = script.indexOf('function escapeHtml(');
  const end = script.indexOf('function modal(title,body){', start);
  assert.ok(start >= 0 && end > start && end - start < 400, 'escapeHtml must sit directly before modal()');
  const src = script.slice(start, end);
  const { runInNewContext } = await import('node:vm');
  const esc = (v: unknown): string => runInNewContext(`${src}\nescapeHtml(v)`, { v }) as string;
  const out = esc(HOSTILE);
  assert.doesNotMatch(out, /[<>"']/, `meta-character survived: ${out}`);
  assert.doesNotMatch(out, /&(?!(?:amp|lt|gt|quot|#39);)/, `raw & survived: ${out}`);
  assert.equal(decodeEntities(out), HOSTILE, 'escaping must be lossless (text shows exactly as given)');
  // positive control: legitimate text and numbers are unchanged
  for (const ok of ['Wasser 16 · Δτ 0.0625 – Schicht 3/8', '16', '0.0625']) assert.equal(esc(ok), ok);
  assert.equal(esc(16), '16');
  assert.equal(esc(0.0625), '0.0625');
});

test('S9 download() only hands out non-active content types (no text/html, SVG, XML) through the blob: href', async () => {
  const { buildStudio } = await loadBuild();
  const script = block(buildStudio(original).html.toString('utf8'), 'script');
  const start = script.indexOf('function download(bytes,name,mime){');
  assert.ok(start >= 0 && script.indexOf('function download(', start + 1) < 0, 'download() declared exactly once');
  const body = script.slice(start, scanBalanced(script, script.indexOf('{', start) + 1) + 1);
  const guard = /if\(!\[((?:'[^'\\]*',?)+)\]\.includes\(blob\.type\)\)throw /.exec(body);
  assert.ok(guard, 'download() has no content-type allowlist guard');
  assert.ok(guard.index < body.indexOf('URL.createObjectURL('), 'the guard must run before the blob: URL is created');
  const types = guard[1]!.split(',').map((s) => s.trim().slice(1, -1));
  assert.deepEqual(types.sort(), ['application/json', 'image/png', 'model/gltf-binary', 'text/csv;charset=utf-8'], `allowlist ${types}`);
  for (const t of types) assert.doesNotMatch(t, /html|svg|xml|javascript|ecmascript/i, `active type allowed: ${t}`);
  // positive control: every download() caller uses an allowed type (the PNG blob comes from toBlob 'image/png')
  const callerTypes = [...script.matchAll(/,'([a-z]+\/[a-z0-9.+-]+(?:;charset=utf-8)?)'\)/g)].map((m) => m[1]!).filter((t) => /^(application|text|image|model)\//.test(t));
  assert.ok(callerTypes.length >= 10, `too few typed download() calls found: ${callerTypes.length}`);
  for (const t of callerTypes) assert.ok(types.includes(t), `a caller uses a type outside the allowlist: ${t}`);
});

test('S10 GolHex 3D Field <version> is visible with its core R19-RC1; no light theme rule', () => {
  const meta = JSON.parse(readFileSync(join(root, 'studio/dist/build.json'), 'utf8')) as { studioName: string; studioVersion: string };
  const prov = JSON.parse(readFileSync(join(root, 'studio/PROVENANCE.json'), 'utf8')) as { derived: { name: string; release: string } };
  assert.equal(meta.studioName, 'GolHex 3D Field');
  assert.match(meta.studioVersion, /^\d+\.\d+\.\d+$/);
  assert.deepEqual([prov.derived.name, prov.derived.release], [meta.studioName, meta.studioVersion], 'PROVENANCE.json names another build');
  const full = `${meta.studioName} ${meta.studioVersion}`;
  for (const [where, text] of [
    ['title', `<title>${full} · Offline Studio · Kern R19-RC1</title>`],
    ['header', `<div class="brand-name">GolHex <em>3D</em> Field <span class="tag">${meta.studioVersion} · OFFLINE STUDIO</span>`],
    ['status bar', `<span>${full} · Kern R19-RC1 (16.12.2026) · Standalone `],
    ['about dialog', `<p><b>${full} · Kern R19-RC1 · 2026-12-16</b>`],
    ['generator', `<meta name="generator" content="${full} (Kern R19-RC1 `],
  ] as const) assert.equal(distText.split(text).length - 1, 1, `${where}: expected exactly once: ${text}`);
  const light = /prefers-color-scheme|color-scheme\s*:\s*(?:only\s+)?light/i;
  assert.match('@media (prefers-color-scheme: light){', light); // the detector detects
  assert.doesNotMatch(block(distText, 'style'), light, 'the Studio is always dark: no colour scheme rule');
});

test('S5 no native dialogs; no local path or account name in the artefact', () => {
  assert.doesNotMatch(distText, /(?<![\w.$])(?:window\.)?(?:alert|confirm|prompt)\s*\(/);
  for (const bad of [/[A-Za-z]:\\\\?Users/i, /\/Users\//, /\/home\//, /Meine Ablage/i, /marcohost33/i, /\bmarco\b/i]) {
    assert.doesNotMatch(distText, bad, `artefact contains ${bad}`);
  }
});
