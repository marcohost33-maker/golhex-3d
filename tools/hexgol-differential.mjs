// Differential test, consumer vs producer (Issue #22 matrix rows), run in the CI job
// `producer` against HexGol at the pinned commit:
//   node tools/hexgol-differential.mjs --hexgol <HexGol checkout>     (after npm run build)
// For every row of HEXGOL_PLANAR_PROFILES, many random seeds (fixed PRNG), several grid
// sizes and densities run INDEPENDENTLY through the production HexGol stepLife() and the
// consumer stepHexGolPlanar(); full state + births/deaths must agree at every tick.
// Plus: neighbour-table sweep (edge 1..16 x 1..16, well-formed torus domain), and a
// detection-power control: for EVERY ordered pair of distinct producer rules and both boundaries
// a constructed witness seed (one cell whose neighbour count k lies in the symmetric difference
// of the two birth or survival sets) MUST diverge at tick 1 (240 x 2 = 480 of 480). The earlier
// random-seed control (B2/S35 vs B2/S34, density 0.3) is kept as information only: it caught 5/10,
// i.e. a random seed can miss a real rule difference (NR "Detektionskontrolle aus Zufallsseeds").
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
function compare(consumerProfile, producerRuleIndex, boundary, rows, cols, density, init = null) {
  const tables = producer.buildNeighbors(rows, cols, 'box');
  const NL = boundary === 'torus' ? tables.torus : tables.edge;
  const n = rows * cols;
  let col = new Uint8Array(n), gh = new Uint8Array(n), age = new Uint16Array(n);
  if (init) init(col, age, NL);
  else for (let i = 0; i < n; i += 1) if (rand() < density) { col[i] = 1; age[i] = 1; }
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

let tables = 0, tableControls = 0;
const tableMismatches = [], tableControlMisses = [];
for (let r = 1; r <= 16; r += 1) for (let c = 1; c <= 16; c += 1) {
  const p = producer.buildNeighbors(r, c, 'box');
  tables += 1;
  if (!same(Array.from(p.edge), Array.from(buildHexGolOddRNeighborTable(r, c)))) tableMismatches.push(`edge ${r}x${c}`);
  if (r % 2 === 0 && r >= 4 && c >= 3) {
    tables += 1;
    if (!same(Array.from(p.torus), Array.from(buildHexGolOddRTorusNeighborTable(r, c)))) tableMismatches.push(`torus ${r}x${c}`);
    // Positive control of the table comparison: a torus wraps, so its table cannot equal the edge table.
    tableControls += 1;
    if (same(Array.from(buildHexGolOddRTorusNeighborTable(r, c)), Array.from(buildHexGolOddRNeighborTable(r, c)))) tableControlMisses.push(`${r}x${c}`);
  }
}

// Boundary control: the consumer is handed the producer's table and must refuse a table of the
// other boundary (validateNeighborTable). Every profile against the opposite boundary must throw.
let boundaryControls = 0;
const boundaryMisses = [];
for (const profile of HEXGOL_PLANAR_PROFILES) {
  const other = profile.boundary === 'torus' ? 'edge' : 'torus';
  boundaryControls += 1;
  try {
    compare(profile, ruleIndexOf(profile), other, 6, 6, 0, (col, age) => { col[0] = 1; age[0] = 1; });
    boundaryMisses.push(profile.tag);
  } catch (e) {
    if (!(e instanceof RangeError) || !e.message.includes(`requires exact odd-r ${profile.boundary} topology`)) throw e;
  }
}

// Detection power (information only): consumer B2/S35 against producer B2/S34 on random seeds.
const s35 = HEXGOL_PLANAR_PROFILES.find((p) => p.survival.join() === '3,5');
const s34Index = producer.RULES.findIndex((r) => r.l === 'H:B2/S34');
let caught = 0;
for (let s = 0; s < 10; s += 1) if (compare(s35, s34Index, 'edge', 7, 8, 0.3)) caught += 1;

// Detection power (gate): constructed witness per ordered rule pair. A totalistic rule is fixed by
// (B, S); two different rules differ in some k of B or of S. Seed: an interior cell C with all six
// neighbours in the domain, k of them alive, C dead (birth witness) or alive (survival witness).
// C's next state then differs between the two rules whatever else happens, so tick 1 must diverge.
function witness(a, b) {
  for (let k = 0; k <= 6; k += 1) {
    if (a.birth.includes(k) !== b.B.includes(k)) return { k, alive: false };
    if (a.survival.includes(k) !== b.S.includes(k)) return { k, alive: true };
  }
  return null;
}
const W_ROWS = 6, W_COLS = 6, CENTER = 2 * W_COLS + 2;
let witnessPairs = 0, witnessCaught = 0;
const witnessMisses = [];
for (const profile of HEXGOL_PLANAR_PROFILES) {
  const own = ruleIndexOf(profile);
  producer.RULES.forEach((rule, j) => {
    if (j === own) return;
    const w = witness(profile, rule);
    if (!w) throw new Error(`rules ${profile.label} and ${rule.l} are not distinguishable by (B, S)`);
    witnessPairs += 1;
    const m = compare(profile, j, profile.boundary, W_ROWS, W_COLS, 0, (col, age, NL) => {
      const nbs = Array.from(NL.slice(6 * CENTER, 6 * CENTER + 6));
      if (nbs.length !== 6 || nbs.some((x) => x < 0) || new Set(nbs).size !== 6) throw new Error('witness cell is not interior');
      if (w.alive) { col[CENTER] = 1; age[CENTER] = 1; }
      for (let i = 0; i < w.k; i += 1) { col[nbs[i]] = 1; age[nbs[i]] = 1; }
    });
    if (m && m.tick === 1) witnessCaught += 1;
    else witnessMisses.push({ consumer: profile.tag, producer: rule.l, ...w, divergedAt: m ? m.tick : null });
  });
}

const summary = { seed: SEED, trajectories: runs, ticksEach: TICKS, mismatches: mismatches.length, tablesCompared: tables, tableMismatches: tableMismatches.length, detectionPower: `${caught}/10 mismatched-rule runs caught (random seeds, information only)`,
  witnessDetection: `${witnessCaught}/${witnessPairs} ordered rule pairs diverge at tick 1`,
  tableControl: `${tableControls - tableControlMisses.length}/${tableControls} torus tables differ from edge`,
  boundaryControl: `${boundaryControls - boundaryMisses.length}/${boundaryControls} wrong-boundary tables refused` };
console.log(JSON.stringify(summary));
// 16 rules x 15 others x 2 boundaries; a shrinking pair count would hide a dropped profile.
const EXPECTED_WITNESS_PAIRS = 480;
if (mismatches.length || tableMismatches.length || witnessPairs !== EXPECTED_WITNESS_PAIRS || witnessCaught !== witnessPairs
  || tableControls === 0 || tableControlMisses.length || boundaryControls !== HEXGOL_PLANAR_PROFILES.length || boundaryMisses.length) {
  console.error(JSON.stringify({ mismatches: mismatches.slice(0, 10), tableMismatches: tableMismatches.slice(0, 10), witnessMisses: witnessMisses.slice(0, 10), tableControlMisses, boundaryMisses }));
  process.exitCode = 1;
}
