import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { evidenceDrift } from '../mesh/evidence.js';
import { buildWaterEvidence, WATER_EVIDENCE_PATH } from './water-evidence.js';

// Usage: node dist/src/engines/water-evidence-cli.js [--write]
// Without --write the committed JSON is compared; the exit code reports drift.
const write = process.argv.slice(2).includes('--write');
const rendered = `${JSON.stringify(buildWaterEvidence(), null, 2)}\n`;

if (write) {
  mkdirSync(dirname(WATER_EVIDENCE_PATH), { recursive: true });
  writeFileSync(WATER_EVIDENCE_PATH, rendered);
  console.log(`wrote ${WATER_EVIDENCE_PATH}`);
} else {
  const drift = evidenceDrift(JSON.parse(readFileSync(WATER_EVIDENCE_PATH, 'utf8')), JSON.parse(rendered), 0);
  console.log(drift.length === 0 ? `${WATER_EVIDENCE_PATH}: reproduced` : `water evidence DRIFTED at ${drift.join(', ')}`);
  process.exitCode = drift.length === 0 ? 0 : 1;
}
