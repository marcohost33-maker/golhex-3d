// Long-horizon audit of an explicit diffusion stepper (ENG06 R41 semigroup
// gate with the R42 exact-energy correction, 007acc2 cross-family line, GPT-6,
// 2026-10-25; own implementation). Test/evidence path only, not per tick:
// every check below is exact BigInt arithmetic on the stored doubles.
//
// Per step k (1..steps), against the stored fields:
//   mass    |M_k - M_0| <= massTolerance * |M_0|, decided exactly (no rounded ratio)
//   bounds  min(field_0) <= field_k[i] <= max(field_0) (global discrete max principle)
//   energy  exact centered energy E_k <= E_{k-1}; always COUNTED, and a failure
//           only with requireExactEnergyNonincrease (R42: rounding may add
//           a few units, so the strict form is opt-in and every hit is reported).
// Energy assumes equal cell volumes (true for this repo's uniform prism grid).
import { compareExactMass, withinRelativeMassTolerance, type ExactMassComparison } from './float64-mass-ledger.js';
import { exactCenteredEnergyNumerator } from './float64-energy-ledger.js';

export type DiffusionStepper = (field: Float64Array) => Float64Array;

export interface TrajectoryAuditOptions {
  readonly steps: number;
  readonly massTolerance: number;
  readonly requireExactEnergyNonincrease?: boolean;
}

export type TrajectoryFailureReason = 'shape' | 'mass' | 'bounds' | 'energy';

export interface TrajectoryAuditReport {
  readonly passed: boolean;
  readonly stepsCompleted: number;
  readonly failure: { readonly step: number; readonly reason: TrajectoryFailureReason } | null;
  /** Steps whose stored total equals the initial stored total exactly. */
  readonly exactlyConservedSteps: number;
  /** Steps whose exact centered energy rose above the previous step's. */
  readonly energyIncreaseSteps: number;
  /** Initial vs last accepted field. */
  readonly mass: ExactMassComparison;
}

/** Upper bound on audited steps: the audit is O(steps * cells) BigInt work. */
export const MAX_AUDIT_STEPS = 1_000_000;

export function auditDiffusionTrajectory(
  initial: Float64Array,
  step: DiffusionStepper,
  options: TrajectoryAuditOptions,
): TrajectoryAuditReport {
  if (!(initial instanceof Float64Array) || initial.length === 0) {
    throw new TypeError('initial must be a non-empty Float64Array');
  }
  if (typeof step !== 'function') throw new TypeError('step must be a function');
  const { steps, massTolerance } = options;
  if (!Number.isSafeInteger(steps) || steps < 0 || steps > MAX_AUDIT_STEPS) {
    throw new RangeError(`steps must be an integer in [0, ${MAX_AUDIT_STEPS}]`);
  }
  if (typeof massTolerance !== 'number' || !Number.isFinite(massTolerance) || !(massTolerance >= 0)) {
    throw new RangeError('massTolerance must be a finite nonnegative number');
  }
  const strictEnergy = options.requireExactEnergyNonincrease ?? false;
  if (typeof strictEnergy !== 'boolean') throw new TypeError('requireExactEnergyNonincrease must be a boolean');

  const start = initial.slice(); // the stepper must not be able to move the baseline
  let lower = Infinity;
  let upper = -Infinity;
  for (const x of start) {
    if (!Number.isFinite(x)) throw new RangeError('initial must be finite');
    if (x < lower) lower = x;
    if (x > upper) upper = x;
  }

  let current: Float64Array = start.slice();
  let energy = exactCenteredEnergyNumerator(current);
  let exactlyConservedSteps = 0;
  let energyIncreaseSteps = 0;
  const report = (completed: number, failure: TrajectoryAuditReport['failure']): TrajectoryAuditReport => ({
    passed: failure === null,
    stepsCompleted: completed,
    failure,
    exactlyConservedSteps,
    energyIncreaseSteps,
    mass: compareExactMass(start, current),
  });

  for (let k = 1; k <= steps; k += 1) {
    const next = step(current.slice());
    if (!(next instanceof Float64Array) || next.length !== start.length) {
      return report(k - 1, { step: k, reason: 'shape' });
    }
    // Non-finite values fail here before any exact decoding is attempted.
    for (const x of next) {
      if (!(x >= lower && x <= upper)) return report(k - 1, { step: k, reason: 'bounds' });
    }
    if (!withinRelativeMassTolerance(start, next, massTolerance)) {
      return report(k - 1, { step: k, reason: 'mass' });
    }
    const nextEnergy = exactCenteredEnergyNumerator(next);
    if (nextEnergy > energy) {
      energyIncreaseSteps += 1;
      if (strictEnergy) return report(k - 1, { step: k, reason: 'energy' });
    }
    if (compareExactMass(start, next).exactlyConserved) exactlyConservedSteps += 1;
    current = next;
    energy = nextEnergy;
  }
  return report(steps, null);
}
