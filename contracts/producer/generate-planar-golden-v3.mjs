#!/usr/bin/env node
// Golden Vector producer v3 for golhex-3d (Issue #22 stage 1 widened, playable viewer v0.1.0).
//
// Drives ONLY the production HexGol engine (src/lib/sim-engine.js: buildNeighbors + stepLife +
// RULES/RMETA) of a HexGol checkout given on the command line. Nothing of the CA logic lives
// here; the consumer (src/engines/hexgol-planar.ts) must reproduce these vectors on its own.
// Unlike v2 this script runs from the golhex-3d repository and imports the producer by path;
// writing requires engine blob 631c07d; --check also accepts a later blob if v3 reproduces unchanged.
//
// One file per profile (all 16 HexGol totalistic rules x {edge, torus} on the odd-r box grid).
// Every file carries
//   - full checkpoints (col/age/ghost + births/deaths) on a small grid,
//   - a play-scale run (24x24) with the state SHA-256 after EVERY tick,
//   - an age-saturation segment (live cells start at age 65534; the producer saturates at 65535),
//   - two counterexamples (neighbouring rule, other boundary) with their first diverging tick.
// Seeds are explicit coordinate lists in the output (consumer needs no PRNG); the generator finds
// them with a fixed xorshift32 search so that every rule-defining neighbour count is exercised.
//
//   node contracts/producer/generate-planar-golden-v3.mjs --hexgol <HexGol checkout>           # write
//   node contracts/producer/generate-planar-golden-v3.mjs --hexgol <HexGol checkout> --check   # compare
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const SCHEMA = 'golhex-planar-golden-v3';
export const SOURCE_ENGINE_BLOB = '631c07d4713922ad0f433ba408e36609dc148517';
export const SOURCE_ENGINE_COMMIT = '15a1be0396ac72f754d8804220bb3f25d7b4a1c1';
const MODIFIERS_OFF = Object.freeze({
  colorMode: 'mix', a1: false, a2: false, a3: false, a4: false, a5: 'off', sysT: false, spN: 0, adia: false,
});
const SMALL = Object.freeze({ rows: 8, cols: 10, steps: 8 });
const PLAY = Object.freeze({ rows: 24, cols: 24, steps: 64, density: 0.35 });
const SATURATION_STEPS = 3;
const AGE_MAX = 65535;

const args = process.argv.slice(2);
const hexgolIndex = args.indexOf('--hexgol');
if (hexgolIndex < 0 || !args[hexgolIndex + 1]) {
  console.error('usage: generate-planar-golden-v3.mjs --hexgol <HexGol checkout> [--check] [--out <dir>]');
  process.exit(2);
}
const hexgol = resolve(args[hexgolIndex + 1]);
const outIndex = args.indexOf('--out');
const root = fileURLToPath(new URL('../..', import.meta.url));
const outDir = outIndex >= 0 ? resolve(args[outIndex + 1]) : join(root, 'contracts/golhex-planar-golden-v3');
const check = args.includes('--check');

function gitBlob(path) {
  const bytes = readFileSync(path);
  return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
}

const enginePath = join(hexgol, 'src/lib/sim-engine.js');
const engineBlob = gitBlob(enginePath);
// Provenance rule (same as HexGol contracts/README.md, 2026-11-23, assertProvenance in the v2 and
// water generators): `source.engineBlobSha` records the blob the v3 profiles were GENERATED from.
// A later engine blob may only be CHECKED against the committed v3 files: it is accepted when every
// profile (and the index) regenerates byte-identically from it, and refused otherwise. Writing v3
// from any other blob is refused: a changed engine yields v4, never a silent refresh of v3.
const enginePinned = engineBlob === SOURCE_ENGINE_BLOB;
if (!enginePinned && !check) {
  throw new Error(`HexGol sim-engine.js is blob ${engineBlob}, v3 was generated from ${SOURCE_ENGINE_BLOB}; only --check may run against a changed engine (produce v4 instead of refreshing v3)`);
}
if (!enginePinned) {
  console.log(`note: sim-engine.js blob ${engineBlob} != generation blob ${SOURCE_ENGINE_BLOB}; v3 is accepted only if every profile reproduces byte for byte`);
}
const { buildNeighbors, RMETA, RULES, stepLife } = await import(pathToFileURL(enginePath).href);
const companionBlobs = {
  'src/lib/sim-core.js': gitBlob(join(hexgol, 'src/lib/sim-core.js')),
  'src/lib/hex-geom.js': gitBlob(join(hexgol, 'src/lib/hex-geom.js')),
};

function xorshift32(seed) {
  let x = seed >>> 0 || 0x9e3779b9;
  return () => {
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    return x / 0x1_0000_0000;
  };
}

function randomLive(rows, cols, density, seed) {
  const next = xorshift32(seed);
  const live = [];
  for (let r = 0; r < rows; r += 1) for (let c = 0; c < cols; c += 1) if (next() < density) live.push([r, c]);
  return live;
}

function stateSha256(cp) {
  const canonical = JSON.stringify({ tick: cp.tick, col: Array.from(cp.col), age: Array.from(cp.age), ghost: Array.from(cp.ghost) });
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

/** Runs the production engine from an explicit state; returns every checkpoint t = 0..steps. */
function run({ ruleIndex, boundary, rows, cols, steps, live, startAge = 1 }) {
  const tables = buildNeighbors(rows, cols, 'box');
  const NL = boundary === 'torus' ? tables.torus : tables.edge;
  const n = rows * cols;
  let col = new Uint8Array(n), gh = new Uint8Array(n), age = new Uint16Array(n);
  for (const [r, c] of live) { col[r * cols + c] = 1; age[r * cols + c] = startAge; }
  const snap = (tick, births, deaths) => ({ tick, col: Array.from(col), age: Array.from(age), ghost: Array.from(gh), births, deaths });
  const checkpoints = [snap(0, 0, 0)];
  let nc = new Uint8Array(n), ng = new Uint8Array(n), na = new Uint16Array(n);
  for (let tick = 1; tick <= steps; tick += 1) {
    const stats = stepLife({ col, gh, age, nc, ng, na, NL, dmask: tables.mask, meta: RMETA[ruleIndex], ...MODIFIERS_OFF, tick });
    [col, nc] = [nc, col]; [gh, ng] = [ng, gh]; [age, na] = [na, age];
    checkpoints.push(snap(tick, stats.births, stats.deaths));
  }
  return { checkpoints, neighborTable: Array.from(NL) };
}

/** Live-neighbour counts seen at dead and at live cells over all transitions. */
function exercised(checkpoints, table) {
  const dead = new Set(), live = new Set();
  for (const cp of checkpoints.slice(0, -1)) {
    for (let i = 0; i < cp.col.length; i += 1) {
      let k = 0;
      for (let m = 0; m < 6; m += 1) { const j = table[i * 6 + m]; if (j >= 0 && cp.col[j] !== 0) k += 1; }
      (cp.col[i] !== 0 ? live : dead).add(k);
    }
  }
  return { dead: [...dead].sort((a, b) => a - b), live: [...live].sort((a, b) => a - b) };
}

const symDiff = (a, b) => [...a.filter((x) => !b.includes(x)), ...b.filter((x) => !a.includes(x))];
const firstDiverging = (a, b) => a.checkpoints.findIndex((cp, t) => stateSha256(cp) !== stateSha256(b.checkpoints[t]));
const label = (i) => RULES[i].l;
const id = (ruleIndex, boundary) => {
  const r = RULES[ruleIndex];
  return `b${r.B.join('')}s${r.S.join('')}-oddr-${boundary}`;
};

function buildProfile(ruleIndex, boundary) {
  const rule = RULES[ruleIndex];
  const contrastRule = ruleIndex === 0 ? 1 : 0; // B2/S34 is the canonical neighbour; B2/S34 itself contrasts with B2/S35
  const otherBoundary = boundary === 'torus' ? 'edge' : 'torus';
  const needDead = symDiff(rule.B, RULES[contrastRule].B).filter((k) => k > 0); // stepLife never births at 0
  const needLive = symDiff(rule.S, RULES[contrastRule].S);
  for (let attempt = 0; attempt < 4000; attempt += 1) {
    const seed = (0x6a09e667 + ruleIndex * 7919 + (boundary === 'torus' ? 104729 : 0) + attempt * 2654435761) >>> 0;
    const density = [0.3, 0.4, 0.5, 0.22][attempt % 4];
    const live = randomLive(SMALL.rows, SMALL.cols, density, seed);
    if (live.length === 0) continue;
    const spec = { ruleIndex, boundary, ...SMALL, live };
    const main = run(spec);
    const seen = exercised(main.checkpoints, main.neighborTable);
    if (!needDead.every((k) => seen.dead.includes(k)) || !needLive.every((k) => seen.live.includes(k))) continue;
    const ruleAlt = run({ ...spec, ruleIndex: contrastRule });
    const boundaryAlt = run({ ...spec, boundary: otherBoundary });
    const tRule = firstDiverging(main, ruleAlt);
    const tBoundary = firstDiverging(main, boundaryAlt);
    if (tRule < 0 || tBoundary < 0) continue;
    // Age saturation: same seed, every live cell starts at 65534.
    const sat = run({ ...spec, steps: SATURATION_STEPS, startAge: AGE_MAX - 1 });
    let saturatedSurvivors = 0;
    for (let t = 1; t < sat.checkpoints.length; t += 1) {
      const prev = sat.checkpoints[t - 1], cur = sat.checkpoints[t];
      for (let i = 0; i < cur.col.length; i += 1) if (prev.age[i] === AGE_MAX && cur.col[i] !== 0) saturatedSurvivors += 1;
    }
    if (saturatedSurvivors === 0) continue;
    // Play scale: one independent seed, hash after every tick.
    const playLive = randomLive(PLAY.rows, PLAY.cols, PLAY.density, (seed ^ 0x5bd1e995) >>> 0);
    const play = run({ ruleIndex, boundary, rows: PLAY.rows, cols: PLAY.cols, steps: PLAY.steps, live: playLive });
    const population = (cp) => cp.col.reduce((s, v) => s + (v !== 0 ? 1 : 0), 0);
    return {
      schema: SCHEMA,
      profileId: id(ruleIndex, boundary),
      profile: `H:B${rule.B.join('')}/S${rule.S.join('')}|odd-r|${boundary}|single-color|no-modifiers`,
      source: {
        repo: 'marcohost33-maker/HexGol', commit: SOURCE_ENGINE_COMMIT, enginePath: 'src/lib/sim-engine.js',
        engineBlobSha: SOURCE_ENGINE_BLOB, companionBlobs, engineFunction: 'stepLife',
        neighborFunction: `buildNeighbors(rows, cols, "box").${boundary}`, ruleIndex,
        generator: 'golhex-3d contracts/producer/generate-planar-golden-v3.mjs',
      },
      provenance: {
        reproducibilityLevel: 'R3-within-nodejs-backend',
        precision: { col: 'uint8', age: 'uint16', ghost: 'uint8', neighborCounts: 'integer' },
        seed: null,
        initialStateSource: `explicit coordinates (found by xorshift32 search, seed ${seed}, attempt ${attempt}); consumer needs no PRNG`,
        checkpointStateEncoding: 'canonical-json-v1:{tick,col,age,ghost}',
        checkpointStateSha256: main.checkpoints.map((cp) => ({ tick: cp.tick, sha256: stateSha256(cp) })),
      },
      topology: { layout: 'pointy-top-odd-r', rows: SMALL.rows, cols: SMALL.cols, boundary, neighborsPerCell: 6, neighborTable: main.neighborTable },
      rule: { family: 'totalistic-hex', label: rule.l, birth: [...rule.B], survival: [...rule.S], ...MODIFIERS_OFF },
      initial: { liveCoordinates: live },
      exercisedLiveNeighbourCounts: seen,
      requiredToDistinguish: { deadCounts: needDead, liveCounts: needLive },
      counterexamples: [
        { changes: 'rule', ruleIndex: contrastRule, label: label(contrastRule), boundary,
          firstDivergingTick: tRule, stateSha256AtFirstDivergingTick: stateSha256(ruleAlt.checkpoints[tRule]) },
        { changes: 'boundary', ruleIndex, label: rule.l, boundary: otherBoundary,
          firstDivergingTick: tBoundary, stateSha256AtFirstDivergingTick: stateSha256(boundaryAlt.checkpoints[tBoundary]) },
      ],
      checkpoints: main.checkpoints,
      ageSaturation: { startAge: AGE_MAX - 1, saturatedSurvivors, checkpoints: sat.checkpoints },
      playScale: {
        rows: PLAY.rows, cols: PLAY.cols, liveCoordinates: playLive,
        ticks: play.checkpoints.map((cp) => ({ tick: cp.tick, sha256: stateSha256(cp), population: population(cp), births: cp.births, deaths: cp.deaths })),
      },
    };
  }
  throw new Error(`${id(ruleIndex, boundary)}: no seed exercises the defining counts within the search budget`);
}

if (!check) mkdirSync(outDir, { recursive: true });
let drift = 0;
const index = [];
for (let ruleIndex = 0; ruleIndex < RULES.length; ruleIndex += 1) {
  for (const boundary of ['edge', 'torus']) {
    const contract = buildProfile(ruleIndex, boundary);
    const body = `${JSON.stringify(contract)}\n`;
    const sha = createHash('sha256').update(body, 'utf8').digest('hex');
    const file = join(outDir, `${contract.profileId}.json`);
    index.push({ profileId: contract.profileId, profile: contract.profile, sha256: sha });
    if (check) {
      let same = false;
      try { same = readFileSync(file, 'utf8') === body; } catch { same = false; }
      if (!same) drift += 1;
      console.log(`${contract.profileId}: ${same ? 'reproduced' : 'DRIFTED'} ${sha}`);
    } else {
      writeFileSync(file, body, 'utf8');
      console.log(`${contract.profileId}: wrote ${sha}`);
    }
  }
}
const indexBody = `${JSON.stringify({ schema: `${SCHEMA}-index`, engineBlobSha: SOURCE_ENGINE_BLOB, profiles: index }, null, 2)}\n`;
const indexFile = join(outDir, 'index.json');
if (check) {
  let same = false;
  try { same = readFileSync(indexFile, 'utf8') === indexBody; } catch { same = false; }
  if (!same) drift += 1;
  const extra = readdirSync(outDir).filter((f) => f !== 'index.json' && !index.some((e) => `${e.profileId}.json` === f));
  if (extra.length) { drift += extra.length; console.log(`unexpected files: ${extra.join(', ')}`); }
  console.log(drift ? `v3 DRIFTED (${drift})` : `v3 reproduced: ${index.length} profiles`);
  if (drift && !enginePinned) {
    console.log(`sim-engine.js changed (blob ${SOURCE_ENGINE_BLOB} -> ${engineBlob}) and v3 changed with it: create v4 instead of refreshing v3`);
  } else if (!drift) {
    console.log(`provenance: ${enginePinned ? 'pinned' : 'reproduced-after-engine-change'}`);
  }
} else {
  writeFileSync(indexFile, indexBody, 'utf8');
}
process.exitCode = drift ? 1 : 0;
