// Mutation probe for the water consumer (ROADMAP-#9, docs/WATER.md):
//   node tools/water-mutation-probe.mjs [--hexgol <HexGol checkout>]
// Works on a temporary COPY of the sources; the working tree is never modified. Every
// mutant is compiled and run against tests/hexgol-water.test.ts (gate "unit") and, with
// --hexgol, against tools/hexgol-water-differential.mjs (gate "producer"). The two gates
// are reported separately: a mutant only the producer gate catches is a gap in the tests
// that run without a HexGol checkout (PR mutationsprobe-zeigt-vektorluecke).
// Exit code 1 if a mutant survives that is not listed as an expected survivor, or if a
// mutation no longer applies (the source changed: update the list).
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const hexgolAt = args.indexOf('--hexgol');
const hexgol = hexgolAt >= 0 ? resolve(args[hexgolAt + 1]) : null;
const TARGET = 'src/engines/hexgol-water.ts';

/** [name, exact source fragment (must occur once), replacement, expected survivor?] */
const MUTANTS = [
  ['dry threshold higher', 'const DRY_THRESHOLD = 1e-6;', 'const DRY_THRESHOLD = 1e-5;'],
  ['dry threshold lower', 'const DRY_THRESHOLD = 1e-6;', 'const DRY_THRESHOLD = 1e-7;'],
  ['gravity share', 'const GRAVITY_SHARE = 0.5;', 'const GRAVITY_SHARE = 0.25;'],
  ['row exchange', 'const ROW_EXCHANGE = 0.25;', 'const ROW_EXCHANGE = 0.2;'],
  ['sweep order', 'for (let i = n - 1; i >= 0; i -= 1) {\n    const amount', 'for (let i = 0; i < n; i += 1) {\n    const amount'],
  ['no row check for lower neighbour', 'const d4 = j4 >= 0 && Math.floor(j4 / cols) > row ? j4 : -1;', 'const d4 = j4 >= 0 ? j4 : -1;'],
  ['equal split instead of room share', 'next[d4]! + flow * (room4 / totalRoom)', 'next[d4]! + flow * 0.5'],
  ['donor keeps its water', '    next[i] = next[i]! - flow;\n', '    next[i] = next[i]!;\n'],
  ['row flux in place', 'const diff = (snapshot[i]! - snapshot[j]!) * ROW_EXCHANGE;', 'const diff = (next[i]! - next[j]!) * ROW_EXCHANGE;'],
  ['left instead of right neighbour', 'const j = table[i * 6 + 3]!;', 'const j = table[i * 6 + 2]!;'],
  ['wrong table slots', 'const j4 = table[base + 4]!;', 'const j4 = table[base + 0]!;'],
  ['layer flux from the row-levelled state', 'const own = snapshot[from + i]!;', 'const own = next[from + i]!;'],
  ['layer end not closed', 'const after = layer < layers - 1 ?', 'const after = layer < layers ?'],
  ['one-sided layer flux', 'const net = (before + after) * c;', 'const net = before * c;'],
  ['layer flux sign', 'next[from + i] = next[from + i]! + net;', 'next[from + i] = next[from + i]! - net;'],
  ['layer coefficient limit', 'export const MAX_LAYER_EXCHANGE = 0.125;', 'export const MAX_LAYER_EXCHANGE = 0.25;'],
  ['-0 accepted', '|| Object.is(value, -0)) {\n      throw new RangeError(', '|| false) {\n      throw new RangeError('],
  ['any table accepted', '    if (neighbor !== expected[index]) {', '    if (false && neighbor !== expected[index]) {'],
  ['torus well-formedness not checked', "  if (profile.boundary === 'torus') assertWellFormedHexGolTorus(table, rows, cols, profile.tag);\n", '\n'],
  ['kernel reads the caller table', '  planarKernel(water, table, cols, next, new Float32Array(n), counters);', '  planarKernel(water, neighborTable, cols, next, new Float32Array(n), counters);'],
  ['state not copied before validation', '  copy.set(water);\n  assertFillLevels(copy, expected, what);\n  return copy;', '  assertFillLevels(water, expected, what);\n  return water;'],
  ['audit accepts values outside [0, 1]', "  const b = exactMassUnits(Array.from(privateCopy(before, total, 'before')));", '  const b = exactMassUnits(Array.from(before));'],
  ['blocked and floor swapped', 'if (d4 >= 0 || d5 >= 0) counters.capacityBlocked += 1;', 'if (!(d4 >= 0 || d5 >= 0)) counters.capacityBlocked += 1;'],
  ['budget far too large', 'const STORE_BUDGET_UNITS = (1n << (1074n - 25n))', 'const STORE_BUDGET_UNITS = (1n << (1074n - 1n))'],
  ['store bound without row edges', 'const perSheet = 3 * sheet + 2 * rowEdges +', 'const perSheet = 3 * sheet +'],
  ['tick not advanced', 'state: Object.freeze({ rows, cols, tick: tick + 1, water: next })', 'state: Object.freeze({ rows, cols, tick, water: next })'],
  // Defensive check: no input in any corpus triggers it, so removing it cannot be observed.
  ['output range check off', '    if (!(value >= 0 && value <= 1) || Object.is(value, -0)) {\n      // Argued', '    if (false) {\n      // Argued', true],
  ['-0 in the output not refused', '    if (!(value >= 0 && value <= 1) || Object.is(value, -0)) {\n      // Argued', '    if (!(value >= 0 && value <= 1)) {\n      // Argued', true],
];

const work = mkdtempSync(join(tmpdir(), 'golhex-water-mutants-'));
try {
  for (const entry of ['src', 'tests', 'contracts', 'tools', 'evidence', 'docs', 'tsconfig.json', 'package.json', 'README.md']) {
    cpSync(join(root, entry), join(work, entry), { recursive: true });
  }
  // Windows: a 'dir' symlink needs admin or developer mode (EPERM); a junction does not.
  symlinkSync(join(root, 'node_modules'), join(work, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  const original = readFileSync(join(work, TARGET), 'utf8');
  const tsc = join(root, 'node_modules/typescript/bin/tsc');
  const run = (cmd, argv) => spawnSync(cmd, argv, { cwd: work, stdio: 'ignore' }).status === 0;
  const gates = () => {
    writeFileSync(join(work, 'tsconfig.probe.json'), JSON.stringify({ extends: './tsconfig.json', include: ['src/**/*.ts', 'tests/hexgol-water.test.ts'] }));
    // A mutant that does not compile counts as caught by the unit gate.
    if (!run(process.execPath, [tsc, '-p', 'tsconfig.probe.json'])) return { unit: true, producer: null };
    const unit = !run(process.execPath, ['--test', 'dist/tests/hexgol-water.test.js']);
    const producer = hexgol ? !run(process.execPath, ['tools/hexgol-water-differential.mjs', '--hexgol', hexgol]) : null;
    return { unit, producer };
  };

  // Positive control: the unmutated copy must pass every gate, else "caught" means nothing.
  const baseline = gates();
  if (baseline.unit || baseline.producer) throw new Error(`baseline is not green: ${JSON.stringify(baseline)}`);

  // Every mutation must apply exactly once BEFORE anything is run (a stale list fails fast).
  for (const [name, from] of MUTANTS) {
    const count = original.split(from).length - 1;
    if (count !== 1) throw new Error(`mutation '${name}' applies ${count} times (expected exactly once): update tools/water-mutation-probe.mjs`);
  }
  const results = [];
  for (const [name, from, to, expectedSurvivor = false] of MUTANTS) {
    writeFileSync(join(work, TARGET), original.replace(from, to));
    const g = gates();
    results.push({ name, unit: g.unit, producer: g.producer, caught: g.unit || g.producer === true, expectedSurvivor });
  }
  const caught = results.filter((r) => r.caught).length;
  const unitOnlyGaps = results.filter((r) => !r.unit && r.producer === true).map((r) => r.name);
  const unexpected = results.filter((r) => r.caught === r.expectedSurvivor).map((r) => r.name);
  for (const r of results) {
    console.log(`${r.caught ? 'caught  ' : 'SURVIVED'} unit=${r.unit ? 'x' : '-'} producer=${r.producer === null ? 'n/a' : r.producer ? 'x' : '-'}  ${r.name}`);
  }
  console.log(JSON.stringify({ mutants: results.length, caught, producerGate: hexgol ? 'run' : 'not run', caughtOnlyByProducerGate: unitOnlyGaps, unexpected }));
  if (unexpected.length) process.exitCode = 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}
