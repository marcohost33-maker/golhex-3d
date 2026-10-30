// The GLB exports are checked by the official Khronos glTF-Validator (exact
// devDependency pin). This turns the formerly local, manual "0/0/0/0" score
// (docs/SURFACE_NETS.md, docs/L1_FIELD_OBJECT.md) into a CI gate.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import test from 'node:test';
import { checkedBake } from '../src/mesh/checked-bake.js';
import { domainCentre, goldenQuadricCase, sampleField } from '../src/mesh/evidence.js';
import { extractSurfaceNets } from '../src/mesh/surface-nets.js';
import { OBJECT_GLB_PATH } from '../src/object/evidence.js';

interface ValidationReport {
  readonly validatorVersion: string;
  readonly issues: { readonly numErrors: number; readonly numWarnings: number; readonly numInfos: number; readonly numHints: number;
    readonly messages: readonly unknown[] };
}
const validator = createRequire(import.meta.url)('gltf-validator') as {
  validateBytes(data: Uint8Array, options?: Record<string, unknown>): Promise<ValidationReport>;
};

async function assertClean(glb: Uint8Array, label: string): Promise<void> {
  const report = await validator.validateBytes(glb, { maxIssues: 20 });
  assert.equal(report.validatorVersion, '2.0.0-dev.3.10', label);
  const { numErrors, numWarnings, numInfos, numHints, messages } = report.issues;
  assert.deepEqual({ numErrors, numWarnings, numInfos, numHints }, { numErrors: 0, numWarnings: 0, numInfos: 0, numHints: 0 },
    `${label}: ${JSON.stringify(messages)}`);
}

function bake(mesh: Parameters<typeof checkedBake>[0], label: string): Uint8Array {
  const baked = checkedBake(mesh);
  assert.ok(baked.ok, `${label}: ${baked.ok ? '' : `${baked.reason} ${baked.detail}`}`);
  return baked.glb;
}

test('Khronos glTF-Validator: committed L1 object GLB is clean', async () => {
  await assertClean(new Uint8Array(readFileSync(resolve(process.cwd(), OBJECT_GLB_PATH))), 'L1 number field');
});

test('Khronos glTF-Validator: surface-nets exports (golden quadric, sphere with iso ties, torus) are clean', async () => {
  const golden = goldenQuadricCase();
  await assertClean(bake(extractSurfaceNets(golden.field, golden.shape, golden.geometry), 'golden'), 'golden quadric');
  const unit = { edgeLength: 1, height: 1 };
  const shape = { width: 12, height: 12, depth: 8 };
  const [cx, cy, cz] = domainCentre(shape, unit);
  // r = 3 places samples exactly on the iso level (refused before CROSSING_INSET).
  const ball = extractSurfaceNets(sampleField(shape, unit, (x, y, z) => Math.hypot(x - cx, y - cy, z - cz) - 3), shape, unit);
  await assertClean(bake(ball, 'iso-tie sphere'), 'iso-tie sphere');
  const torusShape = { width: 20, height: 20, depth: 10 };
  const [tx, ty, tz] = domainCentre(torusShape, unit);
  const torus = extractSurfaceNets(sampleField(torusShape, unit,
    (x, y, z) => Math.hypot(Math.hypot(x - tx, y - ty) - 6, z - tz) - 2.2), torusShape, unit);
  await assertClean(bake(torus, 'torus'), 'torus');
});

test('negative control: the validator rejects a corrupted GLB', async () => {
  const glb = new Uint8Array(readFileSync(resolve(process.cwd(), OBJECT_GLB_PATH)));
  const broken = glb.slice();
  broken[8] = (broken[8]! + 1) & 0xff; // declared total length no longer matches
  const report = await validator.validateBytes(broken, { maxIssues: 5 });
  assert.ok(report.issues.numErrors > 0);
});
