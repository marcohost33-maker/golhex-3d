# ADR-004 — Rule validation semantics and bounded oracle

- **Status:** PROPOSED / SHADOW-GATE
- **Date:** 2026-08-13
- **Scope:** GolHex rule/trace validation infrastructure
- **Does not certify:** the placeholder CA dynamics, the nine philosophical rules, or any empirical physics/life claim

## Context

Finite traces cannot always be collapsed to a single binary PASS/FAIL without losing the distinction between (a) whether a claim applies to the observed unit, (b) the direction of the verdict, and (c) how definitive the evidence is. The repo also needs an explicit terminal-state policy for transition claims; a generic `next` operator silently conflates strong-next, weak-next, and domain-specific “no observed transition” semantics.

The validation layer therefore must remain separate from the simulation engine. `src/core/simulation.ts::step()` is still explicitly a placeholder and must not be promoted by these tests.

## Decision

### 1. Applicability and verdict are separate types

`NOT_APPLICABLE` is not ordered between positive and negative verdicts. A result is a discriminated union:

- `NOT_APPLICABLE` + `verdict: null`
- `APPLICABLE` + one of `TRUE | FALSE | INCONCLUSIVE | PRESUMABLY_TRUE | PRESUMABLY_FALSE`

There is deliberately **no generic numeric ordering and no `min()` aggregation**. Compound rules must define their own truth/combination table.

### 2. Transition rules declare terminal semantics

Every transition-oriented `RuleSpec` carries one of:

- `STRONG`
- `WEAK`
- `NOT_APPLICABLE_AT_END`

This prevents end-of-trace behavior from being inferred implicitly.

### 3. Bounded exhaustive oracle before randomized expansion

For the binary reference domain, CI exhaustively enumerates all traces with 0..4 transitions (length 1..5): 62 traces. It checks every position under all three terminal semantics, producing 774 implementation-vs-independent-oracle cases.

The gate is coverage-obligation based rather than “k=4 proves correctness”. Larger state spaces should add property-based/model-based generation after the small exhaustive oracle remains green.

### 4. Metamorphic relations require preconditions

Current shadow tests cover only relations justified by the current placeholder kernel and topology:

- finite-prefix extension does not change an already observed next verdict;
- local translation equivariance away from boundaries;
- planar D6 rotations preserve the center update for the isotropic neighbor-count placeholder rule;
- changes outside the radius-1 causal neighborhood do not affect the next center state;
- an explicit negative guard demonstrates that boundary cells do **not** satisfy the interior topology preconditions.

No metamorphic relation may be generalized beyond its stated preconditions.

### 5. Life claims are model/proxy claims, not ontology

A `LifeModelDefinition` must carry version, observables, operationalization, identifiability criteria, falsification criteria, scope, population, confounders, and `MODEL|PROXY` claim type. A SHA-256 digest binds those fields. Changing the operationalization without changing the digest fails validation.

The UI or reporting layer should say that configured LifeModel criteria were satisfied; this infrastructure does not establish that an entity “is alive” as an ontological fact.

### 6. `PROVEN` is claim-typed

`PROVEN` is permitted only for `FORMAL_MODEL_THEOREM` or `ALGORITHMIC_PROPERTY`, and only with explicit proof scope, proof reference, and assumptions digest. `EMPIRICAL_WORLD_CLAIM` and `INTERPRETATION` cannot receive `PROVEN` from this validator.

## Verification

`tests/validation.test.ts` is the executable gate. Local reconstruction on Node 22 / strict TypeScript passed 10/10 tests before publication. GitHub CI remains the repository-level authority after the PR is opened.

## Non-goals / blocked items

- no implementation of the canonical nine-rule semantics until their machine-readable RuleSpecs are grounded;
- no 5-axiom ↔ 9-rule mapping until the canonical five-axiom source is grounded;
- no claim that the placeholder B3/S23 prism rule reproduces canonical GolHex dynamics;
- no release promotion from these tests alone.

## References

- Amjad, van Glabbeek, O'Connor, *Semantics for Linear-time Temporal Logic with Finite Observations* (2024): https://arxiv.org/abs/2411.14581
- Segura et al., *A Survey on Metamorphic Testing*, IEEE TSE 42(9), DOI 10.1109/TSE.2016.2532875.
- Ying & Towey, *Metamorphic Relation Patterns for Metamorphic Testing, Exploration and Robustness* (2025), DOI 10.1002/stvr.70003.
- fast-check documentation (property/model-based testing; optional later expansion): https://fast-check.dev/docs/advanced/model-based-testing/
