// Differential test, consumer vs producer (Issue #22 matrix rows), run in the CI job
// `producer` against HexGol at the pinned commit:
//   node tools/hexgol-differential.mjs --hexgol <HexGol checkout>     (after npm run build)
// For every row of HEXGOL_PLANAR_PROFILES, many random seeds (fixed PRNG), several grid
// sizes and densities run INDEPENDENTLY through the production HexGol stepLife() and the
// consumer stepHexGolPlanar(); full state + births/deaths must agree at every tick.
// Plus: neighbour-table sweep (edge 1..16 x 1..16, well-formed torus domain), and a
// detection-power control (a deliberately mismatched rule pairing MUST be caught).
// The Golden Vectors stay the contract; this widens the evidence beyond one seed per row.
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const hexgol = args[args.indexOf('--hexgol') + 1];
if (!hexgol || args.indexOf('--hexgol') < 0) throw new Error('usage: --hexgol <HexGol checkout>');
const root = fileURLToPath(new URL('..', import.meta.url));
const producer = await import(pathToFileURL(join(hexgol, 'src/lib/sim-engine.js')).href);
const { HEXGOL_PLANAR_PROFILES, stepHexGolPlanar } = await import(pathToFileURL(join(root, 'dist/src/engines/hexgol-planar.js')).href);
const { buildHexGolOddRNeighborTable, buildHexGolOddRTorusNeighborTable } = await import(pathToFileURL(join(root, 'dist/src/engines/hexgol-topology.js')).href);

const SEED = 20261110;
const SEEDS_PER_CASE = 25;
const TICKS = 24;
const DENSITIES = [0.15, 0.3, 0.45];
const SIZES = { edge: [[3, 4], [5, 6], [7, 8], [9, 11], [12, 12]], torus: [[4, 3], [6, 6], [8, 5], [10, 12]] };
const MODIFIERS_OFF = { colorMode: 'mix', a1: false, a2: false, a3: false, a4: false, a5: 'off', sysT: false, spN: 0, adia: false };

function mulberry32(a) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const rand = mulberry32(SEED);
const ruleIndexOf = (p) => producer.RULES.findIndex((r) => r.l === p.label
  && r.B.join() === p.birth.join() && r.S.join() === p.survival.join());
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

/** Runs one seed through both engines; returns the first mismatch or null. */
function compare(consumerProfile, producerRuleIndex, boundary, rows, cols, density) {
  const tables = producer.buildNeighbors(rows, cols, 'box');
  const NL = boundary === 'torus' ? tables.torus : tables.edge;
  const n = rows * cols;
  let col = new Uint8Array(n), gh = new Uint8Array(n), age = new Uint16Array(n);
  for (let i = 0; i < n; i += 1) if (rand() < density) { col[i] = 1; age[i] = 1; }
  let nc = new Uint8Array(n), ng = new Uint8Array(n), na = new Uint16Array(n);
  let state = { rows, cols, tick: 0, col: col.slice(), age: age.slice(), ghost: gh.slice() };
  const rule = { birth: [...consumerProfile.birth], survival: [...consumerProfile.survival], label: consumerProfile.label, family: 'totalistic-hex', ...MODIFIERS_OFF };
  const table = Array.from(NL);
  for (let tick = 1; tick <= TICKS; tick += 1) {
    const stats = producer.stepLife({ col, gh, age, nc, ng, na, NL, dmask: tables.mask, meta: producer.RMETA[producerRuleIndex], ...MODIFIERS_OFF, tick });
    [col, nc] = [nc, col]; [gh, ng] = [ng, gh]; [age, na] = [na, age];
    const out = stepHexGolPlanar(consumerProfile.id, state, table, rule);
    state = out.state;
    if (!same(state.col, col) || !same(state.age, age) || !same(state.ghost, gh) || out.births !== stats.births || out.deaths !== stats.deaths) {
      return { tick };
    }
  }
  return null;
}

let runs = 0;
const mismatches = [];
for (const profile of HEXGOL_PLANAR_PROFILES) {
  const ruleIndex = ruleIndexOf(profile);
  if (ruleIndex < 0) throw new Error(`no producer rule for ${profile.id}`);
  for (const [rows, cols] of SIZES[profile.boundary]) {
    for (const density of DENSITIES) {
      for (let s = 0; s < SEEDS_PER_CASE; s += 1) {
        runs += 1;
        const m = compare(profile, ruleIndex, profile.boundary, rows, cols, density);
        if (m) mismatches.push({ profile: profile.tag, rows, cols, density, seed: s, ...m });
      }
    }
  }
}

let tables = 0;
const tableMismatches = [];
for (let r = 1; r <= 16; r += 1) for (let c = 1; c <= 16; c += 1) {
  const p = producer.buildNeighbors(r, c, 'box');
  tables += 1;
  if (!same(Array.from(p.edge), Array.from(buildHexGolOddRNeighborTable(r, c)))) tableMismatches.push(`edge ${r}x${c}`);
  if (r % 2 === 0 && r >= 4 && c >= 3) {
    tables += 1;
    if (!same(Array.from(p.torus), Array.from(buildHexGolOddRTorusNeighborTable(r, c)))) tableMismatches.push(`torus ${r}x${c}`);
  }
}

// Detection power: consumer B2/S35 against producer B2/S34 on the same seeds must disagree.
const s35 = HEXGOL_PLANAR_PROFILES.find((p) => p.survival.join() === '3,5');
const s34Index = producer.RULES.findIndex((r) => r.l === 'H:B2/S34');
let caught = 0;
for (let s = 0; s < 10; s += 1) if (compare(s35, s34Index, 'edge', 7, 8, 0.3)) caught += 1;

const summary = { seed: SEED, trajectories: runs, ticksEach: TICKS, mismatches: mismatches.length, tablesCompared: tables, tableMismatches: tableMismatches.length, detectionPower: `${caught}/10 mismatched-rule runs caught` };
console.log(JSON.stringify(summary));
if (mismatches.length || tableMismatches.length || caught === 0) {
  console.error(JSON.stringify({ mismatches: mismatches.slice(0, 10), tableMismatches: tableMismatches.slice(0, 10) }));
  process.exitCode = 1;
}
