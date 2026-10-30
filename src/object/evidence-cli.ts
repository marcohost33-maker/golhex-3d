import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { evidenceDrift } from '../mesh/evidence.js';
import { buildNumberFieldObjectEvidence, OBJECT_EVIDENCE_PATH, OBJECT_GLB_PATH } from './evidence.js';

// Usage: node dist/src/object/evidence-cli.js [--write]
// Without --write the committed JSON and GLB are compared; the exit code reports drift.
const write = process.argv.slice(2).includes('--write');
const { json, glb } = buildNumberFieldObjectEvidence();
const rendered = `${JSON.stringify(json, null, 2)}\n`;

if (write) {
  mkdirSync(dirname(OBJECT_EVIDENCE_PATH), { recursive: true });
  writeFileSync(OBJECT_EVIDENCE_PATH, rendered);
  writeFileSync(OBJECT_GLB_PATH, glb);
  console.log(`wrote ${OBJECT_EVIDENCE_PATH} and ${OBJECT_GLB_PATH}`);
} else {
  const drift = evidenceDrift(JSON.parse(readFileSync(OBJECT_EVIDENCE_PATH, 'utf8')), JSON.parse(rendered));
  const glbSame = Buffer.compare(readFileSync(OBJECT_GLB_PATH), Buffer.from(glb)) === 0;
  if (!glbSame) drift.push(OBJECT_GLB_PATH);
  console.log(drift.length === 0 ? `${OBJECT_EVIDENCE_PATH}: reproduced` : `object evidence DRIFTED at ${drift.join(', ')}`);
  process.exitCode = drift.length === 0 ? 0 : 1;
}
