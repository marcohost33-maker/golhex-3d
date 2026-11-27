// Mutation probe for the water mode of the playable file (worker engine and view):
//   node tools/water-game-mutation-probe.mjs
// Works on a temporary COPY of the sources; the working tree is never modified. Every mutant
// is compiled and run against tests/water-engine.test.ts and tests/water-frame.test.ts.
// Exit code 1 if a mutant survives, or if a mutation no longer applies (update the list).
// The adapter itself (src/engines/hexgol-water.ts) has its own probe: tools/water-mutation-probe.mjs.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const ENGINE = 'src/worker/water-engine.ts';
const VIEW = 'src/view/water-frame.ts';
const ROUTER = 'src/worker/game-handler.ts';

/** [name, file, exact source fragment (must occur once), replacement] */
const MUTANTS = [
  // engine
  ['layer exchange ignored', ENGINE, '{ layerExchange: this.exchange });', '{ layerExchange: 0 });'],
  ['audit on a single layer', ENGINE, 'out.volume.water, this.rows, this.cols, this.layers));', 'out.volume.water, this.rows * this.layers, this.cols, 1));'],
  ['audit counter not advanced', ENGINE, '    steps: summary.steps + 1,', '    steps: summary.steps,'],
  ['budget violations not counted', ENGINE, 'outsideBudget: summary.outsideBudget + (audit.withinBudget ? 0 : 1),', 'outsideBudget: summary.outsideBudget,'],
  ['exact conservation always counted', ENGINE, 'exactlyConserved: summary.exactlyConserved + (audit.exactlyConserved ? 1 : 0),', 'exactlyConserved: summary.exactlyConserved + 1,'],
  ['worst share not tracked', ENGINE, 'worstShare: Math.max(summary.worstShare, share),', 'worstShare: share,'],
  ['drift sign not removed', ENGINE, '(drift < 0n ? -drift : drift) * 1_000_000n', 'drift * 1_000_000n'],
  ['diagnostics of the first step kept', ENGINE, '      diagnostics = out.diagnostics;\n', '      if (s === 0) diagnostics = out.diagnostics;\n'],
  ['advance commits a partial run', ENGINE, "    assertIntIn('steps', steps, 1, WATER_MAX_STEPS_PER_ADVANCE);\n    if (steps * this.water.length", "    if (steps * this.water.length"],
  ['work bound removed', ENGINE, 'if (steps * this.water.length > WATER_MAX_WORK_PER_ADVANCE) {', 'if (false) {'],
  ['pour not stored for every cell', ENGINE, 'for (const i of list as number[]) next[i] = value;', 'next[(list[0] as number) ?? 0] = value;'],
  ['pour writes from the caller list after the check', ENGINE, 'for (const i of list as number[]) next[i] = value;', 'for (const i of cells) next[i] = value;'],
  ['pour accepts values above 1', ENGINE, "!(value >= 0 && value <= 1) || Object.is(value, -0)) throw new RangeError('value must be a fill level in [0, 1]');", "!(value >= 0) || Object.is(value, -0)) throw new RangeError('value must be a fill level in [0, 1]');"],
  ['pour index range not checked', ENGINE, "for (const i of list) if (typeof i !== 'number' || !Number.isSafeInteger(i) || i < 0 || i >= n) throw", "for (const i of list) if (typeof i !== 'number' || !Number.isSafeInteger(i) || i < 0) throw"],
  ['init water not copied', ENGINE, '  const copy = new Float32Array(water);\n', '  const copy = water as Float32Array;\n'],
  ['init length taken from the caller object', ENGINE, '  if (copy.length !== expected) throw', '  if ((water as Float32Array).length !== expected) throw'],
  ['scene kind read twice', ENGINE, '  switch (kind) {', '  switch (scene.kind) {'],
  ['-0 layer coefficient kept at init', ENGINE, 'this.exchange = layerExchange + 0; // -0 -> +0 (the same arithmetic, one spelling in the frame)', 'this.exchange = layerExchange;'],
  ['-0 layer coefficient kept on exchange', ENGINE, '    assertExchange(layerExchange);\n    this.exchange = layerExchange + 0;\n  }', '    assertExchange(layerExchange);\n    this.exchange = layerExchange;\n  }'],
  ['-0 accepted at init', ENGINE, "if (!(v >= 0 && v <= 1) || Object.is(v, -0)) throw new RangeError(`water[${i}]", "if (!(v >= 0 && v <= 1)) throw new RangeError(`water[${i}]"],
  ['frame hands out the live buffer', ENGINE, '    const water = this.water.slice();\n    let massFloat64', '    const water = this.water;\n    let massFloat64'],
  ['layers always reported equal', ENGINE, 'if (bits[i] !== bits[i % sheet]) layersIdentical = false;', ''],
  ['mass summed in float32', ENGINE, 'for (let i = 0; i < water.length; i += 1) massFloat64 += water[i]!;', 'for (let i = 0; i < water.length; i += 1) massFloat64 = Math.fround(massFloat64 + water[i]!);'],
  ['profile switch keeps the old table', ENGINE, '    this.profile = profile;\n    this.table = table;\n', '    this.profile = profile;\n'],
  ['torus well-formedness not checked', ENGINE, '    assertWellFormedHexGolTorus(table, rows, cols, profile.tag);', ''],
  ['scene does not restart the tick', ENGINE, '    this.tickCount = 0;\n    this.diagnostics = NO_DIAGNOSTICS;', '    this.diagnostics = NO_DIAGNOSTICS;'],
  ['scene does not restart the audit', ENGINE, '    this.diagnostics = NO_DIAGNOSTICS;\n    this.audit = NO_AUDIT;\n  }', '    this.diagnostics = NO_DIAGNOSTICS;\n  }'],
  ['dam only in the first layer', ENGINE, 'for (let l = 0; l < layers; l += 1) for (let r = 0; r < rows; r += 1) for (let c = 0; c < wide; c += 1)', 'for (let l = 0; l < 1; l += 1) for (let r = 0; r < rows; r += 1) for (let c = 0; c < wide; c += 1)'],
  ['drop in the first layer', ENGINE, 'const l = Math.floor(layers / 2);', 'const l = 0;'],
  ['random scene ignores the seed', ENGINE, 'let x = seed >>> 0 || 0x9e3779b9;', 'let x = 0x9e3779b9;'],
  ['random scene density', ENGINE, 'if (x / 0x1_0000_0000 < 0.35)', 'if (x / 0x1_0000_0000 < 0.6)'],
  ['failed init keeps the old engine', ENGINE, "          engine = null; // a failed init leaves no engine behind (fail closed, like ca-engine.ts)\n", ''],
  ['water and scene both accepted', ENGINE, "if (start?.water !== undefined && start.scene !== undefined) throw new TypeError('init takes either water or scene, not both');", ''],
  ['frame buffer not transferred', ENGINE, '...frame }, [frame.water.buffer as ArrayBuffer]);', '...frame }, []);'],
  ['correlation id dropped on error', ENGINE, "post({ type: 'error', protocol: WATER_PROTOCOL, ...(id === undefined ? {} : { id }), message }, []);", "post({ type: 'error', protocol: WATER_PROTOCOL, message }, []);"],
  ['layer limit lifted', ENGINE, "assertIntIn('layers', layers, 1, WATER_MAX_LAYERS);\n    assertExchange", "assertIntIn('layers', layers, 1, 1024);\n    assertExchange"],
  // router
  ['water protocol not routed', ROUTER, 'else if (protocol === WATER_PROTOCOL) water(data);', ''],
  // view
  ['layer 0 at the back', VIEW, 'return layout.frontZ - (l + 1) * layout.pitch + (layout.pitch - layout.depth) / 2;', 'return layout.backZ + l * layout.pitch + (layout.pitch - layout.depth) / 2;'],
  ['filled from above', VIEW, "return board.centres[i * 2 + 1]! + board.edge * WATER_FULL_SCALE * (1 - f);", "return board.centres[i * 2 + 1]! - board.edge * WATER_FULL_SCALE * (1 - f);"],
  ['level not scaled by the fill', VIEW, 'writeSidePrism(matrices, k * 16, s, s * f, layout.depth, x, -levelCentre(board, i, f), z);', 'writeSidePrism(matrices, k * 16, s, s, layout.depth, x, -levelCentre(board, i, f), z);'],
  ['mirrored prism (flipped winding)', VIEW, '  m[o + 9] = -sy;', '  m[o + 9] = sy;'],
  ['undrawn cell parked mirrored', VIEW, 'matrices[k * 16 + 13] = -board.centres[i * 2 + 1]!;', 'matrices[k * 16 + 13] = board.centres[i * 2 + 1]!;'],
  ['display threshold off', VIEW, 'if (!(w >= WATER_DISPLAY_MIN)) return 0;', 'if (!(w > 0)) return 0;'],
  ['no floor for small amounts', VIEW, 'return Math.min(1, Math.max(w, WATER_LEVEL_FLOOR));', 'return Math.min(1, w);'],
  ['colour of undrawn cells', VIEW, 'const [r, g, b] = f > 0 ? waterColor(w) : [0, 0, 0];', 'const [r, g, b] = waterColor(w);'],
  ['ramp reversed', VIEW, 'const t = Math.min(1, Math.max(0, w)) * (RAMP.length - 1);', 'const t = (1 - Math.min(1, Math.max(0, w))) * (RAMP.length - 1);'],
  ['pick ignores the water', VIEW, '        if (t < bestT) { bestT = t; best = i; }\n      }\n    }\n  }\n  return best >= 0 ? best : plateCell;', '        if (t < bestT) { bestT = t; }\n      }\n    }\n  }\n  return best >= 0 ? best : plateCell;'],
  ['pick takes the farthest prism', VIEW, '  let bestT = plateT;\n  if (water && water.length === sheet * layers) {', '  let bestT = Infinity;\n  if (water && water.length === sheet * layers) {'],
  ['pick tests the unsquashed hexagon', VIEW, 'const t = rayColumn(board, i, s, layout.depth, origin, [d[0], d[2], -d[1] / f]);', 'const t = rayColumn(board, i, s, layout.depth, [o[0], o[2] - back, -o[1]], [d[0], d[2], -d[1]]);'],
  ['pick uses the wrong layer depth', VIEW, '      const back = layerBackZ(layout, l);\n      for (let i = 0; i < sheet; i += 1) {\n        const f = waterLevel(water[l * sheet + i]!);\n        if (f === 0) continue;', '      const back = layerBackZ(layout, 0);\n      for (let i = 0; i < sheet; i += 1) {\n        const f = waterLevel(water[l * sheet + i]!);\n        if (f === 0) continue;'],
  ['plate pick mirrored', VIEW, 'plateCell = pickCell(board, o[0] + t * d[0], -(o[1] + t * d[1]));', 'plateCell = pickCell(board, o[0] + t * d[0], o[1] + t * d[1]);'],
  ['plate behind the camera accepted', VIEW, '    if (t >= 0) {\n      plateCell = pickCell', '    {\n      plateCell = pickCell'],
  ['depth column of one layer', VIEW, 'for (let l = 0; l < layout.layers; l += 1) out.push(l * sheet + cell);', 'for (let l = 0; l < 1; l += 1) out.push(l * sheet + cell);'],
  ['filled already with any water', VIEW, 'return depthColumnMean(layout, water, cell) >= 0.5;', 'return depthColumnMean(layout, water, cell) > 0;'],
  ['exactly half does not count as filled', VIEW, 'return depthColumnMean(layout, water, cell) >= 0.5;', 'return depthColumnMean(layout, water, cell) > 0.5;'],
  ['cursor level of the last layer', VIEW, "      if (f > 0) { level = f; break; }", "      if (f > 0) { level = f; }"],
  ['cursor always full height', VIEW, "      if (f > 0) { level = f; break; }", "      if (f > 1) { level = f; break; }"],
  ['cell point at the back plate only', VIEW, "      if (f > 0) return [x, -levelCentre(board, cell, f), layerBackZ(layout, l) + layout.depth];", "      if (f > 1) return [x, -levelCentre(board, cell, f), layerBackZ(layout, l) + layout.depth];"],
  ['back plate in front', VIEW, 'board.centres[i * 2]!, -board.centres[i * 2 + 1]!, layout.backZ - layout.plate);', 'board.centres[i * 2]!, -board.centres[i * 2 + 1]!, layout.frontZ);'],
  ['home view without margin', VIEW, 'distance = Math.max(distance, z + (Math.abs(dot(rel, right)) * margin) / tanH, z + (Math.abs(dot(rel, up)) * margin) / tanV);', 'distance = Math.max(distance, z + Math.abs(dot(rel, right)) / tanH, z + Math.abs(dot(rel, up)) / tanV);'],
  ['home view from behind', VIEW, 'const back: Vec3 = [ce * Math.sin(WATER_HOME_AZIMUTH), Math.sin(WATER_HOME_ELEVATION), ce * Math.cos(WATER_HOME_AZIMUTH)];', 'const back: Vec3 = [ce * Math.sin(WATER_HOME_AZIMUTH), Math.sin(WATER_HOME_ELEVATION), -ce * Math.cos(WATER_HOME_AZIMUTH)];'],
];

const work = mkdtempSync(join(tmpdir(), 'golhex-water-game-mutants-'));
try {
  for (const entry of ['src', 'tests', 'contracts', 'tsconfig.json', 'package.json']) cpSync(join(root, entry), join(work, entry), { recursive: true });
  // Windows: a 'dir' symlink needs admin or developer mode (EPERM); a junction does not.
  symlinkSync(join(root, 'node_modules'), join(work, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  const originals = Object.fromEntries([ENGINE, VIEW, ROUTER].map((f) => [f, readFileSync(join(work, f), 'utf8')]));
  const tsc = join(root, 'node_modules/typescript/bin/tsc');
  const run = (cmd, argv) => spawnSync(cmd, argv, { cwd: work, stdio: 'ignore' }).status === 0;
  writeFileSync(join(work, 'tsconfig.probe.json'), JSON.stringify({ extends: './tsconfig.json', include: ['src/**/*.ts', 'tests/water-engine.test.ts', 'tests/water-frame.test.ts'] }));
  // A mutant that does not compile counts as caught.
  const caughtNow = () => !run(process.execPath, [tsc, '-p', 'tsconfig.probe.json'])
    || !run(process.execPath, ['--test', 'dist/tests/water-engine.test.js', 'dist/tests/water-frame.test.js']);

  // Positive control: the unmutated copy must pass, else "caught" means nothing.
  if (caughtNow()) throw new Error('baseline is not green');
  // Every mutation must apply exactly once BEFORE anything is run (a stale list fails fast).
  for (const [name, file, from] of MUTANTS) {
    const count = originals[file].split(from).length - 1;
    if (count !== 1) throw new Error(`mutation '${name}' applies ${count} times (expected exactly once): update tools/water-game-mutation-probe.mjs`);
  }
  const survived = [];
  for (const [name, file, from, to] of MUTANTS) {
    writeFileSync(join(work, file), originals[file].replace(from, to));
    const caught = caughtNow();
    writeFileSync(join(work, file), originals[file]);
    console.log(`${caught ? 'caught  ' : 'SURVIVED'}  ${file.split('/').pop()}  ${name}`);
    if (!caught) survived.push(name);
  }
  console.log(JSON.stringify({ mutants: MUTANTS.length, caught: MUTANTS.length - survived.length, survived }));
  if (survived.length) process.exitCode = 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}
