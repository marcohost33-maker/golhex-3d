// Renderer side of the L1 viewer data contract (ROADMAP-#4/#6): ONE fixed
// THREE.InstancedMesh of hexagonal prisms. A tick frame only overwrites the
// instance matrices and colours in place; geometry, material, buffers and the
// instance count are created once and never rebuilt.
//
// No DOM here (the WebGL renderer, canvas and controls live in viewer/app.ts),
// so every rule below is gated in Node against the real three@0.186.1.
//
// Two three.js facts the viewer must handle (verified in three/src):
// - Frustum culling computes InstancedMesh.boundingSphere only when it is null
//   (src/math/Frustum.js), i.e. ONCE. After instance matrices change, the
//   sphere is stale and growing instances can be culled. applyFrame therefore
//   recomputes it on every frame (gated in tests/viewer-frame.test.ts).
// - instanceColor holds linear working-space colours; the contract writes
//   linear sRGB, so the renderer keeps three's default sRGB output transform.
import * as THREE from 'three';
import { COLOR_STRIDE, MATRIX_STRIDE, prismTemplate, type InstanceLayout } from '../object/instances.js';

export interface InstanceFrame {
  readonly matrices: Float32Array;
  readonly colors: Float32Array;
}

/**
 * The shared prism as flat-shaded, non-indexed geometry: 20 triangles, 60
 * vertices, one face normal per triangle. Positions are exactly the template
 * corners (float32), triangle by triangle in template order.
 */
export function createPrismGeometry(): THREE.BufferGeometry {
  const t = prismTemplate();
  const positions = new Float32Array(t.triangles.length * 3);
  for (let k = 0; k < t.triangles.length; k += 1) {
    const v = t.triangles[k]!;
    positions[k * 3] = t.positions[v * 3]!;
    positions[k * 3 + 1] = t.positions[v * 3 + 1]!;
    positions[k * 3 + 2] = t.positions[v * 3 + 2]!;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.computeVertexNormals(); // non-indexed: per-face normals, i.e. flat shading
  geometry.computeBoundingSphere();
  return geometry;
}

/** One InstancedMesh with `count` instances, dynamic matrix and colour buffers, all instances collapsed until the first frame. */
export function createInstancedPrisms(count: number, material: THREE.Material = new THREE.MeshStandardMaterial({ roughness: 0.75, metalness: 0 })): THREE.InstancedMesh {
  if (!Number.isSafeInteger(count) || count < 1) throw new RangeError('instance count must be a positive integer');
  const mesh = new THREE.InstancedMesh(createPrismGeometry(), material, count);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.instanceMatrix.array.fill(0); // collapsed: nothing rasterised before the first frame
  mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * COLOR_STRIDE), COLOR_STRIDE);
  mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  return mesh;
}

/**
 * Copies one frame into the mesh's existing instance buffers (no reallocation,
 * so the GPU buffers keep their identity), flags them for upload and
 * recomputes the bounding sphere. Fails closed on any length or type mismatch
 * and on non-finite matrix entries, before touching the mesh.
 */
export function applyFrame(mesh: THREE.InstancedMesh, frame: InstanceFrame): void {
  const count = mesh.count;
  const matrices = mesh.instanceMatrix.array;
  const colors = mesh.instanceColor?.array;
  if (!(matrices instanceof Float32Array) || matrices.length !== count * MATRIX_STRIDE) {
    throw new RangeError('mesh instanceMatrix does not match its instance count');
  }
  if (!(colors instanceof Float32Array) || colors.length !== count * COLOR_STRIDE) {
    throw new RangeError('mesh instanceColor is missing or does not match its instance count');
  }
  if (!(frame.matrices instanceof Float32Array) || frame.matrices.length !== count * MATRIX_STRIDE) {
    throw new RangeError(`frame matrices must be a Float32Array of length ${count * MATRIX_STRIDE}`);
  }
  if (!(frame.colors instanceof Float32Array) || frame.colors.length !== count * COLOR_STRIDE) {
    throw new RangeError(`frame colors must be a Float32Array of length ${count * COLOR_STRIDE}`);
  }
  for (const value of frame.matrices) {
    if (!Number.isFinite(value)) throw new RangeError('frame matrices must be finite');
  }
  for (const value of frame.colors) {
    if (!Number.isFinite(value)) throw new RangeError('frame colors must be finite');
  }
  matrices.set(frame.matrices);
  colors.set(frame.colors);
  mesh.instanceMatrix.needsUpdate = true;
  mesh.instanceColor!.needsUpdate = true;
  mesh.computeBoundingSphere();
}

export interface HomeView {
  readonly position: readonly [number, number, number];
  readonly target: readonly [number, number, number];
}

/** Fixed viewing direction of the home view: azimuth 45 deg, elevation 35 deg (+Y up). */
const HOME_AZIMUTH = Math.PI / 4;
const HOME_ELEVATION = (35 * Math.PI) / 180;

/**
 * Points the home view must show for the WHOLE run: the six footprint corners
 * of every cell at height 0 and at `maxHeight`. For the FVM diffusion,
 * maxHeight = the initial maximum bounds every later tick (discrete maximum
 * principle, ENG06 R28-R36), so one view frames all ticks without empty
 * bounding-box corners (the axial grid is a parallelogram).
 */
export function framePoints(layout: InstanceLayout, maxHeight: number): THREE.Vector3[] {
  if (!(maxHeight >= 0) || !Number.isFinite(maxHeight)) throw new RangeError('maxHeight must be finite and >= 0');
  const t = prismTemplate();
  const a = layout.edgeLength;
  const points: THREE.Vector3[] = [];
  for (let i = 0; i < layout.centres.length / 2; i += 1) {
    const cx = layout.centres[i * 2]!;
    const cz = layout.centres[i * 2 + 1]!;
    for (let k = 0; k < 6; k += 1) {
      const x = cx + a * t.positions[k * 3]!;
      const z = cz + a * t.positions[k * 3 + 2]!;
      points.push(new THREE.Vector3(x, 0, z), new THREE.Vector3(x, maxHeight, z));
    }
  }
  return points;
}

/**
 * Tightest camera distance along the fixed home direction that keeps every
 * point inside the view (closed form, no search): with the camera basis
 * (right, up, back) and a point at (x, y, z) relative to the target (the
 * centre of the points' bounding box), the point stays inside iff
 * d >= z + |x| m / tan(hfov/2) and d >= z + |y| m / tan(vfov/2), m = margin.
 * The distance is the maximum over points, so at least one point touches the
 * (margin-shrunk) frame edge. View-only math: nothing here is hashed or replayed.
 */
export function homeView(points: readonly THREE.Vector3[], verticalFovDeg: number, aspect: number, margin = 1.06): HomeView {
  if (points.length === 0 || !points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z))) {
    throw new RangeError('points must be non-empty and finite');
  }
  if (!(verticalFovDeg > 0 && verticalFovDeg < 180) || !(aspect > 0) || !Number.isFinite(aspect) || !(margin >= 1)) {
    throw new RangeError('invalid field of view, aspect or margin');
  }
  const tanV = Math.tan((verticalFovDeg * Math.PI) / 360);
  const tanH = tanV * aspect;
  const back = new THREE.Vector3(
    Math.cos(HOME_ELEVATION) * Math.sin(HOME_AZIMUTH), Math.sin(HOME_ELEVATION), Math.cos(HOME_ELEVATION) * Math.cos(HOME_AZIMUTH),
  );
  const right = new THREE.Vector3(0, 1, 0).cross(back).normalize();
  const up = back.clone().cross(right);
  const centre = new THREE.Box3().setFromPoints([...points]).getCenter(new THREE.Vector3());
  const rel = new THREE.Vector3();
  let distance = 0;
  for (const p of points) {
    rel.copy(p).sub(centre);
    const z = rel.dot(back);
    distance = Math.max(distance, z + (Math.abs(rel.dot(right)) * margin) / tanH, z + (Math.abs(rel.dot(up)) * margin) / tanV);
  }
  if (!(distance > 0)) distance = 1; // degenerate (a single point): any positive distance frames it
  return {
    position: [centre.x + distance * back.x, centre.y + distance * back.y, centre.z + distance * back.z],
    target: [centre.x, centre.y, centre.z],
  };
}
