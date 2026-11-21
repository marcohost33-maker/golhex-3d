// Writes the GLBs that the Tool3D-Print score (research/tool3d_print_score.py,
// ROADMAP-#13 DoD) evaluates, deterministically, into build/print/:
//   l1-number-field.glb      the committed L1 column object (evidence/object/)
//   sn-golden-quadric.glb    Surface Nets, golden quadric sphere (evidence/mesh/)
//   sn-torus.glb             Surface Nets, torus (genus 1), as in tests/glb-khronos.test.ts
// All three pass the Khronos glTF-Validator in CI. Usage: npm run build && node tools/export-print-glbs.mjs
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const load = (path) => import(pathToFileURL(join(root, path)).href);
const { checkedBake } = await load('dist/src/mesh/checked-bake.js');
const { domainCentre, goldenQuadricCase, sampleField } = await load('dist/src/mesh/evidence.js');
const { extractSurfaceNets } = await load('dist/src/mesh/surface-nets.js');
const { OBJECT_GLB_PATH } = await load('dist/src/object/evidence.js');

function bake(mesh, label) {
  const baked = checkedBake(mesh);
  if (!baked.ok) throw new Error(`${label}: ${baked.reason} ${baked.detail}`);
  return baked.glb;
}

const golden = goldenQuadricCase();
const unit = { edgeLength: 1, height: 1 };
const torusShape = { width: 20, height: 20, depth: 10 };
const [tx, ty, tz] = domainCentre(torusShape, unit);
const outputs = {
  'l1-number-field.glb': new Uint8Array(readFileSync(join(root, OBJECT_GLB_PATH))),
  'sn-golden-quadric.glb': bake(extractSurfaceNets(golden.field, golden.shape, golden.geometry), 'golden quadric'),
  'sn-torus.glb': bake(extractSurfaceNets(sampleField(torusShape, unit,
    (x, y, z) => Math.hypot(Math.hypot(x - tx, y - ty) - 6, z - tz) - 2.2), torusShape, unit), 'torus'),
};
const dir = join(root, 'build/print');
mkdirSync(dir, { recursive: true });
for (const [name, bytes] of Object.entries(outputs)) {
  writeFileSync(join(dir, name), bytes);
  console.log(`${name} ${bytes.length} bytes sha256 ${createHash('sha256').update(bytes).digest('hex')}`);
}
