import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { buildSurfaceNetsEvidence, evidenceDrift } from './evidence.js';

// Usage: node dist/src/mesh/evidence-cli.js [--write] [path]
// Without --write the committed file is compared and the exit code reports drift.
export const EVIDENCE_PATH = 'evidence/mesh/surface-nets-v1.json';

const args = process.argv.slice(2);
const write = args.includes('--write');
const path = args.find((arg) => !arg.startsWith('--')) ?? EVIDENCE_PATH;
const evidence = {
  ...buildSurfaceNetsEvidence(),
  runtime: { backend: 'node-ts', node: process.version, platform: process.platform, arch: process.arch, precision: 'f64' },
};
const rendered = `${JSON.stringify(evidence, null, 2)}\n`;

if (write) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, rendered);
  console.log(`wrote ${path}`);
} else {
  const committed = JSON.parse(readFileSync(path, 'utf8')) as { results?: unknown };
  const drift = evidenceDrift(committed.results, JSON.parse(JSON.stringify(evidence.results)));
  console.log(drift.length === 0 ? `${path}: results reproduced` : `${path}: results DRIFTED at ${drift.join(', ')}`);
  process.exitCode = drift.length === 0 ? 0 : 1;
}
