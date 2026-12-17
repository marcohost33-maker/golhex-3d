// Adversarial search against the float32 water rounding budget (todo P3, Reaudit R2 P1 "Wasserbudget
// formal pruefen"). Not a proof: a hill-climbing falsification attempt. For every case it maximises
// |exact mass drift| / budget of ONE step of the consumer (stepHexGolWater / stepHexGolWaterVolume,
// audited by waterMassAudit) over float32 fields in [0, 1] (rounding-stress values, near-1 values,
// bit-neighbour moves). Fails (exit 1) if any evaluated step leaves the budget.
//   node tools/water-budget-adversary.mjs [--seed N] [--iter N] [--restarts N]     (after npm run build)
// Measured 2026-12-17 (seeds 2..5, 6000 iterations, 4 x 1.44e6 steps): 0 outside, worst 0.4436 of the
// budget on the 3x1 edge column (4 of its 9 stores round the same way); the random-seed evidence
// evidence/water/water-audit-v1.json reaches 0.3333 (2x1). Witness pinned in tests/hexgol-water.test.ts.
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const W = await import(pathToFileURL(join(root, 'dist/src/engines/hexgol-water.js')).href);
const T = await import(pathToFileURL(join(root, 'dist/src/engines/hexgol-topology.js')).href);
const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i < 0 ? fallback : Number(process.argv[i + 1]); };
const SEED = arg('--seed', 1), ITER = arg('--iter', 1500), RESTARTS = arg('--restarts', 6);
for (const [k, v] of Object.entries({ SEED, ITER, RESTARTS })) if (!Number.isSafeInteger(v) || v < 0) throw new Error(`${k} must be a non-negative integer`);

let a = (0x9e3779b9 ^ SEED) | 0;
const rand = () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const f32 = Math.fround;
const SPECIAL = [0, 1, f32(1 - 2 ** -24), 2 ** -149, 2 ** -126, f32(1e-6), f32(1.0000001e-6), 0.5, f32(1 / 3), f32(2 / 3), f32(0.1), f32(1 - 2 ** -23), f32(2 ** -24 + 2 ** -47)];
function value() {
  const u = rand();
  if (u < 0.35) return SPECIAL[Math.floor(rand() * SPECIAL.length)];
  if (u < 0.55) return f32(1 - rand() * 2 ** -Math.floor(rand() * 24));
  return f32(rand());
}
const view = new DataView(new ArrayBuffer(4));
function mutate(w) {
  const out = w.slice();
  for (let m = 1 + Math.floor(rand() * 2); m > 0; m -= 1) {
    const j = Math.floor(rand() * out.length);
    if (rand() < 0.5) { out[j] = value(); continue; }
    view.setFloat32(0, out[j]);
    view.setUint32(0, (view.getUint32(0) + (rand() < 0.5 ? -1 : 1) * (1 + Math.floor(rand() * 8))) >>> 0);
    const v = view.getFloat32(0);
    if (v >= 0 && v <= 1) out[j] = v;
  }
  return out;
}

const CASES = [];
for (const boundary of ['edge', 'torus']) {
  const sizes = boundary === 'torus' ? [[4, 3], [4, 4], [6, 3]] : [[2, 1], [1, 2], [2, 2], [3, 1], [2, 3], [3, 3], [4, 2]];
  for (const [rows, cols] of sizes) for (const [layers, ex] of [[1, 0], [2, 0.125], [3, 0.125], [2, f32(0.1)]]) CASES.push({ boundary, rows, cols, layers, ex });
}

let steps = 0, outside = 0, worst = { ratio: 0 };
for (const c of CASES) {
  const table = c.boundary === 'torus' ? T.buildHexGolOddRTorusNeighborTable(c.rows, c.cols) : T.buildHexGolOddRNeighborTable(c.rows, c.cols);
  const id = `rval:water|odd-r|${c.boundary}|float32`;
  const n = c.rows * c.cols * c.layers;
  const score = (w) => {
    const after = c.layers === 1 && c.ex === 0
      ? W.stepHexGolWater(id, { rows: c.rows, cols: c.cols, tick: 0, water: w }, table).state.water
      : W.stepHexGolWaterVolume(id, { rows: c.rows, cols: c.cols, layers: c.layers, tick: 0, water: w }, table, { layerExchange: c.ex }).volume.water;
    const audit = W.waterMassAudit(id, w, after, c.rows, c.cols, c.layers);
    steps += 1;
    if (!audit.withinBudget) { outside += 1; console.error(`OUTSIDE BUDGET ${JSON.stringify(c)} ${JSON.stringify(Array.from(w))}`); }
    const d = BigInt(audit.driftUnits);
    return Number(((d < 0n ? -d : d) * 1_000_000_000n) / BigInt(audit.budgetUnits)) / 1e9;
  };
  for (let r = 0; r < RESTARTS; r += 1) {
    let cur = Float32Array.from({ length: n }, value), s = score(cur);
    for (let it = 0; it < ITER; it += 1) { const next = mutate(cur), sn = score(next); if (sn >= s) { cur = next; s = sn; } }
    if (s > worst.ratio) worst = { ratio: s, case: c, field: Array.from(cur) };
  }
}
console.log(JSON.stringify({ seed: SEED, iter: ITER, restarts: RESTARTS, cases: CASES.length, steps, outsideBudget: outside, worstRatioOfBudget: worst.ratio, worstCase: worst.case, worstField: worst.field }));
process.exitCode = outside ? 1 : 0;
