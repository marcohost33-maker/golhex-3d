export interface OracleMismatch<I, O> {
  readonly input: I;
  readonly actual: O;
  readonly expected: O;
}

export interface OracleReport<I, O> {
  readonly cases: number;
  readonly mismatches: readonly OracleMismatch<I, O>[];
}

export function enumerateBinaryTraces(maxTransitions: number): readonly (readonly boolean[])[] {
  if (!Number.isSafeInteger(maxTransitions) || maxTransitions < 0 || maxTransitions > 12) {
    throw new RangeError('maxTransitions must be an integer in [0, 12]');
  }

  const traces: boolean[][] = [];
  for (let length = 1; length <= maxTransitions + 1; length += 1) {
    const current = new Array<boolean>(length).fill(false);
    const visit = (index: number): void => {
      if (index === length) {
        traces.push([...current]);
        return;
      }
      current[index] = false;
      visit(index + 1);
      current[index] = true;
      visit(index + 1);
    };
    visit(0);
  }
  return traces;
}

export function compareExhaustively<I, O>(
  inputs: Iterable<I>,
  implementation: (input: I) => O,
  oracle: (input: I) => O,
  equals: (actual: O, expected: O) => boolean,
): OracleReport<I, O> {
  const mismatches: OracleMismatch<I, O>[] = [];
  let cases = 0;

  for (const input of inputs) {
    cases += 1;
    const actual = implementation(input);
    const expected = oracle(input);
    if (!equals(actual, expected)) mismatches.push(Object.freeze({ input, actual, expected }));
  }

  return Object.freeze({ cases, mismatches: Object.freeze(mismatches) });
}
