// Gates for the renderer side of the viewer contract (src/view/instanced-frame.ts)
// against the REAL three@0.186.1 (math/core only, no WebGL): flat prism geometry
// = template, frames never rebuild anything, the bounding sphere follows the
// frame (with a negative control showing three's own cached sphere goes stale),
// fail-closed input checks, and a tight home view that frames every tick.
import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { COLOR_STRIDE, MATRIX_STRIDE, createInstanceLayout, prismTemplate, writeInstanceMatrices } from '../src/object/instances.js';
import { referenceTickInit } from '../src/object/reference-scene.js';
import { TickEngine } from '../src/worker/tick-engine.js';
import { applyFrame, createInstancedPrisms, createPrismGeometry, framePoints, homeView } from '../src/view/instanced-frame.js';

function visibleCornersInside(mesh: THREE.InstancedMesh, sphere: THREE.Sphere): boolean {
  const t = prismTemplate();
  const m = new THREE.Matrix4();
  const v = new THREE.Vector3();
  for (let i = 0; i < mesh.count; i += 1) {
    mesh.getMatrixAt(i, m);
    if (m.determinant() === 0) continue;
    for (let c = 0; c < 12; c += 1) {
      v.set(t.positions[c * 3]!, t.positions[c * 3 + 1]!, t.positions[c * 3 + 2]!).applyMatrix4(m);
      if (sphere.distanceToPoint(v) > 1e-4) return false;
    }
  }
  return true;
}

test('prism geometry: 20 flat triangles whose corners are exactly the template corners, outward normals', () => {
  const geometry = createPrismGeometry();
  const t = prismTemplate();
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  assert.equal(geometry.index, null, 'non-indexed for flat shading');
  assert.equal(position.count, 60);
  for (let k = 0; k < 60; k += 1) {
    const v = t.triangles[k]!;
    assert.deepEqual(
      [position.getX(k), position.getY(k), position.getZ(k)],
      [Math.fround(t.positions[v * 3]!), Math.fround(t.positions[v * 3 + 1]!), Math.fround(t.positions[v * 3 + 2]!)],
      `vertex ${k}`,
    );
  }
  // Outward: each face normal points away from the prism axis centre (0, 0.5, 0).
  const a = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let f = 0; f < 20; f += 1) {
    a.set(0, 0, 0);
    for (let j = 0; j < 3; j += 1) a.add(new THREE.Vector3(position.getX(f * 3 + j), position.getY(f * 3 + j), position.getZ(f * 3 + j)));
    a.divideScalar(3).sub(new THREE.Vector3(0, 0.5, 0));
    n.set(normal.getX(f * 3), normal.getY(f * 3), normal.getZ(f * 3));
    assert.ok(n.dot(a) > 0, `face ${f} normal points inward`);
    assert.ok(Math.abs(n.length() - 1) < 1e-6, `face ${f} normal is unit`);
  }
});

test('frames are copied in place: mesh, geometry, material and buffers keep their identity for 200 ticks', () => {
  const engine = new TickEngine(referenceTickInit());
  const mesh = createInstancedPrisms(144);
  const ids = { mesh: mesh.uuid, geometry: mesh.geometry.uuid, material: (mesh.material as THREE.Material).uuid };
  const matrixArray = mesh.instanceMatrix.array;
  const colorArray = mesh.instanceColor!.array;
  const versionBefore = mesh.instanceMatrix.version;
  applyFrame(mesh, engine.frame());
  for (let tick = 1; tick <= 200; tick += 1) {
    const frame = engine.advance(1);
    applyFrame(mesh, frame);
    if (tick % 50 === 0) {
      assert.deepEqual(mesh.instanceMatrix.array, frame.matrices, `matrices bit-identical at tick ${tick}`);
      assert.deepEqual(mesh.instanceColor!.array, frame.colors, `colours bit-identical at tick ${tick}`);
    }
  }
  assert.equal(mesh.uuid, ids.mesh);
  assert.equal(mesh.geometry.uuid, ids.geometry);
  assert.equal((mesh.material as THREE.Material).uuid, ids.material);
  assert.equal(mesh.instanceMatrix.array, matrixArray, 'same matrix array object');
  assert.equal(mesh.instanceColor!.array, colorArray, 'same colour array object');
  assert.equal(mesh.count, 144);
  assert.equal(mesh.instanceMatrix.version, versionBefore + 201, 'one upload flag per applied frame');
});

test('bounding sphere follows each frame; three\'s cached sphere alone goes stale (negative control)', () => {
  const layout = createInstanceLayout({ width: 4, height: 4, depth: 1 }, 1);
  const low = new Float32Array(16 * MATRIX_STRIDE);
  const high = new Float32Array(16 * MATRIX_STRIDE);
  writeInstanceMatrices(new Float64Array(16).fill(0.1), layout, low);
  const tall = new Float64Array(16).fill(0.1);
  tall[15] = 50; // one instance grows far above the old sphere
  writeInstanceMatrices(tall, layout, high);
  const colors = new Float32Array(16 * COLOR_STRIDE);

  const gated = createInstancedPrisms(16);
  applyFrame(gated, { matrices: low, colors });
  applyFrame(gated, { matrices: high, colors });
  assert.ok(visibleCornersInside(gated, gated.boundingSphere!), 'applyFrame keeps the sphere current');

  // What three does on its own: the sphere is computed once (Frustum.js), then never again.
  const naive = createInstancedPrisms(16);
  naive.instanceMatrix.array.set(low);
  naive.computeBoundingSphere(); // = the first frustum test
  naive.instanceMatrix.array.set(high);
  naive.instanceMatrix.needsUpdate = true;
  assert.equal(visibleCornersInside(naive, naive.boundingSphere!), false, 'stale sphere misses the tall instance');
});

test('applyFrame fails closed before touching the mesh', () => {
  const engine = new TickEngine(referenceTickInit());
  const mesh = createInstancedPrisms(144);
  const good = engine.frame();
  applyFrame(mesh, good);
  const before = Float32Array.from(mesh.instanceMatrix.array);
  const version = mesh.instanceMatrix.version;
  const nan = Float32Array.from(good.matrices);
  nan[17] = Number.NaN;
  const inf = Float32Array.from(good.colors);
  inf[2] = Number.POSITIVE_INFINITY;
  const bad: [unknown, RegExp][] = [
    [{ matrices: good.matrices.subarray(16), colors: good.colors }, /matrices/],
    [{ matrices: good.matrices, colors: new Float32Array(3) }, /colors/],
    [{ matrices: Float64Array.from(good.matrices), colors: good.colors }, /matrices/],
    [{ matrices: nan, colors: good.colors }, /finite/],
    [{ matrices: good.matrices, colors: inf }, /finite/],
  ];
  for (const [frame, pattern] of bad) {
    assert.throws(() => applyFrame(mesh, frame as never), pattern);
  }
  assert.deepEqual(mesh.instanceMatrix.array, before, 'mesh untouched');
  assert.equal(mesh.instanceMatrix.version, version, 'no upload flagged');
  const wrong = createInstancedPrisms(6);
  assert.throws(() => applyFrame(wrong, good), /matrices/);
});

function project(view: ReturnType<typeof homeView>, aspect: number): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(45, aspect, 0.1, 1000);
  camera.position.set(...view.position);
  camera.lookAt(new THREE.Vector3(...view.target));
  camera.updateMatrixWorld();
  return camera;
}

test('home view: every frame point is inside the view and the fit is tight, for wide, square and tall canvases', () => {
  const init = referenceTickInit();
  const layout = createInstanceLayout({ width: 12, height: 12, depth: 1 }, init.edgeLength);
  const points = framePoints(layout, Math.max(...init.heights));
  assert.equal(points.length, 144 * 12);
  const margin = 1.06;
  for (const aspect of [16 / 9, 1, 9 / 16, 0.4]) {
    const view = homeView(points, 45, aspect, margin);
    const camera = project(view, aspect);
    let extreme = 0;
    for (const p of points) {
      const q = p.clone().project(camera);
      assert.ok(Math.abs(q.x) <= 1 / margin + 1e-9 && Math.abs(q.y) <= 1 / margin + 1e-9 && q.z < 1, `aspect ${aspect}: point outside`);
      extreme = Math.max(extreme, Math.abs(q.x), Math.abs(q.y));
    }
    assert.ok(extreme >= 1 / margin - 1e-9, `aspect ${aspect}: fit not tight (${extreme})`);
    assert.ok(view.position[1] > view.target[1], 'camera looks down onto the field');
  }
  assert.throws(() => homeView([], 45, 1), /points/);
  assert.throws(() => homeView(points, 180, 1), /field of view/);
  assert.throws(() => framePoints(layout, Number.NaN), /maxHeight/);
});

test('one home view frames every visible instance corner of the first 300 ticks (maximum principle)', () => {
  const init = referenceTickInit();
  const layout = createInstanceLayout({ width: 12, height: 12, depth: 1 }, init.edgeLength);
  const aspect = 16 / 9;
  const margin = 1.06;
  const camera = project(homeView(framePoints(layout, Math.max(...init.heights)), 45, aspect, margin), aspect);
  const engine = new TickEngine(init);
  const mesh = createInstancedPrisms(144);
  const t = prismTemplate();
  const m = new THREE.Matrix4();
  const v = new THREE.Vector3();
  for (let tick = 0; tick <= 300; tick += 1) {
    const frame = tick === 0 ? engine.frame() : engine.advance(1);
    if (tick % 20 !== 0) continue;
    applyFrame(mesh, frame);
    for (let i = 0; i < 144; i += 1) {
      mesh.getMatrixAt(i, m);
      if (m.determinant() === 0) continue;
      for (let c = 0; c < 12; c += 1) {
        v.set(t.positions[c * 3]!, t.positions[c * 3 + 1]!, t.positions[c * 3 + 2]!).applyMatrix4(m).project(camera);
        assert.ok(Math.abs(v.x) <= 1 / margin + 1e-6 && Math.abs(v.y) <= 1 / margin + 1e-6, `tick ${tick} instance ${i} corner ${c} outside the home view`);
      }
    }
  }
});
