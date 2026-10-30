import { createHash } from 'node:crypto';

export type Applicability = 'APPLICABLE' | 'NOT_APPLICABLE';
export type Verdict = 'TRUE' | 'FALSE' | 'INCONCLUSIVE' | 'PRESUMABLY_TRUE' | 'PRESUMABLY_FALSE';
export type NextSemantics = 'STRONG' | 'WEAK' | 'NOT_APPLICABLE_AT_END';
export type RuleScope = 'STATE' | 'TRANSITION' | 'TRACE';

export type RuleResult =
  | Readonly<{ applicability: 'NOT_APPLICABLE'; verdict: null; reason: string }>
  | Readonly<{ applicability: 'APPLICABLE'; verdict: Verdict; reason?: string }>;

export type RuleSpec =
  | Readonly<{ id: string; scope: 'STATE'; description: string }>
  | Readonly<{ id: string; scope: 'TRANSITION'; description: string; terminalSemantics: NextSemantics }>
  | Readonly<{ id: string; scope: 'TRACE'; description: string }>;

export type LifeClaimType = 'MODEL' | 'PROXY';

export interface LifeModelDefinition {
  readonly id: string;
  readonly version: string;
  readonly observables: readonly string[];
  readonly operationalization: string;
  readonly identifiabilityCriteria: readonly string[];
  readonly falsificationCriteria: readonly string[];
  readonly scope: string;
  readonly population: string;
  readonly confounders: readonly string[];
  readonly claimType: LifeClaimType;
}

export interface VersionedLifeModel extends LifeModelDefinition {
  readonly digest: string;
}

export type EvidenceClaimKind =
  | 'FORMAL_MODEL_THEOREM'
  | 'ALGORITHMIC_PROPERTY'
  | 'EMPIRICAL_WORLD_CLAIM'
  | 'INTERPRETATION';

export type EvidenceStatus = 'PROVEN' | 'VERIFIED' | 'VALIDATED' | 'CORROBORATED';

export interface ClaimAssessment {
  readonly kind: EvidenceClaimKind;
  readonly status: EvidenceStatus;
  readonly proofScope?: string;
  readonly proofReference?: string;
  readonly assumptionsDigest?: string;
}

function requireNonEmpty(name: string, value: string): void {
  if (value.trim().length === 0) throw new RangeError(`${name} must be non-empty`);
}

function requireNonEmptyList(name: string, values: readonly string[]): void {
  if (values.length === 0) throw new RangeError(`${name} must contain at least one item`);
  for (const value of values) requireNonEmpty(`${name} item`, value);
}

export function applicable(verdict: Verdict, reason?: string): RuleResult {
  return reason === undefined
    ? Object.freeze({ applicability: 'APPLICABLE', verdict })
    : Object.freeze({ applicability: 'APPLICABLE', verdict, reason });
}

export function notApplicable(reason: string): RuleResult {
  requireNonEmpty('reason', reason);
  return Object.freeze({ applicability: 'NOT_APPLICABLE', verdict: null, reason });
}

export function evaluateNext<T>(
  trace: readonly T[],
  index: number,
  predicate: (next: T) => boolean,
  semantics: NextSemantics,
): RuleResult {
  if (!Number.isSafeInteger(index) || index < 0 || index >= trace.length) {
    throw new RangeError('index must address an existing trace element');
  }

  if (index + 1 < trace.length) {
    const next = trace[index + 1] as T;
    return applicable(predicate(next) ? 'TRUE' : 'FALSE');
  }

  switch (semantics) {
    case 'STRONG':
      return applicable('FALSE', 'strong next requires a successor');
    case 'WEAK':
      return applicable('TRUE', 'weak next is satisfied at end of finite trace');
    case 'NOT_APPLICABLE_AT_END':
      return notApplicable('transition claim has no observed successor');
    // The union is exhaustive at compile time, but this validator also receives
    // values from unchecked sources. Falling through would return undefined and
    // read as "no verdict" instead of "the semantics were never decided".
    default:
      throw new RangeError('unknown terminal semantics: ' + String(semantics));
  }
}

export function computeLifeModelDigest(model: LifeModelDefinition): string {
  const canonical = JSON.stringify({
    schema: 'golhex-life-model-v1',
    id: model.id,
    version: model.version,
    observables: [...model.observables],
    operationalization: model.operationalization,
    identifiabilityCriteria: [...model.identifiabilityCriteria],
    falsificationCriteria: [...model.falsificationCriteria],
    scope: model.scope,
    population: model.population,
    confounders: [...model.confounders],
    claimType: model.claimType,
  });
  return `sha256:${createHash('sha256').update(canonical, 'utf8').digest('hex')}`;
}

export function validateLifeModel(model: VersionedLifeModel): void {
  requireNonEmpty('id', model.id);
  requireNonEmpty('version', model.version);
  requireNonEmptyList('observables', model.observables);
  requireNonEmpty('operationalization', model.operationalization);
  requireNonEmptyList('identifiabilityCriteria', model.identifiabilityCriteria);
  requireNonEmptyList('falsificationCriteria', model.falsificationCriteria);
  requireNonEmpty('scope', model.scope);
  requireNonEmpty('population', model.population);
  for (const confounder of model.confounders) requireNonEmpty('confounder', confounder);

  // ADR-004 section 5: a life claim is a MODEL or PROXY claim, never an ontological
  // one. The digest cannot carry this check: it is computed over claimType, so a
  // forged claimType with a recomputed digest is self-consistent and would pass.
  if (model.claimType !== 'MODEL' && model.claimType !== 'PROXY') {
    throw new RangeError(`claimType must be MODEL or PROXY, got ${String(model.claimType)}`);
  }

  const expected = computeLifeModelDigest(model);
  if (model.digest !== expected) throw new Error('life model digest mismatch');
}

/**
 * ADR-004 §6 is an ALLOWLIST, not a denylist: `PROVEN` is permitted only for
 * `FORMAL_MODEL_THEOREM` and `ALGORITHMIC_PROPERTY`. Enumerating the forbidden
 * kinds instead would silently admit every kind added later (or any value that
 * reaches the validator from unchecked JSON), which is exactly the failure mode
 * this validator exists to prevent.
 */
const PROVABLE_CLAIM_KINDS: ReadonlySet<string> = new Set<EvidenceClaimKind>([
  'FORMAL_MODEL_THEOREM',
  'ALGORITHMIC_PROPERTY',
]);

export function validateClaimAssessment(assessment: ClaimAssessment): void {
  if (assessment.status !== 'PROVEN') return;

  if (!PROVABLE_CLAIM_KINDS.has(assessment.kind)) {
    throw new Error(`PROVEN is not valid for claim kind ${String(assessment.kind)}`);
  }

  if (assessment.proofScope === undefined || assessment.proofReference === undefined || assessment.assumptionsDigest === undefined) {
    throw new Error('PROVEN requires proofScope, proofReference, and assumptionsDigest');
  }

  requireNonEmpty('proofScope', assessment.proofScope);
  requireNonEmpty('proofReference', assessment.proofReference);
  requireNonEmpty('assumptionsDigest', assessment.assumptionsDigest);
}
