import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

/**
 * GitHub Actions runs a `run:` step without `shell:` as `bash -e {0}`, i.e. WITHOUT pipefail
 * (actions/runner ADR 0277; github/docs#23853). A step `node gate.mjs | tee log` then exits with
 * tee's status and a failing gate passes. The drift water step did exactly that: the differential
 * prints its summary (provenance included) before setting exit code 1, so `grep provenance` held.
 * NR "Erfolgreicher Gesamtlauf kann Pflichtjobs ueberspringen" (007acc2 R7-15) in another form.
 *
 * Rule kept here: every workflow sets `defaults.run.shell: bash` (=> `-eo pipefail`), and no step
 * overrides the shell with one that drops pipefail unless that step sets it itself.
 */
const root = fileURLToPath(new URL('../../', import.meta.url));
const workflowDir = join(root, '.github', 'workflows');

/** Lines of `run:` scripts that contain a pipe and would not fail when the left side fails. */
export function unguardedPipes(workflow: string): string[] {
  const defaultsBash = /^defaults:\n {2}run:\n {4}shell: bash\s*$/m.test(workflow);
  const findings: string[] = [];
  const lines = workflow.split('\n');
  let stepShell: string | null = null;
  let stepPipefail = false;
  let inRun = false;
  let runIndent = 0;
  for (const line of lines) {
    const step = /^(\s*)- (name|uses|run):/.exec(line);
    if (step) { stepShell = null; stepPipefail = false; inRun = false; }
    const shell = /^\s*shell:\s*(\S+)/.exec(line);
    if (shell) stepShell = shell[1] ?? null;
    const run = /^(\s*)(?:- )?run:\s*(.*)$/.exec(line);
    if (run) {
      inRun = true;
      runIndent = (run[1] ?? '').length;
      const inline = run[2] ?? '';
      if (inline && inline !== '|' && inline !== '>') checkLine(inline);
      continue;
    }
    if (inRun) {
      const indent = /^(\s*)/.exec(line)?.[1]?.length ?? 0;
      if (line.trim() !== '' && indent <= runIndent) inRun = false;
      else checkLine(line.trim());
    }
  }
  return findings;

  function checkLine(command: string): void {
    if (/\bset -(e?o|euo) pipefail\b|set -o pipefail/.test(command)) stepPipefail = true;
    if (command.startsWith('#') || !/[^|]\|[^|]/.test(` ${command} `)) return;
    const effectiveBash = stepShell === null ? defaultsBash : stepShell === 'bash';
    if (!effectiveBash && !stepPipefail) findings.push(command);
  }
}

test('every workflow runs bash with pipefail by default', () => {
  const files = readdirSync(workflowDir).filter((f) => /\.ya?ml$/.test(f));
  assert.ok(files.length > 0, 'no workflows found');
  for (const file of files) {
    const text = readFileSync(join(workflowDir, file), 'utf8');
    assert.match(text, /^defaults:\n {2}run:\n {4}shell: bash\s*$/m, `${file}: missing defaults.run.shell: bash`);
    assert.deepEqual(unguardedPipes(text), [], `${file}: pipe without pipefail`);
  }
});

test('the pipe check bites: the pre-fix drift step is reported, pipefail or bash clears it', () => {
  const step = [
    'jobs:',
    '  drift:',
    '    steps:',
    '      - name: Water differential consumer vs drift producer',
    '        run: |',
    '          node tools/hexgol-water-differential.mjs --hexgol hexgol | tee "$RUNNER_TEMP/water.json"',
    '          grep -q provenance "$RUNNER_TEMP/water.json"',
    '',
  ].join('\n');
  assert.equal(unguardedPipes(step).length, 1);
  assert.deepEqual(unguardedPipes(`defaults:\n  run:\n    shell: bash\n${step}`), []);
  assert.deepEqual(unguardedPipes(step.replace('run: |\n', 'run: |\n          set -o pipefail\n')), []);
  assert.equal(unguardedPipes(step.replace('        run: |', '        shell: sh\n        run: |')).length, 1);
  // `||` is not a pipe.
  assert.deepEqual(unguardedPipes('      - run: test -f a || exit 1\n'), []);
});
