// Donor-cap observability of the paired-face reference (ENG06 R37) and the
// long-horizon trajectory audit (ENG06 R41 with the R42 exact-energy
// correction). 007acc2 cross-family line, GPT-6, 2026-10-25.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  diffusionStepPairedFlux,
  diffusionStepPairedFluxWithDiagnostics,
  maxStableTimeStepPairedFlux,
} from '../src/core/fvm-conservative.js';
import { diffusionStep, maxStableTimeStep } from '../src/core/fvm.js';
import { auditDiffusionTrajectory } from '../src/audit/fvm-trajectory.js';
import type { GridShape } from '../src/hex/grid.js';

const cube: GridShape = { width: 3, height: 3, depth: 3 };
const bytes = (a: Float64Array): Buffer => Buffer.from(a.buffer, a.byteOffset, a.byteLength);

/** Undirected faces of a W x H x D axial prism grid, counted independently of grid.ts. */
function faceCount({ width: w, height: h, depth: d }: GridShape): number {
  const lateralPerLayer = (w - 1) * h + w * (h - 1) + (w - 1) * (h - 1); // (1,0), (0,1), (1,-1)
  return d * lateralPerLayer + (d - 1) * w * h;
}

// Seed 64 of the R37-style CFL-edge corpus (own probe, 20,000 cases, 9 with a cap).
const capGeometry = { edgeLength: 0.11208652870263905, height: 0.12350925782229752, diffusivity: 1.0482945375749841 };
const capField = Float64Array.from([
  0, 0, 0, 0, 0, 0, 999.4705492863432, 0, 0, 0, 0, 0, 0, 785.5098707368597, 0, 0, 0, 86.43604384269565,
  0, 0, 0, 0, 0, 0, 112.72902076598257, 0, 0,
]);

test('R37: a donor cap at the admissible CFL edge is counted, never silent', () => {
  const dt = maxStableTimeStepPairedFlux(capGeometry, capGeometry.diffusivity);
  assert.equal(dt, 0.004021001573962242);
  const result = diffusionStepPairedFluxWithDiagnostics(capField, cube, { ...capGeometry, dt });
  assert.equal(result.diagnostics.faces, faceCount(cube));
  assert.equal(result.diagnostics.cappedFaces, 1);
  assert.ok(result.diagnostics.largestRelativeCap > 0 && result.diagnostics.largestRelativeCap < 1e-12);
  assert.ok(result.field.every((x) => x >= 0));
  // The plain entry point is the same computation, byte for byte.
  assert.deepEqual(bytes(diffusionStepPairedFlux(capField, cube, { ...capGeometry, dt })), bytes(result.field));
});

test('R37: rejectDonorCaps fails closed on that step and passes a cap-free one', () => {
  const dt = maxStableTimeStepPairedFlux(capGeometry, capGeometry.diffusivity);
  assert.throws(
    () => diffusionStepPairedFluxWithDiagnostics(capField, cube, { ...capGeometry, dt }, { rejectDonorCaps: true }),
    (e: unknown) => e instanceof RangeError && /donor cap/.test(e.message),
  );
  // Negative control: a legitimate cap-free step is accepted and unchanged.
  const field = new Float64Array(27);
  for (let i = 0; i < 27; i += 1) field[i] = Math.sin(4.31 * i) ** 2 + 0.001;
  const p = { edgeLength: 1, height: 1, diffusivity: 1, dt: 0.25 };
  const strict = diffusionStepPairedFluxWithDiagnostics(field, cube, p, { rejectDonorCaps: true });
  assert.equal(strict.diagnostics.cappedFaces, 0);
  assert.equal(strict.diagnostics.largestRelativeCap, 0);
  assert.deepEqual(bytes(strict.field), bytes(diffusionStepPairedFlux(field, cube, p)));
  assert.throws(
    // @ts-expect-error runtime guard for untyped callers
    () => diffusionStepPairedFluxWithDiagnostics(field, cube, p, { rejectDonorCaps: 'yes' }),
    TypeError,
  );
});

test('R37: face count matches an independent count on several shapes; dt=0 visits none', () => {
  for (const shape of [{ width: 1, height: 1, depth: 1 }, { width: 4, height: 2, depth: 5 }, { width: 5, height: 5, depth: 1 }]) {
    const n = shape.width * shape.height * shape.depth;
    const field = Float64Array.from({ length: n }, (_, i) => (i * 7) % 5);
    const r = diffusionStepPairedFluxWithDiagnostics(field, shape, { edgeLength: 1, height: 1, diffusivity: 1, dt: 0.01 });
    assert.equal(r.diagnostics.faces, faceCount(shape));
  }
  const zero = diffusionStepPairedFluxWithDiagnostics(capField, cube, { ...capGeometry, dt: 0 });
  assert.deepEqual(zero.diagnostics, { faces: 0, cappedFaces: 0, largestRelativeCap: 0 });
});

const audit4: GridShape = { width: 4, height: 4, depth: 4 };
const unit = { edgeLength: 1, height: 1, diffusivity: 1 } as const;
function smoothField(): Float64Array {
  return Float64Array.from({ length: 64 }, (_, i) => Math.sin(1.7 * i) ** 2 + 0.01);
}

test('R41: 1000-step audit of diffusionStep keeps bounds and mass within 1e-12', () => {
  const dt = 0.5 * maxStableTimeStep(unit, unit.diffusivity);
  const report = auditDiffusionTrajectory(
    smoothField(),
    (f) => diffusionStep(f, audit4, { ...unit, dt }),
    { steps: 1000, massTolerance: 1e-12 },
  );
  assert.equal(report.passed, true, JSON.stringify(report.failure));
  assert.equal(report.stepsCompleted, 1000);
  assert.notEqual(report.mass.relativeDriftStatus, 'overflow');
});

test('R41/R42: the audit rejects mass loss, bound violations and (opt-in) energy growth', () => {
  const start = Float64Array.from([0.5, 0.5, 0]);
  const leak = auditDiffusionTrajectory(start, (f) => f.map((x) => x * (1 - 2 ** -40)), { steps: 3, massTolerance: 1e-15 });
  assert.deepEqual(leak.failure, { step: 1, reason: 'mass' });
  const overshoot = auditDiffusionTrajectory(start, (f) => Float64Array.from([f[0]! + 1e-9, f[1]! - 1e-9, f[2]!]),
    { steps: 1, massTolerance: 1 });
  assert.deepEqual(overshoot.failure, { step: 1, reason: 'bounds' });
  const nan = auditDiffusionTrajectory(start, () => Float64Array.from([NaN, 0.5, 0.5]), { steps: 1, massTolerance: 1 });
  assert.deepEqual(nan.failure, { step: 1, reason: 'bounds' });
  const shape = auditDiffusionTrajectory(start, () => new Float64Array(2), { steps: 1, massTolerance: 1 });
  assert.deepEqual(shape.failure, { step: 1, reason: 'shape' });
  // R42 mutant: mass exact, inside the global bounds [0, 1], energy strictly up.
  // Counted by default, rejected when required.
  const wide = Float64Array.from([1, 0.5, 0.5, 0]);
  const mutant = () => Float64Array.from([1, 0.5 + 2 ** -52, 0.5 - 2 ** -52, 0]);
  const counted = auditDiffusionTrajectory(wide, mutant, { steps: 1, massTolerance: 0 });
  assert.equal(counted.passed, true);
  assert.equal(counted.energyIncreaseSteps, 1);
  assert.equal(counted.exactlyConservedSteps, 1);
  const strict = auditDiffusionTrajectory(wide, mutant, { steps: 1, massTolerance: 0, requireExactEnergyNonincrease: true });
  assert.deepEqual(strict.failure, { step: 1, reason: 'energy' });
  // Positive control: genuine averaging passes the strict form.
  const avg = auditDiffusionTrajectory(wide, (f) => {
    const m = (f[0]! + f[1]! + f[2]! + f[3]!) / 4;
    return Float64Array.from([m, m, m, m]);
  }, { steps: 2, massTolerance: 1e-15, requireExactEnergyNonincrease: true });
  assert.equal(avg.passed, true);
});

test('auditDiffusionTrajectory: invalid options and inputs fail closed', () => {
  const ok = (f: Float64Array): Float64Array => f;
  const start = Float64Array.from([1, 2]);
  for (const steps of [-1, 1.5, NaN, 1_000_001]) {
    assert.throws(() => auditDiffusionTrajectory(start, ok, { steps, massTolerance: 0 }), RangeError);
  }
  for (const massTolerance of [NaN, -1, Infinity]) {
    assert.throws(() => auditDiffusionTrajectory(start, ok, { steps: 1, massTolerance }), RangeError);
  }
  assert.throws(() => auditDiffusionTrajectory(new Float64Array(0), ok, { steps: 1, massTolerance: 0 }), TypeError);
  assert.throws(() => auditDiffusionTrajectory(Float64Array.from([NaN]), ok, { steps: 1, massTolerance: 0 }), RangeError);
  // The stepper cannot move the audit's baseline by mutating its argument.
  const report = auditDiffusionTrajectory(start, (f) => { f[0] = 99; return Float64Array.from([1, 2]); },
    { steps: 2, massTolerance: 0 });
  assert.equal(report.passed, true);
});

test('auditDiffusionTrajectory: baseline and last accepted field are private copies', () => {
  // A stepper that closes over the caller's array must not shift the baseline:
  // without the copy, mass would be judged against [99, 2] and fail.
  const initial = Float64Array.from([1, 2]);
  const aliasing = auditDiffusionTrajectory(initial, () => {
    initial[0] = 99;
    return Float64Array.from([1, 2]);
  }, { steps: 2, massTolerance: 0 });
  assert.equal(aliasing.passed, true, JSON.stringify(aliasing.failure));
  assert.equal(aliasing.mass.beforeUnits, aliasing.mass.afterUnits);
  // A stepper that scribbles on its argument and then fails must not corrupt the
  // reported last accepted state.
  const scribble = auditDiffusionTrajectory(Float64Array.from([1, 2]), (f) => {
    f[0] = 99;
    return new Float64Array(1);
  }, { steps: 1, massTolerance: 0 });
  assert.deepEqual(scribble.failure, { step: 1, reason: 'shape' });
  assert.equal(scribble.mass.exactlyConserved, true);
});
