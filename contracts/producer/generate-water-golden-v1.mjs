#!/usr/bin/env node
// Golden Vector producer run for the HexGol water rule (golhex-3d ROADMAP-#9, parity
// matrix row 6 "rval", water part).
//
// This script drives ONLY the production HexGol buildNeighbors() + stepWater() of a
// HexGol checkout; no water logic lives here. Unlike the planar v2 generator it is NOT
// merged in HexGol: it lives in golhex-3d and imports the producer from a checkout whose
// engine blob it verifies. Provenance level: "production engine at a pinned blob, driven
// by a consumer-side script, re-run in CI" (one step below "producer PR merged").
//
//   node contracts/producer/generate-water-golden-v1.mjs --hexgol <checkout> <outDir>          # write
//   node contracts/producer/generate-water-golden-v1.mjs --hexgol <checkout> --check <outDir>  # verify
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const SCHEMA = 'golhex-water-golden-v1';
export const SOURCE_ENGINE_BLOB = '631c07d4713922ad0f433ba408e36609dc148517';
/** HexGol commit the CI job `producer` checks out. (The planar v2 generator records 15a1be0 as the commit that last changed the blob; not re-verified here.) */
export const SOURCE_PIN_COMMIT = 'cc4944449ada8ad1d5ae33cdb0c9a7a0fbe2332d';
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

function build(engine, profile) {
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
      pinCommit: SOURCE_PIN_COMMIT,
      engine: 'src/lib/sim-engine.js',
      engineBlobSha: SOURCE_ENGINE_BLOB,
      entryPoints: ['buildNeighbors', 'stepWater'],
      generator: 'golhex-3d contracts/producer/generate-water-golden-v1.mjs',
      provenanceLevel: 'production-engine-at-pinned-blob/consumer-side-generator/ci-rerun',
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

function main() {
  const args = process.argv.slice(2);
  const at = args.indexOf('--hexgol');
  if (at < 0 || !args[at + 1]) throw new Error('usage: --hexgol <HexGol checkout> [--check] <outDir>');
  const hexgol = resolve(args[at + 1]);
  const rest = args.filter((_, i) => i !== at && i !== at + 1);
  const check = rest.includes('--check');
  const positional = rest.filter((a) => a !== '--check');
  if (positional.length !== 1 || positional[0].startsWith('-')) throw new Error('usage: --hexgol <HexGol checkout> [--check] <outDir>');
  const outDir = positional[0];

  const enginePath = join(hexgol, 'src/lib/sim-engine.js');
  const blob = gitBlobSha(readFileSync(enginePath));
  if (blob !== SOURCE_ENGINE_BLOB) {
    throw new Error(`engine blob is ${blob}, this contract is pinned to ${SOURCE_ENGINE_BLOB}: cut a v2, do not refresh v1`);
  }
  return import(pathToFileURL(enginePath).href).then((engine) => {
    let failed = false;
    if (!check) mkdirSync(outDir, { recursive: true });
    for (const profile of PROFILES) {
      const text = `${JSON.stringify(build(engine, profile), null, 2)}\n`;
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
  });
}

// Run only as a script; importing the module (for its constants) must not start the CLI.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
