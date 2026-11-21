// Builds the offline single-file viewer (ROADMAP-#4/#6) and pins it (R1):
//   node tools/build-viewer.mjs            -> build/viewer/golhex-3d-viewer.html, compare with the pin
//   node tools/build-viewer.mjs --write    -> also rewrite evidence/view/viewer-build.json
//
// Two esbuild bundles (pinned esbuild + three): the tick worker (classic IIFE,
// embedded as a string and started from a Blob URL) and the app. Both, plus
// the CSS, are inlined. The Content-Security-Policy allows exactly these two
// inline blocks by SHA-256 and nothing else: no 'unsafe-inline', no
// 'unsafe-eval', no network (connect-src 'none'), Trusted Types enforced.
// This closes GHEX-17-01 of
// the 2026-11-06 cross-family review (R17 still shipped style-src 'unsafe-inline').
//
// The pin compares the full HTML SHA-256, so the build is byte-reproducible
// from the commit; the check runs in CI (job test).
import { build, version as esbuildVersion } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const OUT = join(root, 'build/viewer/golhex-3d-viewer.html');
const PIN = join(root, 'evidence/view/viewer-build.json');
export const VIEWER_BUILD_SCHEMA = 'golhex-viewer-build-v1';

const sha256 = (text) => createHash('sha256').update(text, 'utf8');
const cspHash = (text) => `'sha256-${sha256(text).digest('base64')}'`;

async function bundle(entry, define = {}) {
  const result = await build({
    entryPoints: [join(root, entry)],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    legalComments: 'eof', // keeps the three.js MIT licence header
    charset: 'utf8',
    write: false,
    logLevel: 'silent',
    define,
  });
  return result.outputFiles[0].text;
}

const threeVersion = JSON.parse(readFileSync(join(root, 'node_modules/three/package.json'), 'utf8')).version;
const workerSource = await bundle('src/worker/tick-worker.ts');
const build_ = `golhex-3d viewer · three ${threeVersion} · esbuild ${esbuildVersion}`;
const script = await bundle('viewer/app.ts', {
  __GOLHEX_WORKER_SOURCE__: JSON.stringify(workerSource),
  __GOLHEX_BUILD__: JSON.stringify(build_),
});
const style = readFileSync(join(root, 'viewer/viewer.css'), 'utf8');
if (/<\/(script|style)/i.test(script) || /<\/style/i.test(style)) throw new Error('inline payload contains a closing tag');

const csp = [
  "default-src 'none'",
  `script-src ${cspHash(script)}`,
  `style-src ${cspHash(style)}`,
  'worker-src blob:',
  // Trusted Types: script sinks (here only `new Worker(url)`) need a policy-made
  // value, and the only admitted policy is the viewer's single-use Blob URL policy.
  "require-trusted-types-for 'script'",
  'trusted-types golhex-worker',
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const html = `<!doctype html>
<html lang="de-CH">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="referrer" content="no-referrer">
<title>GolHex 3D Viewer</title>
<style>${style}</style>
</head>
<body>
<main id="app"><h1>GolHex 3D · L1-Hexsäulen (InstancedMesh)</h1></main>
<script>${script}</script>
</body>
</html>
`;

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, html);
const record = {
  schema: VIEWER_BUILD_SCHEMA,
  file: 'build/viewer/golhex-3d-viewer.html',
  sha256: sha256(html).digest('hex'),
  bytes: Buffer.byteLength(html, 'utf8'),
  three: threeVersion,
  esbuild: esbuildVersion,
  csp,
  scriptSha256: cspHash(script),
  styleSha256: cspHash(style),
  workerBytes: Buffer.byteLength(workerSource, 'utf8'),
  claimBoundary: 'Byte-reproducible from this commit with the pinned esbuild/three. The hash-only CSP is enforced by the browser gate (tools/viewer-check.mjs), not by this build.',
};

if (process.argv.includes('--write')) {
  mkdirSync(dirname(PIN), { recursive: true });
  writeFileSync(PIN, `${JSON.stringify(record, null, 2)}\n`);
  console.log(`wrote ${record.file} (${record.bytes} bytes, sha256 ${record.sha256}) and ${PIN.slice(root.length)}`);
} else {
  const pinned = JSON.parse(readFileSync(PIN, 'utf8'));
  const same = JSON.stringify(pinned) === JSON.stringify(record);
  console.log(same ? `viewer build reproduced: sha256 ${record.sha256}` : `viewer build DRIFTED: pinned ${pinned.sha256}, built ${record.sha256}`);
  process.exitCode = same ? 0 : 1;
}
