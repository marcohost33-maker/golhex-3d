/**
 * Minimal glTF 2.0 binary (GLB) export for ROADMAP-#13: one mesh, one triangle
 * primitive, POSITION + indices. glTF is +Y up, the simulation is +Z up, so
 * vertices are rotated by -90 deg about X: (x, y, z) -> (x, z, -y). That is a
 * proper rotation (det +1), so counter-clockwise winding and outward normals are
 * preserved. glTF requires FLOAT positions; values are rounded to float32 and the
 * accessor min/max are taken from the rounded values, as the validator demands.
 */
const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942; // "BIN\0"
const FLOAT = 5126;
const UNSIGNED_INT = 5125;
const ARRAY_BUFFER = 34962;
const ELEMENT_ARRAY_BUFFER = 34963;
const TRIANGLES = 4;

function pad4(length: number): number {
  return (length + 3) & ~3;
}

export function encodeGlb(
  mesh: { readonly positions: Float64Array; readonly triangles: Uint32Array },
  generator = 'golhex-3d surface-nets',
): Uint8Array {
  const vertexCount = mesh.positions.length / 3;
  const indexCount = mesh.triangles.length;
  if (!Number.isInteger(vertexCount) || vertexCount === 0 || indexCount === 0 || indexCount % 3 !== 0) {
    throw new RangeError('GLB export needs a non-empty triangle mesh');
  }
  for (const index of mesh.triangles) {
    if (index >= vertexCount) throw new RangeError('triangle index out of range');
  }

  const rotated = new Float32Array(vertexCount * 3);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    const x = mesh.positions[vertex * 3] ?? 0;
    const y = mesh.positions[vertex * 3 + 1] ?? 0;
    const z = mesh.positions[vertex * 3 + 2] ?? 0;
    const out = [Math.fround(x), Math.fround(z), Math.fround(-y)];
    for (let axis = 0; axis < 3; axis += 1) {
      const value = out[axis] ?? 0;
      if (!Number.isFinite(value)) throw new RangeError('position is not representable as float32');
      rotated[vertex * 3 + axis] = value;
      min[axis] = Math.min(min[axis] ?? value, value);
      max[axis] = Math.max(max[axis] ?? value, value);
    }
  }

  const positionBytes = vertexCount * 12;
  const indexBytes = indexCount * 4;
  const binLength = positionBytes + indexBytes;
  const json = {
    asset: { version: '2.0', generator },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, mode: TRIANGLES }] }],
    accessors: [
      { bufferView: 0, componentType: FLOAT, count: vertexCount, type: 'VEC3', min, max },
      { bufferView: 1, componentType: UNSIGNED_INT, count: indexCount, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: positionBytes, target: ARRAY_BUFFER },
      { buffer: 0, byteOffset: positionBytes, byteLength: indexBytes, target: ELEMENT_ARRAY_BUFFER },
    ],
    buffers: [{ byteLength: binLength }],
  };
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonLength = pad4(jsonBytes.length);
  const binChunkLength = pad4(binLength);
  const total = 12 + 8 + jsonLength + 8 + binChunkLength;

  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, GLB_MAGIC, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonLength, true);
  view.setUint32(16, CHUNK_JSON, true);
  out.set(jsonBytes, 20);
  out.fill(0x20, 20 + jsonBytes.length, 20 + jsonLength); // JSON chunk is space-padded
  const binStart = 20 + jsonLength;
  view.setUint32(binStart, binChunkLength, true);
  view.setUint32(binStart + 4, CHUNK_BIN, true);
  const data = binStart + 8;
  rotated.forEach((value, index) => view.setFloat32(data + index * 4, value, true));
  mesh.triangles.forEach((value, index) => view.setUint32(data + positionBytes + index * 4, value, true));
  return out;
}
