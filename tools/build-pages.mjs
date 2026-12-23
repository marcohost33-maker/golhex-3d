// Builds the publish folder of https://golhex-3d.pages.dev into build/pages/ (gitignored). It uploads nothing.
//
//   node tools/build-pages.mjs
//
//   index.html    studio/dist/index.html, byte for byte
//   version.json  name, version, commit and sha256 of index.html (deterministic: commit time, no build time)
//   _headers      security headers; the CSP is the page's own hash CSP plus frame-ancestors (a <meta> CSP
//                 cannot carry frame-ancestors), so header and page can never disagree
//
// The commit in version.json must really contain the published page: the build stops if studio/dist differs
// from HEAD. After a squash merge, build again on main, otherwise version.json names the branch commit.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const PAGE = 'studio/dist/index.html';
const META = 'studio/dist/build.json';
const sha256 = (b) => createHash('sha256').update(b).digest('hex');

/** Pure: page bytes + its build.json + commit -> Map(file name -> Buffer). Throws on any mismatch. */
export function buildPages({ html, meta, commit, commitTime }) {
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`not a full commit SHA: ${commit}`);
  if (Number.isNaN(Date.parse(commitTime))) throw new Error(`not a commit time: ${commitTime}`);
  if (sha256(html) !== meta.output.sha256) throw new Error(`${PAGE} is not the build recorded in ${META}`);
  const csps = [...html.toString('utf8').matchAll(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/g)];
  if (csps.length !== 1) throw new Error(`expected exactly one CSP meta tag, found ${csps.length}`);
  const csp = csps[0][1];
  if (/unsafe-|[\r\n]/.test(csp) || !/script-src 'sha256-/.test(csp) || !/style-src 'sha256-/.test(csp)) throw new Error(`not a pure hash CSP: ${csp}`);
  const version = {
    projekt: 'golhex-3d',
    name: meta.studioName,
    version: meta.studioVersion,
    kern: 'R19-RC1',
    commit,
    commitZeit: commitTime,
    repo: 'marcohost33-maker/golhex-3d',
    datei: PAGE,
    sha256: sha256(html),
  };
  // Cloudflare Pages joins the same header of several matching rules with ", ": /version.json gets
  // "no-cache, no-store". A header line may hold at most 2000 characters.
  const headers = [
    '/*',
    `  Content-Security-Policy: ${csp}; frame-ancestors 'none'`,
    '  X-Content-Type-Options: nosniff',
    '  Referrer-Policy: no-referrer',
    '  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    '  Cross-Origin-Opener-Policy: same-origin',
    '  Cache-Control: no-cache',
    '',
    '/version.json',
    '  Cache-Control: no-store',
    '',
  ];
  if (headers.some((l) => l.length > 2000)) throw new Error('a _headers line exceeds 2000 characters');
  return new Map([
    ['index.html', html],
    ['version.json', Buffer.from(`${JSON.stringify(version, null, 2)}\n`)],
    ['_headers', Buffer.from(headers.join('\n'))],
  ]);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
  const dirty = git('status', '--porcelain', '--', 'studio/dist');
  if (dirty) { console.error(`studio/dist differs from HEAD, commit first:\n${dirty}`); process.exit(1); }
  const files = buildPages({
    html: readFileSync(join(root, PAGE)),
    meta: JSON.parse(readFileSync(join(root, META), 'utf8')),
    commit: git('rev-parse', 'HEAD'),
    commitTime: git('show', '-s', '--format=%cI', 'HEAD'),
  });
  const out = join(root, 'build/pages');
  rmSync(out, { recursive: true, force: true }); // only ever this generated folder: nothing stale is published
  mkdirSync(out, { recursive: true });
  for (const [name, data] of files) {
    writeFileSync(join(out, name), data);
    console.log(`${sha256(data)}  build/pages/${name} (${data.length} bytes)`);
  }
}
