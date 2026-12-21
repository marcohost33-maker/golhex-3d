// Mutation probe for the water mode in game/app.ts (DOM, three.js), judged by the REAL browser gate:
//   node tools/game-app-mutation-probe.mjs [--jobs 3]
// Each mutant gets its own temporary copy of the repository (the working tree is never modified):
// the copy is mutated, the playable file is rebuilt and re-pinned there, and tools/game-check.mjs
// runs against it. A mutant counts as caught only if one of the gates NAMED for it fails (a gate
// that fails for another reason, e.g. a timeout on a loaded machine, does not count).
// Slow (one full gate run per mutant, a few minutes each) and local only; not part of CI.
// The mutants are the ones an independent second reading (2026-11-27) used to show blind spots of
// the gate, plus regressions of the fixes made after it. DOM-free logic has its own, fast probe:
// tools/water-game-mutation-probe.mjs.
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const APP = 'game/app.ts';
const jobsAt = process.argv.indexOf('--jobs');
const JOBS = jobsAt >= 0 ? Math.max(1, Number(process.argv[jobsAt + 1])) : 3;

/** [name, exact source fragment (must occur once), replacement, gates of which at least one must fail] */
const MUTANTS = [
  ['layer exchange text wrong', '(c === 0 ? \'0\' : `1/${Math.round(1 / c)}`)', '(c === 0 ? \'0\' : `1/${Math.round(2 / c)}`)', ['W10']],
  ['status line: Torus and Becken swapped', "row?.boundary === 'torus' ? 'Torus' : 'Becken'", "row?.boundary === 'torus' ? 'Becken' : 'Torus'", ['W10']],
  ['status line: layers equal/different inverted', "frame.layersIdentical ? 'gleich' : 'verschieden'", "frame.layersIdentical ? 'verschieden' : 'gleich'", ['W10']],
  ['status line: wrong amount of water', 'popLabel.textContent = `Wassermenge ${massText(frame.massFloat64)}`;', 'popLabel.textContent = `Wassermenge ${massText(2 * frame.massFloat64 + 1)}`;', ['W10']],
  ['both legends always shown', '  legend.hidden = !isCa;\n  waterLegend.hidden = !isWater;', '  legend.hidden = false;\n  waterLegend.hidden = false;', ['W10', 'W7']],
  ['Spiel floor stays visible in the water mode', '  if (floor) floor.visible = isCa;\n', '', ['W7']],
  ['water back plate stays visible in Spiel', '  if (waterPlate) waterPlate.visible = isWater;\n', '', ['W7']],
  ['rebuilt water meshes always visible (late reply)', "waterPlate.visible = waterMesh.visible = gameMode === 'water';", 'waterPlate.visible = waterMesh.visible = true;', ['W11']],
  ['water labels written in any mode (late reply)', "  if (gameMode === 'water') {\n    waterLabels(frame);\n    setCursor(cursorIndex); // the cursor follows the water level of its cell\n  }", "  waterLabels(frame);\n  if (gameMode === 'water') setCursor(cursorIndex);", ['W11', 'W7']],
  ['edit not dropped while a start is in flight', '  if (cells.length === 0 || startsInFlight > 0) return false;', '  if (cells.length === 0) return false;', ['W11']],
  ['scene change does not count as in flight', "  startsInFlight += 1;\n  quiet(water({ type: 'scene', scene: currentScene() })", "  startsInFlight += 0;\n  quiet(water({ type: 'scene', scene: currentScene() })", ['W11', 'W12']],
  ['scene change does not stop the simulation', 'function setWaterScene(kind: WaterSceneKind): void {\n  setPlaying(false);\n', 'function setWaterScene(kind: WaterSceneKind): void {\n', ['W6']],
  ['cell cursor back at the front of the stack', '    cursor.position.set(point[0], point[1], point[2] + 0.01);', '    cursor.position.set(b.centres[i * 2]!, -b.centres[i * 2 + 1]!, wLayout.frontZ + 0.01);', ['W5']],
  ['a click edits one layer only', 'cells: cells.flatMap((i) => depthColumn(wLayout, i)), value }));', 'cells, value }));', ['W4']],
  ['water advance sent to the Spiel engine', "gameMode === 'water' ? water({ type: 'advance', steps })", "gameMode === 'water' ? ca({ type: 'advance', steps })", ['W1']],
];

const original = readFileSync(join(root, APP), 'utf8');
for (const [name, from] of MUTANTS) {
  const count = original.split(from).length - 1;
  if (count !== 1) throw new Error(`mutation '${name}' applies ${count} times (expected exactly once): update tools/game-app-mutation-probe.mjs`);
}

function runOne([name, from, to, expected]) {
  return new Promise((resolve) => {
    const work = mkdtempSync(join(tmpdir(), 'golhex-app-mutant-'));
    const done = (result) => { rmSync(work, { recursive: true, force: true }); resolve({ name, expected, ...result }); };
    for (const entry of ['src', 'game', 'tools', 'contracts', 'evidence', 'package.json', 'tsconfig.json']) cpSync(join(root, entry), join(work, entry), { recursive: true });
    symlinkSync(join(root, 'node_modules'), join(work, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
    if (to !== null) writeFileSync(join(work, APP), original.replace(from, to));
    const built = spawnSync(process.execPath, ['tools/build-game.mjs', '--write'], { cwd: work, stdio: 'ignore' });
    if (built.status !== 0) { done({ failed: ['BUILD'], caught: true }); return; }
    let out = '';
    const child = spawn(process.execPath, ['tools/game-check.mjs'], { cwd: work });
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('close', () => {
      const failed = [...out.matchAll(/^\s*"(\w+)": "FAIL/gm)].map((m) => m[1]);
      const ran = out.includes('game gate');
      // Without the tail a gate that never started (e.g. a missing browser build) is undiagnosable.
      done({ failed, ran, caught: ran && expected.some((g) => failed.includes(g)), ...(ran ? {} : { tail: out.slice(-600) }) });
    });
  });
}

// Positive control: the unmutated copy must pass every gate, else "caught" means nothing.
const baseline = await runOne(['baseline', '', null, []]);
if (!baseline.ran || baseline.failed.length > 0) throw new Error(`baseline is not green: ${JSON.stringify(baseline)}`);
console.log('baseline: all gates ok');

const results = [];
const queue = [...MUTANTS];
await Promise.all(Array.from({ length: JOBS }, async () => {
  for (let m = queue.shift(); m !== undefined; m = queue.shift()) {
    const r = await runOne(m);
    results.push(r);
    console.log(`${r.caught ? 'caught  ' : 'SURVIVED'}  ${r.name}  expected ${r.expected.join('|')}  failed ${r.failed.join(',') || '-'}`);
  }
}));
const survived = results.filter((r) => !r.caught).map((r) => r.name);
console.log(JSON.stringify({ mutants: results.length, caught: results.length - survived.length, survived }));
if (survived.length) process.exitCode = 1;
