import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildReplayEvidence, REPLAY_EVIDENCE_DIR, REPLAY_EVIDENCE_PATH } from './evidence.js';

// Usage: node dist/src/replay/evidence-cli.js [--write]
// Without --write the committed logs and report are compared byte for byte;
// the exit code reports drift (R3 within this backend, no tolerance).
const write = process.argv.slice(2).includes('--write');
const { json, logs } = buildReplayEvidence();
const files: Record<string, string> = { ...Object.fromEntries(Object.entries(logs).map(([name, text]) => [join(REPLAY_EVIDENCE_DIR, name), text])) };
files[REPLAY_EVIDENCE_PATH] = `${JSON.stringify(json, null, 2)}\n`;

if (write) {
  mkdirSync(REPLAY_EVIDENCE_DIR, { recursive: true });
  for (const [path, text] of Object.entries(files)) writeFileSync(path, text);
  console.log(`wrote ${Object.keys(files).join(', ')}`);
} else {
  const drift = Object.entries(files).filter(([path, text]) => {
    try {
      return readFileSync(path, 'utf8') !== text;
    } catch {
      return true;
    }
  }).map(([path]) => path);
  console.log(drift.length === 0 ? `${REPLAY_EVIDENCE_PATH}: reproduced` : `replay evidence DRIFTED at ${drift.join(', ')}`);
  process.exitCode = drift.length === 0 ? 0 : 1;
}
