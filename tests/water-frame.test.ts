// View of the water volume (src/view/water-frame.ts): upright sheet geometry, the fill-level
// encoding (area and colour), picking by visible geometry, home view. Display only.
import assert from 'node:assert/strict';
import test from 'node:test';
import { prismTemplate, transformPoint } from '../src/object/instances.js';
import { SQRT3 } from '../src/view/ca-frame.js';
import {
  WATER_DISPLAY_MIN, WATER_FULL_SCALE, WATER_LEVEL_FLOOR, depthColumn, depthColumnFilled, depthColumnMean, layerBackZ, pickWater, waterBoxCorners,
  waterCellPoint, waterColor, waterCursor, waterHomeView, waterLayout, waterLevel, writeWaterBackplate, writeWaterInstances,
} from '../src/view/water-frame.js';

const luminance = ([r, g, b]: readonly [number, number, number]): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

test('layout: upright sheet, layer 0 in front, the stack centred on the origin', () => {
  const layout = waterLayout(6, 5, 4);
  assert.equal(layout.frontZ, -layout.backZ);
  assert.equal(layout.frontZ - layout.backZ, 4 * layout.pitch);
  assert.ok(layout.depth < layout.pitch);
  for (let l = 0; l < 4; l += 1) {
    const back = layerBackZ(layout, l);
    assert.ok(back > layout.backZ && back + layout.depth < layout.frontZ, `layer ${l} inside the stack`);
    if (l > 0) assert.ok(back + layout.depth < layerBackZ(layout, l - 1), 'sheets do not touch, layer 0 is the front one');
  }
  assert.throws(() => waterLayout(6, 5, 0), /layers/);
  assert.throws(() => waterLayout(0, 5, 1), /rows/);
});

test('fill level -> drawn height share: proportional to the fill level, floor for small amounts, nothing below the display threshold', () => {
  assert.equal(waterLevel(0), 0);
  assert.equal(waterLevel(WATER_DISPLAY_MIN / 2), 0);
  assert.equal(waterLevel(Number.NaN), 0);
  assert.equal(waterLevel(WATER_DISPLAY_MIN), WATER_LEVEL_FLOOR, 'floor: a little water stays visible');
  for (const w of [0.1, 0.25, 0.5, 0.75, 1]) assert.equal(waterLevel(w), w, `share at ${w}`);
  assert.equal(waterLevel(1.5), 1);
  assert.ok(WATER_FULL_SCALE < 1, 'a gap stays between full neighbours');
});

test('colour ramp: luminance strictly decreasing with the fill level, channels in [0, 1]', () => {
  let last = Infinity;
  for (let k = 0; k <= 20; k += 1) {
    const c = waterColor(k / 20);
    for (const v of c) assert.ok(v >= 0 && v <= 1);
    const lum = luminance(c);
    assert.ok(lum < last, `luminance at ${k / 20}`);
    last = lum;
  }
  assert.deepEqual(waterColor(-1), waterColor(0));
  assert.deepEqual(waterColor(2), waterColor(1));
});

test('instances: every drawn prism lies on its side, filled from below, with outward winding', () => {
  const [rows, cols, layers] = [4, 3, 2];
  const layout = waterLayout(rows, cols, layers);
  const sheet = rows * cols;
  const water = new Float32Array(sheet * layers);
  water[0] = 1; // layer 0, row 0, col 0
  water[sheet + 7] = 0.25; // layer 1, row 2, col 1
  water[5] = WATER_DISPLAY_MIN / 4; // holds water but is not drawn
  const matrices = new Float32Array(water.length * 16).fill(9);
  const colors = new Float32Array(water.length * 3).fill(9);
  writeWaterInstances(layout, water, matrices, colors);
  const t = prismTemplate();
  const s = WATER_FULL_SCALE;
  for (const k of [0, sheet + 7]) {
    const l = Math.floor(k / sheet);
    const i = k % sheet;
    const f = water[k]!;
    const cx = layout.board.centres[i * 2]!;
    const cy = -layout.board.centres[i * 2 + 1]!;
    const back = layerBackZ(layout, l);
    let lowest = Infinity;
    let highest = -Infinity;
    for (let v = 0; v < 12; v += 1) {
      const [x, y, z] = transformPoint(matrices, k, t.positions[v * 3]!, t.positions[v * 3 + 1]!, t.positions[v * 3 + 2]!);
      // The regular hexagon of radius s, squashed towards its lowest corner (y = cy - s) by the share f.
      const yRegular = cy - s + (y - (cy - s)) / f;
      assert.ok(Math.abs(Math.hypot(x - cx, yRegular - cy) - s) < 1e-5, 'corner of the squashed hexagon, in the x/y plane');
      assert.ok(Math.abs(z - (v < 6 ? back + layout.depth : back)) < 1e-6, 'top ring = front face, bottom ring = back face');
      lowest = Math.min(lowest, y);
      highest = Math.max(highest, y);
    }
    assert.ok(Math.abs(lowest - (cy - s)) < 1e-6, 'the lowest corner stays at the bottom of the cell');
    assert.ok(Math.abs(highest - lowest - 2 * s * f) < 1e-6, 'drawn height = fill level x cell height');
    // Proper (orientation preserving) linear part: determinant s * (s f) * depth > 0.
    const o = k * 16;
    const det = matrices[o]! * (matrices[o + 5]! * matrices[o + 10]! - matrices[o + 9]! * matrices[o + 6]!)
      - matrices[o + 4]! * (matrices[o + 1]! * matrices[o + 10]! - matrices[o + 9]! * matrices[o + 2]!)
      + matrices[o + 8]! * (matrices[o + 1]! * matrices[o + 6]! - matrices[o + 5]! * matrices[o + 2]!);
    assert.ok(Math.abs(det - s * s * f * layout.depth) < 1e-5 && det > 0);
    assert.deepEqual(Array.from(colors.slice(k * 3, k * 3 + 3)), Array.from(Float32Array.from(waterColor(water[k]!))));
  }
  // Row 0 is on top, the row index grows downwards (direction of gravity).
  assert.ok(matrices[0 * 16 + 13]! > matrices[(sheet + 7) * 16 + 13]!);
  // Pointy-top neighbours in a row are sqrt(3) apart.
  assert.ok(Math.abs(layout.board.centres[2]! - layout.board.centres[0]! - SQRT3) < 1e-12);
  // Not drawn: zero linear part, black, finite.
  for (const k of [5, 1, sheet]) {
    const o = k * 16;
    const i = k % sheet;
    assert.deepEqual([matrices[o], matrices[o + 6], matrices[o + 9]], [0, 0, 0]);
    assert.deepEqual([matrices[o + 12], matrices[o + 13], matrices[o + 14]],
      [Math.fround(layout.board.centres[i * 2]!), Math.fround(-layout.board.centres[i * 2 + 1]!), Math.fround(layerBackZ(layout, Math.floor(k / sheet)))], 'parked at its own cell');
    assert.equal(matrices[o + 15], 1);
    assert.deepEqual(Array.from(colors.slice(k * 3, k * 3 + 3)), [0, 0, 0]);
  }
  assert.ok(matrices.every(Number.isFinite));
  // Fail closed before touching the outputs.
  const untouched = new Float32Array(16).fill(7);
  assert.throws(() => writeWaterInstances(layout, water, untouched, colors), /instance buffers/);
  assert.ok(untouched.every((v) => v === 7));
  assert.throws(() => writeWaterInstances(layout, water.slice(1), matrices, colors), /water must have length/);
});

test('back plate: one tile per sheet cell behind the last layer', () => {
  const layout = waterLayout(4, 3, 2);
  const plate = new Float32Array(12 * 16);
  writeWaterBackplate(layout, plate);
  for (let i = 0; i < 12; i += 1) {
    assert.equal(plate[i * 16 + 14], Math.fround(layout.backZ - layout.plate));
    assert.equal(plate[i * 16 + 6], Math.fround(layout.plate));
    assert.equal(plate[i * 16 + 12], Math.fround(layout.board.centres[i * 2]!));
  }
  assert.throws(() => writeWaterBackplate(layout, new Float32Array(16)), /back plate buffer/);
});

test('picking: straight from the front every sheet cell is picked, with water and without', () => {
  const [rows, cols, layers] = [6, 5, 3];
  const layout = waterLayout(rows, cols, layers);
  const sheet = rows * cols;
  const water = new Float32Array(sheet * layers);
  for (let i = 0; i < sheet; i += 1) if (i % 3 === 0) water[(i % layers) * sheet + i] = i % 2 === 0 ? 1 : 0.2;
  for (let i = 0; i < sheet; i += 1) {
    const x = layout.board.centres[i * 2]!;
    const y = -layout.board.centres[i * 2 + 1]!;
    assert.equal(pickWater(layout, [x, y, 50], [0, 0, -1], water), i, `cell ${i} with the volume`);
    assert.equal(pickWater(layout, [x, y, 50], [0, 0, -1], null), i, `cell ${i} on the back plate`);
  }
  assert.equal(pickWater(layout, [1000, 0, 50], [0, 0, -1], water), -1, 'beside the sheet');
  assert.equal(pickWater(layout, [0, 0, 50], [0, 0, 1], water), -1, 'looking away');
  assert.equal(pickWater(layout, [Number.NaN, 0, 50], [0, 0, -1], water), -1);
});

test('picking by visible geometry: a prism in front wins over the back plate cell behind it', () => {
  const [rows, cols, layers] = [8, 8, 4];
  const layout = waterLayout(rows, cols, layers);
  const sheet = rows * cols;
  const target = 3 * cols + 6;
  const water = new Float32Array(sheet * layers);
  water[target] = 1; // front layer only
  // Aim at the centre of the prism's FRONT face from the side: the ray continues to a different back plate cell.
  const [px, py, pz] = waterCellPoint(layout, water, target);
  assert.equal(pz, layerBackZ(layout, 0) + layout.depth);
  const d: [number, number, number] = [-0.8, 0, -0.6];
  const o: [number, number, number] = [px - d[0] * 20, py - d[1] * 20, pz - d[2] * 20];
  const behind = pickWater(layout, o, d, null);
  assert.ok(behind >= 0 && behind !== target, `the plane-only pick is another cell (${behind})`);
  assert.equal(pickWater(layout, o, d, water), target, 'the visible prism is picked');
  // Positive control for the fallback: without that prism the same ray gives the plate cell.
  water[target] = 0;
  assert.equal(pickWater(layout, o, d, water), behind);
  // A film in a deeper layer is hit only where it is drawn (the bottom of its cell); from an
  // oblique direction a ray through the EMPTY upper part of that cell goes on to another plate cell.
  water[2 * sheet + target] = WATER_DISPLAY_MIN; // drawn at the floor share
  const [cx, cy] = [layout.board.centres[target * 2]!, -layout.board.centres[target * 2 + 1]!];
  const [fx, fy, fz] = waterCellPoint(layout, water, target);
  assert.deepEqual([fx, fz], [cx, layerBackZ(layout, 2) + layout.depth]);
  assert.ok(Math.abs(fy - (cy - WATER_FULL_SCALE * (1 - WATER_LEVEL_FLOOR))) < 1e-12, 'the film sits at the bottom of the cell');
  const from = (x: number, y: number, z: number): [number, number, number] => [x - d[0] * 20, y - d[1] * 20, z - d[2] * 20];
  assert.equal(pickWater(layout, from(fx, fy, fz), d, water), target, 'on the film: the cell');
  const upper = pickWater(layout, from(cx, cy + 0.5, fz), d, water);
  assert.ok(upper >= 0 && upper !== target, 'above the film, obliquely: the plate cell behind');
  assert.equal(pickWater(layout, [cx, cy + 0.5, 50], [0, 0, -1], water), target, 'above the film, from the front: the plate tile of the same cell');
  assert.deepEqual(waterCellPoint(layout, null, target), [cx, cy, layout.backZ]);
  // Seen from BEHIND, the back plate is in front of the water: the plate cell the ray meets first
  // wins, even though the ray goes on into a water prism of another cell.
  water[target] = 1;
  const [bx, by, bz] = waterCellPoint(layout, water, target); // front face of the front prism
  const e: [number, number, number] = [0.8, 0, 0.6];
  const rear: [number, number, number] = [bx - e[0] * 20, by - e[1] * 20, bz - e[2] * 20];
  assert.ok(rear[2] < layout.backZ - layout.plate, 'the origin is behind the plate');
  const rearPlate = pickWater(layout, rear, e, null);
  assert.ok(rearPlate >= 0 && rearPlate !== target);
  assert.equal(pickWater(layout, rear, e, water), rearPlate);
});

test('an edit acts through the whole depth of a sheet cell', () => {
  const layout = waterLayout(4, 3, 3);
  assert.deepEqual(depthColumn(layout, 5), [5, 17, 29]);
  assert.throws(() => depthColumn(layout, 12), /sheet cell/);
  const water = new Float32Array(36);
  water[5] = 1; water[17] = 0.5;
  assert.equal(depthColumnMean(layout, water, 5), 0.5);
  assert.equal(depthColumnMean(layout, water, 0), 0);
  // "Filled" = at least half full on average over the depth: a click empties such a cell, fills any other.
  assert.equal(depthColumnFilled(layout, water, 5), true, 'exactly half counts as filled');
  water[17] = 0.25; // mean 5/12
  assert.equal(depthColumnFilled(layout, water, 5), false, 'some water, but less than half: a click fills it');
  assert.equal(depthColumnFilled(layout, water, 0), false);
  water[0] = 1; water[12] = 1; water[24] = 1;
  assert.equal(depthColumnFilled(layout, water, 0), true);
});

test('the cell cursor sits on what a click at its centre edits (second reading B3)', () => {
  const [rows, cols, layers] = [24, 24, 4];
  const layout = waterLayout(rows, cols, layers);
  const sheet = rows * cols;
  const view = waterHomeView(layout, 45, 1.5);
  const ray = (p: readonly [number, number, number]): [number, number, number] => [p[0] - view.position[0], p[1] - view.position[1], p[2] - view.position[2]];
  // Empty volume, home view: for EVERY cell a click on the cursor centre picks that cell.
  for (let i = 0; i < sheet; i += 1) {
    const { point, level } = waterCursor(layout, null, i);
    assert.equal(level, 1);
    assert.equal(point[2], layout.backZ, 'on the back plate tile');
    assert.equal(pickWater(layout, [...view.position], ray(point), null), i, `cell ${i}`);
  }
  // Positive control for the finding: a cursor at the FRONT of the stack marks another cell from this view.
  const centre = 12 * cols + 12;
  const front: [number, number, number] = [layout.board.centres[centre * 2]!, -layout.board.centres[centre * 2 + 1]!, layout.frontZ];
  assert.notEqual(pickWater(layout, [...view.position], ray(front), null), centre);
  // With water in the cell the cursor moves onto the front-most drawn water and takes its level.
  const water = new Float32Array(sheet * layers);
  water[2 * sheet + centre] = 0.5;
  const onWater = waterCursor(layout, water, centre);
  assert.equal(onWater.level, 0.5);
  assert.deepEqual(onWater.point, waterCellPoint(layout, water, centre));
  assert.equal(onWater.point[2], layerBackZ(layout, 2) + layout.depth);
  assert.equal(pickWater(layout, [...view.position], ray(onWater.point), water), centre);
  water[centre] = WATER_DISPLAY_MIN; // a film in the front layer wins
  assert.equal(waterCursor(layout, water, centre).level, WATER_LEVEL_FLOOR);
  assert.equal(waterCursor(layout, water, centre).point[2], layerBackZ(layout, 0) + layout.depth);
});

test('home view: every box corner is inside the frame, at least one touches the margin', () => {
  for (const [rows, cols, layers, aspect] of [[16, 16, 1, 1.6], [24, 24, 4, 1.4], [32, 32, 8, 0.6]] as const) {
    const layout = waterLayout(rows, cols, layers);
    const fov = 45;
    const view = waterHomeView(layout, fov, aspect);
    const back = [0, 1, 2].map((k) => view.position[k]! - view.target[k]!);
    const distance = Math.hypot(...back);
    const b = back.map((v) => v / distance);
    const rl = Math.hypot(b[2]!, b[0]!);
    const right = [b[2]! / rl, 0, -b[0]! / rl];
    const up = [b[1]! * right[2]! - b[2]! * right[1]!, b[2]! * right[0]! - b[0]! * right[2]!, b[0]! * right[1]! - b[1]! * right[0]!];
    const tanV = Math.tan((fov * Math.PI) / 360);
    let tightest = 0;
    assert.ok(view.position[2]! > layout.frontZ, 'the camera is in front of the sheet stack');
    for (const p of waterBoxCorners(layout)) {
      const rel = [0, 1, 2].map((k) => p[k]! - view.position[k]!);
      const depth = -(rel[0]! * b[0]! + rel[1]! * b[1]! + rel[2]! * b[2]!);
      assert.ok(depth > 0);
      const nx = Math.abs(rel[0]! * right[0]! + rel[1]! * right[1]! + rel[2]! * right[2]!) / (depth * tanV * aspect);
      const ny = Math.abs(rel[0]! * up[0]! + rel[1]! * up[1]! + rel[2]! * up[2]!) / (depth * tanV);
      assert.ok(nx <= 1 / 1.06 + 1e-9 && ny <= 1 / 1.06 + 1e-9, `corner inside (${nx}, ${ny})`);
      tightest = Math.max(tightest, nx, ny);
    }
    assert.ok(Math.abs(tightest - 1 / 1.06) < 1e-9, 'tight');
  }
  assert.throws(() => waterHomeView(waterLayout(4, 4, 1), 0, 1), /field of view/);
});
