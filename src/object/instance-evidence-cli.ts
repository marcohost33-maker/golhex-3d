import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { evidenceDrift } from '../mesh/evidence.js';
import { buildInstanceEvidence, INSTANCE_EVIDENCE_PATH } from './instance-evidence.js';

// Usage: node dist/src/object/instance-evidence-cli.js [--write]
// Without --write the committed JSON is compared; the exit code reports drift.
const write = process.argv.slice(2).includes('--write');
const rendered = `${JSON.stringify(buildInstanceEvidence(), null, 2)}\n`;

if (write) {
  mkdirSync(dirname(INSTANCE_EVIDENCE_PATH), { recursive: true });
  writeFileSync(INSTANCE_EVIDENCE_PATH, rendered);
  console.log(`wrote ${INSTANCE_EVIDENCE_PATH}`);
} else {
  const drift = evidenceDrift(JSON.parse(readFileSync(INSTANCE_EVIDENCE_PATH, 'utf8')), JSON.parse(rendered));
  console.log(drift.length === 0 ? `${INSTANCE_EVIDENCE_PATH}: reproduced` : `instance evidence DRIFTED at ${drift.join(', ')}`);
  process.exitCode = drift.length === 0 ? 0 : 1;
}
