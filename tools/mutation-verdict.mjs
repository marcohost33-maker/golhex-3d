// Verdict of one browser-gate run in tools/game-app-mutation-probe.mjs.
// Three outcomes, because a gate that breaks off says nothing about the mutant:
//   caught    the gate finished and a gate NAMED for the mutant failed
//   survived  the gate finished and none of the named gates failed (a blind spot)
//   not-run   the gate did not finish (build error, browser crash, timeout): no verdict

/** Judges the output of tools/game-check.mjs; its last block always contains "game gate". */
export function judgeGateOutput(out, expected) {
  const failed = [...out.matchAll(/^\s*"(\w+)": "FAIL/gm)].map((m) => m[1]);
  if (!out.includes('game gate')) return { verdict: 'not-run', failed, tail: out.slice(-600) };
  return { verdict: expected.some((g) => failed.includes(g)) ? 'caught' : 'survived', failed };
}

/** Runs once more after a run without a verdict. Every broken-off run goes to `report`; a verdict is never repeated. */
export async function runUntilVerdict(run, report, attempts = 2) {
  let result;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    result = await run();
    if (result.verdict !== 'not-run') return result;
    report(attempt, result);
  }
  return result;
}
