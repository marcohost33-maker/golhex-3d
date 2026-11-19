// Golden Vector producer for the HexGol water rule (golhex-3d ROADMAP-#9, parity matrix
// row 6 "rval", water part).
//
// This script drives ONLY the production HexGol buildNeighbors() + stepWater(); no water
// logic lives here. ONE file, byte-identical in two places:
//   HexGol     scripts/generate-water-golden-v1.mjs             (engine = ../src/lib/sim-engine.js)
//   golhex-3d  contracts/producer/generate-water-golden-v1.mjs  (engine via --hexgol <checkout>)
// The engine blob is verified in both cases; a different blob is a new contract version.
// No shebang on purpose: Vite/Vitest prepends a helper import to modules with a variable dynamic
// import(), which would land in front of a `#!` line and break parsing (run it with `node <file>`).
//
//   node scripts/generate-water-golden-v1.mjs contracts/golhex-water-golden-v1                      # write (in HexGol)
//   node scripts/generate-water-golden-v1.mjs --check contracts/golhex-water-golden-v1              # verify (in HexGol)
//   node contracts/producer/generate-water-golden-v1.mjs --hexgol <checkout> [--check] <outDir>     # from golhex-3d
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const SCHEMA = 'golhex-water-golden-v1';
export const SOURCE_ENGINE_BLOB = '631c07d4713922ad0f433ba408e36609dc148517';
// Commit that last changed src/lib/sim-engine.js (the blob above); same as planar v1/v2.
export const SOURCE_ENGINE_COMMIT = '15a1be0396ac72f754d8804220bb3f25d7b4a1c1';
const TICKS = 12;

/**
 * Seeds are explicit formulas on dyadic values k/8 (exact in float32), no PRNG. The two
 * bottom rows are full, so water above them is blocked by capacity; the rows above mix
 * empty, partial and full cells (gravity, levelling) up to both side borders (torus
 * contrast). The consumer test asserts that every one of these branches is exercised.
 */
const SEED_FORMULA = 'w[row*cols+col] = 1 if row >= rows-2, else ((7*(row*cols+col) + 3*row) mod 9) / 8';
export const PROFILES = Object.freeze([
  Object.freeze({ id: 'rval:water|odd-r|edge|float32', tag: 'water-oddr-edge', rows: 8, cols: 7, boundary: 'edge', contrast: 'torus',
    seed: SEED_FORMULA }),
  Object.freeze({ id: 'rval:water|odd-r|torus|float32', tag: 'water-oddr-torus', rows: 6, cols: 6, boundary: 'torus', contrast: 'edge',
    seed: SEED_FORMULA }),
]);

function seedField(rows, cols) {
  const w = new Float32Array(rows * cols);
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const i = row * cols + col;
      w[i] = row >= rows - 2 ? 1 : ((7 * i + 3 * row) % 9) / 8;
    }
  }
  return w;
}

const hexOf = (w) => {
  // Little-endian float32 bit patterns, cell order; independent of host endianness.
  const out = Buffer.alloc(w.length * 4);
  for (let i = 0; i < w.length; i += 1) out.writeFloatLE(w[i], i * 4);
  return out.toString('hex');
};
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const gitBlobSha = (bytes) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

function trajectory(engine, rows, cols, boundary) {
  const tables = engine.buildNeighbors(rows, cols, 'box');
  const NL = boundary === 'torus' ? tables.torus : tables.edge;
  let w = seedField(rows, cols);
  let buf = new Float32Array(rows * cols);
  const frames = [hexOf(w)];
  for (let tick = 1; tick <= TICKS; tick += 1) {
    // App double-buffer protocol (src/worker/render-worker.js): out = stepWater(fld, NL, C, fBuf); fBuf = fld; fld = out.
    const out = engine.stepWater(w, NL, cols, buf);
    buf = w;
    w = out;
    frames.push(hexOf(w));
  }
  return { NL: Array.from(NL), frames };
}

export function buildProfile(engine, profile) {
  const own = trajectory(engine, profile.rows, profile.cols, profile.boundary);
  const other = trajectory(engine, profile.rows, profile.cols, profile.contrast);
  const firstDivergingTick = own.frames.findIndex((frame, tick) => frame !== other.frames[tick]);
  if (firstDivergingTick < 0) throw new Error(`${profile.tag}: the seed cannot tell ${profile.boundary} from ${profile.contrast}`);
  if (own.frames[1] === own.frames[0]) throw new Error(`${profile.tag}: the seed is stationary`);
  return {
    schema: SCHEMA,
    profileId: profile.id,
    profile: profile.tag,
    source: {
      repo: 'marcohost33-maker/HexGol',
      engine: 'src/lib/sim-engine.js',
      engineCommit: SOURCE_ENGINE_COMMIT,
      engineBlobSha: SOURCE_ENGINE_BLOB,
      entryPoints: ['buildNeighbors', 'stepWater'],
      generator: 'scripts/generate-water-golden-v1.mjs',
    },
    encoding: {
      state: 'float32-le-hex, cell order row*cols+col',
      checkpointSha256: 'sha256 over the ASCII hex string of the state',
      seed: profile.seed,
      prng: null,
    },
    topology: { layout: 'odd-r pointy-top', rows: profile.rows, cols: profile.cols, boundary: profile.boundary, neighborTable: own.NL },
    counterexample: {
      changes: 'boundary',
      boundary: profile.contrast,
      firstDivergingTick,
      stateSha256AtFirstDivergingTick: sha256(other.frames[firstDivergingTick]),
    },
    checkpoints: own.frames.map((water, tick) => ({ tick, water, sha256: sha256(water) })),
  };
}

export const canonicalJson = (value) => `${JSON.stringify(value, null, 2)}\n`;

/** Loads the production engine, refusing any blob other than the pinned one. */
export async function loadEngine(enginePath) {
  const blob = gitBlobSha(readFileSync(enginePath));
  if (blob !== SOURCE_ENGINE_BLOB) {
    throw new Error(`engine blob is ${blob}, this contract is pinned to ${SOURCE_ENGINE_BLOB}: cut a v2, do not refresh v1`);
  }
  return import(pathToFileURL(enginePath).href);
}

/** Default engine: the HexGol checkout this script lives in (scripts/ -> src/lib/). */
export const HOME_ENGINE = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'lib', 'sim-engine.js');

async function main() {
  const usage = 'usage: [--hexgol <HexGol checkout>] [--check] <outDir>';
  const args = process.argv.slice(2);
  const at = args.indexOf('--hexgol');
  if (at >= 0 && !args[at + 1]) throw new Error(usage);
  const enginePath = at >= 0 ? join(resolve(args[at + 1]), 'src/lib/sim-engine.js') : HOME_ENGINE;
  const rest = at >= 0 ? args.filter((_, i) => i !== at && i !== at + 1) : args;
  const check = rest.includes('--check');
  const positional = rest.filter((a) => a !== '--check');
  if (positional.length !== 1 || positional[0].startsWith('-')) throw new Error(usage);
  const outDir = positional[0];

  const engine = await loadEngine(enginePath);
  let failed = false;
  if (!check) mkdirSync(outDir, { recursive: true });
  for (const profile of PROFILES) {
    const text = canonicalJson(buildProfile(engine, profile));
    const file = join(outDir, `${profile.tag}.json`);
    if (check) {
      const same = readFileSync(file, 'utf8') === text;
      console.log(`${same ? 'OK  ' : 'DIFF'} ${file} sha256=${sha256(text)}`);
      if (!same) failed = true;
    } else {
      writeFileSync(file, text);
      console.log(`wrote ${file} sha256=${sha256(text)}`);
    }
  }
  if (check) {
    // The directory is the contract: a stale or stray file must not ride along unnoticed.
    const expected = new Set(PROFILES.map((p) => `${p.tag}.json`));
    for (const name of readdirSync(outDir)) {
      if (!expected.has(name)) { console.log(`EXTRA ${join(outDir, name)}`); failed = true; }
    }
  }
  if (failed) process.exitCode = 1;
}

// Run only as a script; importing the module (for its exports) must not start the CLI.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
