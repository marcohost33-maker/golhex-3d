// Differential test, consumer vs producer, for the HexGol water rule (ROADMAP-#9), run in
// the CI job `producer` against HexGol at the pinned commit:
//   node tools/hexgol-water-differential.mjs --hexgol <HexGol checkout>     (after npm run build)
// Random float32 fields (fixed PRNG, with rounding-stress values mixed in) run
// INDEPENDENTLY through the production HexGol stepWater() and the consumer
// stepHexGolWater(); the float32 bit patterns must agree at every tick.
// Then the 3D slice contract against the PRODUCER (not against the consumer's own planar
// step): every layer of a layer-uniform volume, and every layer of a decoupled stack, must
// equal the producer's planar trajectory bit for bit.
// Detection power: a deliberately mismatched boundary pairing MUST be caught.
// The Golden Vectors stay the contract; this widens the evidence beyond one seed per row.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const hexgol = args[args.indexOf('--hexgol') + 1];
if (!hexgol || args.indexOf('--hexgol') < 0) throw new Error('usage: --hexgol <HexGol checkout>');
const root = fileURLToPath(new URL('..', import.meta.url));
// Same blob pin as the Golden Vectors: a different engine is a different contract, not "0 mismatches".
// A later engine blob is admitted only through HexGol's own provenance rule (contracts/README.md,
// 2026-11-23): the producer's water generator must regenerate every vendored water profile of
// contracts/golhex-planar-water-golden-v1 byte for byte from that engine; otherwise this run fails.
const ENGINE_BLOB = '631c07d4713922ad0f433ba408e36609dc148517';
const engineBytes = readFileSync(join(hexgol, 'src/lib/sim-engine.js'));
const engineBlob = createHash('sha1').update(`blob ${engineBytes.length}\0`).update(engineBytes).digest('hex');
let provenance = 'pinned';
if (engineBlob !== ENGINE_BLOB) {
  const generatorPath = join(hexgol, 'scripts/generate-planar-water-golden.mjs');
  const gen = existsSync(generatorPath) ? await import(pathToFileURL(generatorPath).href) : {};
  if (typeof gen.assertProvenance !== 'function' || gen.SOURCE_ENGINE_BLOB !== ENGINE_BLOB) {
    throw new Error(`engine blob is ${engineBlob}, the water contract is pinned to ${ENGINE_BLOB} and the checkout offers no provenance rule for it`);
  }
  const contractDir = join(root, 'contracts/golhex-planar-water-golden-v1');
  provenance = gen.assertProvenance(engineBlob, gen.WATER_PROFILES.map((spec) => ({
    id: spec.id,
    regenerated: gen.canonicalJson(gen.buildProfile(spec)),
    committed: readFileSync(join(contractDir, `${spec.id}.json`), 'utf8'),
  })));
  console.error(`note: engine blob ${engineBlob} != ${ENGINE_BLOB}; ${gen.WATER_PROFILES.length} vendored water profiles regenerate unchanged (${provenance})`);
}
const producer = await import(pathToFileURL(join(hexgol, 'src/lib/sim-engine.js')).href);
const { HEXGOL_WATER_PROFILES, MAX_LAYER_EXCHANGE, stepHexGolWater, stepHexGolWaterVolume } =
  await import(pathToFileURL(join(root, 'dist/src/engines/hexgol-water.js')).href);

const SEED = 20261119;
const SEEDS_PER_CASE = 40;
const TICKS = 32;
const SIZES = { edge: [[1, 1], [1, 7], [2, 2], [3, 4], [5, 6], [8, 7], [9, 11], [12, 12]], torus: [[4, 3], [6, 6], [8, 5], [10, 12]] };
const EXTREMES = Float32Array.from([0, 1, 1 - 2 ** -24, 2 ** -149, 2 ** -126, 1e-6, 1.0000001e-6, 0.5, 0.25, 1 / 3]);

function mulberry32(a) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const rand = mulberry32(SEED);

function randomField(n, extremeShare) {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const u = rand();
    if (u < 0.2) out[i] = 0;
    else if (u < 0.3) out[i] = 1;
    else if (u < 0.3 + extremeShare) out[i] = EXTREMES[Math.floor(rand() * EXTREMES.length)];
    else out[i] = rand();
  }
  return out;
}

const bits = (w) => new Uint32Array(w.buffer, w.byteOffset, w.length);
const sameBits = (a, b) => { const x = bits(a), y = bits(b); return x.length === y.length && x.every((v, i) => v === y[i]); };
const profileOf = (boundary) => HEXGOL_WATER_PROFILES.find((p) => p.boundary === boundary);

/** Producer trajectory with the app's double-buffer protocol; returns one fresh copy per tick. */
function producerRun(seed, NL, cols, ticks) {
  let w = seed.slice();
  let buf = new Float32Array(seed.length);
  const frames = [];
  for (let tick = 0; tick < ticks; tick += 1) {
    const out = producer.stepWater(w, NL, cols, buf);
    buf = w; w = out;
    frames.push(w.slice());
  }
  return frames;
}

/** First tick where the consumer (profile of `consumerBoundary`) leaves the producer run on `producerBoundary`, or null. */
function compare(consumerBoundary, producerBoundary, rows, cols, extremeShare) {
  const tables = producer.buildNeighbors(rows, cols, 'box');
  const seed = randomField(rows * cols, extremeShare);
  const frames = producerRun(seed, producerBoundary === 'torus' ? tables.torus : tables.edge, cols, TICKS);
  const table = Array.from(consumerBoundary === 'torus' ? tables.torus : tables.edge);
  let state = { rows, cols, tick: 0, water: seed.slice() };
  for (let tick = 0; tick < TICKS; tick += 1) {
    state = stepHexGolWater(profileOf(consumerBoundary).id, state, table).state;
    if (!sameBits(state.water, frames[tick])) return { tick: tick + 1 };
  }
  return null;
}

let runs = 0;
const mismatches = [];
for (const boundary of ['edge', 'torus']) {
  for (const [rows, cols] of SIZES[boundary]) {
    for (let s = 0; s < SEEDS_PER_CASE; s += 1) {
      runs += 1;
      const m = compare(boundary, boundary, rows, cols, s % 2 === 0 ? 0.3 : 0);
      if (m) mismatches.push({ boundary, rows, cols, seed: s, ...m });
    }
  }
}

// 3D slice contract against the producer.
let sliceRuns = 0;
const sliceMismatches = [];
for (const [boundary, rows, cols] of [['edge', 5, 6], ['edge', 8, 7], ['torus', 6, 6], ['torus', 8, 5]]) {
  const tables = producer.buildNeighbors(rows, cols, 'box');
  const NL = boundary === 'torus' ? tables.torus : tables.edge;
  const table = Array.from(NL);
  const n = rows * cols;
  for (let s = 0; s < 10; s += 1) {
    for (const [layers, layerExchange, uniform] of [[3, MAX_LAYER_EXCHANGE, true], [4, 0.0625, true], [3, 0, false]]) {
      sliceRuns += 1;
      const seeds = Array.from({ length: layers }, (_, l) => (uniform && l > 0 ? null : randomField(n, 0.3)));
      for (let l = 1; l < layers; l += 1) if (!seeds[l]) seeds[l] = seeds[0];
      const expected = seeds.map((seed) => producerRun(seed, NL, cols, TICKS));
      const water = new Float32Array(n * layers);
      seeds.forEach((seed, l) => water.set(seed, l * n));
      let volume = { rows, cols, layers, tick: 0, water };
      for (let tick = 0; tick < TICKS; tick += 1) {
        volume = stepHexGolWaterVolume(profileOf(boundary).id, volume, table, { layerExchange }).volume;
        const bad = expected.findIndex((frames, l) => !sameBits(volume.water.subarray(l * n, (l + 1) * n), frames[tick]));
        if (bad >= 0) { sliceMismatches.push({ boundary, rows, cols, layers, layerExchange, uniform, layer: bad, tick: tick + 1 }); break; }
      }
    }
  }
}

// Detection power: the consumer's edge profile against the producer's torus run must disagree.
let caught = 0;
for (let s = 0; s < 10; s += 1) if (compare('edge', 'torus', 6, 6, 0.3)) caught += 1;

const summary = {
  engineBlob, provenance, seed: SEED, trajectories: runs, ticksEach: TICKS, mismatches: mismatches.length,
  sliceRuns, sliceMismatches: sliceMismatches.length,
  detectionPower: `${caught}/10 mismatched-boundary runs caught`,
};
console.log(JSON.stringify(summary));
// Every mismatched-boundary run differs at tick 1 by construction (6x6 torus vs edge), so all ten must be caught.
if (mismatches.length || sliceMismatches.length || caught !== 10) {
  console.error(JSON.stringify({ mismatches: mismatches.slice(0, 10), sliceMismatches: sliceMismatches.slice(0, 10) }));
  process.exitCode = 1;
}
