// Builds the playable offline single file (GolHex 3D game) and pins it (R1):
//   node tools/build-game.mjs            -> build/game/golhex-3d-v<version>.html, compare with the pin
//   node tools/build-game.mjs --write    -> also rewrite evidence/game/game-build.json
//
// Same construction as tools/build-viewer.mjs: two pinned esbuild bundles (the game worker,
// embedded as a string and started from a Blob URL, and the app), inlined with the CSS. The
// CSP admits exactly these inline blocks by SHA-256: no 'unsafe-inline', no 'unsafe-eval',
// no network (connect-src 'none'), Trusted Types enforced. The version comes from
// package.json and appears in the file name, the title, the heading and the footer.
import { build, version as esbuildVersion } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`package.json version ${version} is not plain SemVer`);
const FILE = `build/game/golhex-3d-v${version}.html`;
const OUT = join(root, FILE);
const PIN = join(root, 'evidence/game/game-build.json');
export const GAME_BUILD_SCHEMA = 'golhex-game-build-v1';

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
const workerSource = await bundle('src/worker/game-worker.ts');
const buildId = `three ${threeVersion} · esbuild ${esbuildVersion}`;
const script = await bundle('game/app.ts', {
  __GOLHEX_WORKER_SOURCE__: JSON.stringify(workerSource),
  __GOLHEX_BUILD__: JSON.stringify(buildId),
  __GOLHEX_VERSION__: JSON.stringify(version),
});
const style = readFileSync(join(root, 'game/game.css'), 'utf8');
if (/<\/(script|style)/i.test(script) || /<\/style/i.test(style)) throw new Error('inline payload contains a closing tag');

const csp = [
  "default-src 'none'",
  `script-src ${cspHash(script)}`,
  `style-src ${cspHash(style)}`,
  'worker-src blob:',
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
<meta name="description" content="GolHex 3D: hexagonales Game of Life (HexGol-Regeln) als 3D-Säulen und die HexGol-Wasserregel als Schichtvolumen, offline in einer Datei.">
<title>GolHex 3D v${version}</title>
<style>${style}</style>
</head>
<body>
<main id="app"><h1>GolHex 3D<span class="version">v${version}</span></h1></main>
<script>${script}</script>
</body>
</html>
`;

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, html);
const record = {
  schema: GAME_BUILD_SCHEMA,
  version,
  file: FILE,
  sha256: sha256(html).digest('hex'),
  bytes: Buffer.byteLength(html, 'utf8'),
  three: threeVersion,
  esbuild: esbuildVersion,
  csp,
  scriptSha256: cspHash(script),
  styleSha256: cspHash(style),
  workerBytes: Buffer.byteLength(workerSource, 'utf8'),
  claimBoundary: 'Byte-reproducible from this commit with the pinned esbuild/three. CSP, worker mode, parity in the browser and the controls are checked by tools/game-check.mjs, not by this build.',
};

if (process.argv.includes('--write')) {
  mkdirSync(dirname(PIN), { recursive: true });
  writeFileSync(PIN, `${JSON.stringify(record, null, 2)}\n`);
  console.log(`wrote ${record.file} (${record.bytes} bytes, sha256 ${record.sha256}) and ${PIN.slice(root.length)}`);
} else {
  const pinned = JSON.parse(readFileSync(PIN, 'utf8'));
  const same = JSON.stringify(pinned) === JSON.stringify(record);
  console.log(same ? `game build reproduced: sha256 ${record.sha256}` : `game build DRIFTED: pinned ${pinned.sha256}, built ${record.sha256}`);
  process.exitCode = same ? 0 : 1;
}
