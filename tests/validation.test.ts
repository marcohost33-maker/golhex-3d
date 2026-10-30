import assert from 'node:assert/strict';
import test from 'node:test';
import { indexOf, neighbors, type GridShape, type HexCoord3 } from '../src/hex/grid.js';
import { step, type SimulationState } from '../src/core/simulation.js';
import { compareExhaustively, enumerateBinaryTraces } from '../src/validation/bounded-oracle.js';
import {
  applicable,
  computeLifeModelDigest,
  evaluateNext,
  notApplicable,
  validateClaimAssessment,
  validateLifeModel,
  type EvidenceClaimKind,
  type EvidenceStatus,
  type LifeClaimType,
  type LifeModelDefinition,
  type NextSemantics,
  type RuleResult,
  type Verdict,
  type VersionedLifeModel,
} from '../src/validation/rules.js';

const NEXT_SEMANTICS: readonly NextSemantics[] = ['STRONG', 'WEAK', 'NOT_APPLICABLE_AT_END'];

test('applicability is separated from verdict', () => {
  assert.deepEqual(notApplicable('no successor'), {
    applicability: 'NOT_APPLICABLE',
    verdict: null,
    reason: 'no successor',
  });
  assert.deepEqual(applicable('INCONCLUSIVE'), {
    applicability: 'APPLICABLE',
    verdict: 'INCONCLUSIVE',
  });
});

test('terminal next semantics are explicit and non-interchangeable', () => {
  const trace = [false] as const;
  assert.equal(evaluateNext(trace, 0, Boolean, 'STRONG').verdict, 'FALSE');
  assert.equal(evaluateNext(trace, 0, Boolean, 'WEAK').verdict, 'TRUE');
  assert.deepEqual(evaluateNext(trace, 0, Boolean, 'NOT_APPLICABLE_AT_END'), {
    applicability: 'NOT_APPLICABLE',
    verdict: null,
    reason: 'transition claim has no observed successor',
  });
});

test('unknown terminal semantics fail closed instead of returning undefined', () => {
  const trace = [false] as const;
  const invented = 'EVENTUALLY' as NextSemantics;

  assert.throws(
    () => evaluateNext(trace, 0, Boolean, invented),
    (error: unknown) => error instanceof RangeError
      && /unknown terminal semantics: EVENTUALLY/.test((error as RangeError).message),
  );

  // The declaration is invalid at every position, not only at the end of the
  // trace: with a successor present it used to yield TRUE and hide the defect.
  assert.throws(() => evaluateNext([false, true], 0, Boolean, invented), /unknown terminal semantics: EVENTUALLY/);
});

interface NextCase {
  readonly trace: readonly boolean[];
  readonly index: number;
  readonly semantics: NextSemantics;
}

function oracleNext(input: NextCase): Pick<RuleResult, 'applicability' | 'verdict'> {
  if (input.index + 1 < input.trace.length) {
    return {
      applicability: 'APPLICABLE',
      verdict: input.trace[input.index + 1] === true ? 'TRUE' : 'FALSE',
    };
  }
  if (input.semantics === 'STRONG') return { applicability: 'APPLICABLE', verdict: 'FALSE' };
  if (input.semantics === 'WEAK') return { applicability: 'APPLICABLE', verdict: 'TRUE' };
  return { applicability: 'NOT_APPLICABLE', verdict: null };
}

test('bounded exhaustive oracle covers every binary trace through k=4', () => {
  const traces = enumerateBinaryTraces(4);
  assert.equal(traces.length, 62);

  const cases: NextCase[] = [];
  for (const trace of traces) {
    for (let index = 0; index < trace.length; index += 1) {
      for (const semantics of NEXT_SEMANTICS) cases.push({ trace, index, semantics });
    }
  }

  const report = compareExhaustively(
    cases,
    (input) => {
      const result = evaluateNext(input.trace, input.index, Boolean, input.semantics);
      return { applicability: result.applicability, verdict: result.verdict };
    },
    oracleNext,
    (actual, expected) => actual.applicability === expected.applicability && actual.verdict === expected.verdict,
  );

  assert.equal(report.cases, 774);
  assert.deepEqual(report.mismatches, []);
});

test('metamorphic: extending a trace cannot change an already-observed next verdict', () => {
  for (const trace of enumerateBinaryTraces(4)) {
    if (trace.length < 2) continue;
    for (let index = 0; index < trace.length - 1; index += 1) {
      for (const extension of [false, true] as const) {
        const extended = [...trace, extension];
        for (const semantics of NEXT_SEMANTICS) {
          const before = evaluateNext(trace, index, Boolean, semantics);
          const after = evaluateNext(extended, index, Boolean, semantics);
          assert.equal(after.applicability, before.applicability);
          assert.equal(after.verdict, before.verdict);
        }
      }
    }
  }
});

const LIFE_MODEL: LifeModelDefinition = {
  id: 'golhex.life.example',
  version: '1.0.0',
  observables: ['state_change', 'self_maintenance_proxy'],
  operationalization: 'A configured proxy model evaluated only over declared observables.',
  identifiabilityCriteria: ['Each observable is measurable from the selected trace.'],
  falsificationCriteria: ['A required observable violates its declared threshold.'],
  scope: 'bounded simulation trace',
  population: 'selected simulated cells',
  confounders: ['boundary effects', 'placeholder dynamics'],
  claimType: 'PROXY',
};

test('life-model digest binds operationalization and falsification metadata', () => {
  const model: VersionedLifeModel = { ...LIFE_MODEL, digest: computeLifeModelDigest(LIFE_MODEL) };
  assert.doesNotThrow(() => validateLifeModel(model));

  const mutated: VersionedLifeModel = {
    ...model,
    operationalization: `${model.operationalization} silently changed`,
  };
  assert.throws(() => validateLifeModel(mutated), /digest mismatch/);
});

test('life-model claim type is restricted to MODEL|PROXY (ontology claims fail closed)', () => {
  // The digest is computed OVER claimType, so a forged claim type with a
  // recomputed digest is internally consistent: only an explicit check catches it.
  const forged = { ...LIFE_MODEL, claimType: 'ONTOLOGICAL' as LifeClaimType };
  const model: VersionedLifeModel = { ...forged, digest: computeLifeModelDigest(forged) };
  assert.equal(model.digest, computeLifeModelDigest(model), 'precondition: digest is self-consistent');

  assert.throws(() => validateLifeModel(model), /claimType must be MODEL or PROXY, got ONTOLOGICAL/);

  // Control: both sanctioned claim types still validate.
  for (const claimType of ['MODEL', 'PROXY'] as const) {
    const ok = { ...LIFE_MODEL, claimType };
    assert.doesNotThrow(() => validateLifeModel({ ...ok, digest: computeLifeModelDigest(ok) }));
  }
});

test('PROVEN is claim-typed and requires proof scope', () => {
  assert.doesNotThrow(() => validateClaimAssessment({
    kind: 'FORMAL_MODEL_THEOREM',
    status: 'PROVEN',
    proofScope: 'finite model M under assumptions A',
    proofReference: 'proof://artifact/sha256/example',
    assumptionsDigest: 'sha256:example',
  }));

  assert.throws(() => validateClaimAssessment({
    kind: 'EMPIRICAL_WORLD_CLAIM',
    status: 'PROVEN',
    proofScope: 'model only',
    proofReference: 'proof://artifact/example',
    assumptionsDigest: 'sha256:example',
  }), /not valid/);

  assert.throws(() => validateClaimAssessment({
    kind: 'ALGORITHMIC_PROPERTY',
    status: 'PROVEN',
  }), /requires proofScope/);

  assert.doesNotThrow(() => validateClaimAssessment({
    kind: 'EMPIRICAL_WORLD_CLAIM',
    status: 'VALIDATED',
  }));
});

test('PROVEN uses an allowlist: an unknown claim kind is rejected, not admitted', () => {
  // A kind that ADR-004 never sanctioned. A denylist implementation admits it;
  // the allowlist required by ADR-004 section 6 must reject it even though every
  // proof-metadata field is present and non-empty.
  const invented = 'ONTOLOGICAL_LIFE_CLAIM' as EvidenceClaimKind;
  assert.throws(() => validateClaimAssessment({
    kind: invented,
    status: 'PROVEN',
    proofScope: 'finite model M under assumptions A',
    proofReference: 'proof://artifact/sha256/example',
    assumptionsDigest: 'sha256:example',
  }), /unknown claim kind: ONTOLOGICAL_LIFE_CLAIM/); // now refused before the PROVEN check

  // Control: the two sanctioned kinds still pass with the same metadata, so the
  // rejection above is about the kind and not about the payload.
  for (const kind of ['FORMAL_MODEL_THEOREM', 'ALGORITHMIC_PROPERTY'] as const) {
    assert.doesNotThrow(() => validateClaimAssessment({
      kind,
      status: 'PROVEN',
      proofScope: 'finite model M under assumptions A',
      proofReference: 'proof://artifact/sha256/example',
      assumptionsDigest: 'sha256:example',
    }));
  }
});

function stateWithActive(shape: GridShape, active: readonly HexCoord3[], tick = 0): SimulationState {
  const cells = new Uint8Array(shape.width * shape.height * shape.depth);
  for (const coord of active) cells[indexOf(coord, shape)] = 1;
  return { shape, tick, seed: 0, cells };
}

function add(center: HexCoord3, offset: readonly [number, number, number]): HexCoord3 {
  return { q: center.q + offset[0], r: center.r + offset[1], z: center.z + offset[2] };
}

function rotate60(offset: readonly [number, number, number]): readonly [number, number, number] {
  const [q, r, z] = offset;
  return [-r, q + r, z];
}

function liveCount(state: SimulationState): number {
  let total = 0;
  for (const cell of state.cells) total += cell;
  return total;
}

function canonicalPattern(pattern: readonly (readonly [number, number, number])[]): string {
  return JSON.stringify([...pattern].map((offset) => [...offset]).sort());
}

test('metamorphic: placeholder rule is locally translation-equivariant away from boundaries', () => {
  const shape = { width: 9, height: 9, depth: 3 } as const;
  const pattern = [[1, 0, 0], [0, 1, 0], [-1, 1, 0]] as const;
  const a = { q: 3, r: 3, z: 1 } as const;
  const b = { q: 5, r: 4, z: 1 } as const;

  const inputA = stateWithActive(shape, pattern.map((offset) => add(a, offset)));
  const inputB = stateWithActive(shape, pattern.map((offset) => add(b, offset)));
  const nextA = step(inputA);
  const nextB = step(inputB);

  assert.equal(nextA.cells[indexOf(a, shape)], nextB.cells[indexOf(b, shape)]);

  // Anti-degeneration: the equality above is also satisfied by an empty field
  // (0 === 0) or by reading the same cell twice. Pin down that two DIFFERENT
  // cells of two non-empty configurations were compared, and that the compared
  // value is the non-default one.
  assert.equal(liveCount(inputA), pattern.length, 'input A must carry the full pattern');
  assert.equal(liveCount(inputB), pattern.length, 'input B must carry the full pattern');
  assert.notEqual(indexOf(a, shape), indexOf(b, shape), 'the two centers must be distinct cells');
  assert.equal(nextA.cells[indexOf(a, shape)], 1, 'compared center must be alive: 0 === 0 proves nothing');
});

test('metamorphic: planar D6 rotations preserve the center update for the isotropic placeholder rule', () => {
  const shape = { width: 11, height: 11, depth: 3 } as const;
  const center = { q: 5, r: 5, z: 1 } as const;
  let pattern: readonly (readonly [number, number, number])[] = [[1, 0, 0], [0, 1, 0], [-1, 1, 0]];
  const start = canonicalPattern(pattern);
  const outputs: number[] = [];
  const orbit: string[] = [];

  for (let rotation = 0; rotation < 6; rotation += 1) {
    const state = stateWithActive(shape, pattern.map((offset) => add(center, offset)));
    assert.equal(liveCount(state), pattern.length, 'each rotated input must carry the full pattern');
    orbit.push(canonicalPattern(pattern));
    outputs.push(step(state).cells[indexOf(center, shape)] ?? -1);
    pattern = pattern.map(rotate60);
  }

  assert.deepEqual(outputs, [1, 1, 1, 1, 1, 1]);

  // Anti-degeneration: the six results above are only evidence for D6 invariance
  // if six DIFFERENT configurations were actually evaluated. A rotation that
  // silently degenerated to the identity would produce the same green line.
  assert.equal(orbit.length, 6, 'six rotations must have been evaluated');
  assert.equal(new Set(orbit).size, 6, 'the six rotated patterns must be pairwise distinct');
  assert.equal(canonicalPattern(pattern), start, 'six 60-degree rotations must close the orbit');
});

test('metamorphic: a change outside the radius-1 causal neighborhood cannot affect the next center state', () => {
  const shape = { width: 7, height: 7, depth: 3 } as const;
  const center = { q: 3, r: 3, z: 1 } as const;
  const local = [center, { q: 4, r: 3, z: 1 }, { q: 3, r: 4, z: 1 }] as const;
  const baseline = stateWithActive(shape, local);
  const perturbed = stateWithActive(shape, [...local, { q: 0, r: 0, z: 0 }]);

  assert.equal(
    step(baseline).cells[indexOf(center, shape)],
    step(perturbed).cells[indexOf(center, shape)],
  );
});

test('metamorphic precondition guard: boundary topology is not treated as translation/D6 invariant', () => {
  const shape = { width: 7, height: 7, depth: 3 } as const;
  assert.equal(neighbors({ q: 3, r: 3, z: 1 }, shape).length, 8);
  assert.equal(neighbors({ q: 0, r: 0, z: 0 }, shape).length, 3);
});

test('unchecked inputs fail closed: verdicts, predicates, lists, claim kinds and statuses', () => {
  assert.throws(() => applicable('MAYBE' as Verdict), /unknown verdict: MAYBE/);
  assert.throws(() => applicable('TRUE', '   '), /reason must be non-empty/);
  const silent = (() => undefined) as unknown as (next: boolean) => boolean;
  assert.throws(() => evaluateNext([false, true], 0, silent, 'STRONG'), /predicate must return a boolean/);

  const asString = { ...LIFE_MODEL, observables: 'abc' as unknown as readonly string[] };
  assert.throws(
    () => validateLifeModel({ ...asString, digest: computeLifeModelDigest(asString) }),
    /observables must be an array of strings/,
  );
  const confounderString = { ...LIFE_MODEL, confounders: 'abc' as unknown as readonly string[] };
  assert.throws(
    () => validateLifeModel({ ...confounderString, digest: computeLifeModelDigest(confounderString) }),
    /confounders must be an array of strings/,
  );
  const noConfounders = { ...LIFE_MODEL, confounders: [] };
  assert.doesNotThrow(() => validateLifeModel({ ...noConfounders, digest: computeLifeModelDigest(noConfounders) }));

  for (const status of ['proven', 'VERIFIED!', ''] as const) {
    assert.throws(
      () => validateClaimAssessment({ kind: 'EMPIRICAL_WORLD_CLAIM', status: status as EvidenceStatus }),
      /unknown evidence status/,
    );
  }
  assert.throws(
    () => validateClaimAssessment({ kind: 'OBSERVATION' as EvidenceClaimKind, status: 'VERIFIED' }),
    /unknown claim kind: OBSERVATION/,
  );
  // Positive control: a known non-PROVEN status for an empirical claim is fine.
  assert.doesNotThrow(() => validateClaimAssessment({ kind: 'EMPIRICAL_WORLD_CLAIM', status: 'CORROBORATED' }));
});
