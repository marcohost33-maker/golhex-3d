// Falsification of the viewer data contract against the REAL consumer API
// (three@0.186.1, pinned devDependency), not against our own reading of the
// docs: column-major layout = Matrix4.compose/elements, setMatrixAt/getMatrixAt
// round trip, instance placement = the column mesh, bounding sphere covers
// every visible instance, zero-height instances collapse to a point.
// Runs headless in Node: only math/core classes, no renderer, no DOM.
import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { COLOR_STRIDE, MATRIX_STRIDE, prismTemplate } from '../src/object/instances.js';
import { TickEngine } from '../src/worker/tick-engine.js';
import { referenceTickInit } from '../src/object/instance-evidence.js';

function templateGeometry(): THREE.BufferGeometry {
  const t = prismTemplate();
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(t.positions), 3));
  geometry.setIndex(new THREE.BufferAttribute(Uint32Array.from(t.triangles), 1));
  return geometry;
}

function instancedFromFrame(frame: { matrices: Float32Array; colors: Float32Array }, count: number): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(templateGeometry(), new THREE.MeshBasicMaterial(), count);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.instanceMatrix.array.set(frame.matrices);
  mesh.instanceMatrix.needsUpdate = true;
  mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(frame.colors), COLOR_STRIDE);
  return mesh;
}

test('three.js accepts the instance buffers with the documented item sizes', () => {
  const frame = new TickEngine(referenceTickInit()).frame();
  const mesh = instancedFromFrame(frame, 144);
  assert.equal(mesh.instanceMatrix.itemSize, MATRIX_STRIDE);
  assert.equal(mesh.instanceMatrix.count, 144);
  assert.equal(mesh.instanceColor!.itemSize, COLOR_STRIDE);
  assert.equal(mesh.instanceColor!.count, 144);
  assert.equal(mesh.instanceMatrix.usage, THREE.DynamicDrawUsage);
});

test('every matrix equals Matrix4.compose(centre, identity, (a, h, a)) element for element', () => {
  const engine = new TickEngine(referenceTickInit());
  const frame = engine.advance(7);
  const mesh = instancedFromFrame(frame, 144);
  const read = new THREE.Matrix4();
  for (let i = 0; i < 144; i += 1) {
    mesh.getMatrixAt(i, read);
    const o = i * MATRIX_STRIDE;
    const position = new THREE.Vector3(frame.matrices[o + 12]!, 0, frame.matrices[o + 14]!);
    const h = frame.field[i]!;
    const expected = new THREE.Matrix4().compose(position, new THREE.Quaternion(), new THREE.Vector3(1, h, 1));
    const expected32 = Float32Array.from(expected.elements);
    assert.deepEqual(Float32Array.from(read.elements), expected32, `instance ${i}`);
    assert.deepEqual(Float32Array.from(read.elements), frame.matrices.subarray(o, o + MATRIX_STRIDE), `round trip ${i}`);
  }
});

test('instance corners placed by three.js coincide with the template transformed by our convention', () => {
  const frame = new TickEngine(referenceTickInit()).frame();
  const mesh = instancedFromFrame(frame, 144);
  const t = prismTemplate();
  const m = new THREE.Matrix4();
  const v = new THREE.Vector3();
  for (let i = 0; i < 144; i += 1) {
    mesh.getMatrixAt(i, m);
    const o = i * MATRIX_STRIDE;
    for (let c = 0; c < 12; c += 1) {
      v.set(t.positions[c * 3]!, t.positions[c * 3 + 1]!, t.positions[c * 3 + 2]!).applyMatrix4(m);
      const expectedY = t.positions[c * 3 + 1]! * frame.matrices[o + 5]!;
      assert.ok(Math.abs(v.y - expectedY) <= 1e-6 * Math.max(1, expectedY), `instance ${i} corner ${c} height`);
      // +Y up: the corner stays at one circumradius from the cell centre in x-z.
      const r = Math.hypot(v.x - frame.matrices[o + 12]!, v.z - frame.matrices[o + 14]!);
      assert.ok(Math.abs(r - 1) < 1e-5, `instance ${i} corner ${c} radius ${r}`);
    }
  }
});

test('computeBoundingSphere encloses every visible instance corner; collapsed instances stay inside', () => {
  const init = referenceTickInit();
  const heights = init.heights.slice();
  for (let i = 0; i < heights.length; i += 5) heights[i] = 0; // some collapsed instances
  const frame = new TickEngine({ ...init, heights }).frame();
  const mesh = instancedFromFrame(frame, 144);
  mesh.computeBoundingSphere();
  const sphere = mesh.boundingSphere!;
  const t = prismTemplate();
  const m = new THREE.Matrix4();
  const v = new THREE.Vector3();
  let collapsed = 0;
  for (let i = 0; i < 144; i += 1) {
    mesh.getMatrixAt(i, m);
    if (heights[i] === 0) {
      collapsed += 1;
      assert.equal(m.determinant(), 0, `instance ${i} must be collapsed`);
      v.set(1, 1, 1).applyMatrix4(m);
      assert.deepEqual([v.x, v.y, v.z], [m.elements[12], 0, m.elements[14]], 'collapsed to its centre');
      continue;
    }
    for (let c = 0; c < 12; c += 1) {
      v.set(t.positions[c * 3]!, t.positions[c * 3 + 1]!, t.positions[c * 3 + 2]!).applyMatrix4(m);
      assert.ok(sphere.distanceToPoint(v) <= 1e-4, `instance ${i} corner ${c} outside the bounding sphere`);
    }
  }
  assert.equal(collapsed, 29);
});
