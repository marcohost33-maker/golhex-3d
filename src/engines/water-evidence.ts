// Reproducible evidence for the water adapter (ROADMAP-#9, docs/WATER.md): a fixed
// pseudo-random corpus is stepped through stepHexGolWaterVolume and every step is
// audited exactly. Everything reported is an integer, a decimal BigInt string or a hash,
// so the JSON is byte-reproducible on any IEEE 754 platform (the rule uses + - * / only).
// Node-only (hashing); the engine itself is browser-safe.
import { createHash } from 'node:crypto';
import {
  MAX_LAYER_EXCHANGE, stepHexGolWaterVolume, waterMassAudit, type HexGolWaterBoundary, type HexGolWaterVolume,
} from './hexgol-water.js';
import { buildHexGolOddRNeighborTable, buildHexGolOddRTorusNeighborTable } from './hexgol-topology.js';

export const WATER_EVIDENCE_SCHEMA = 'golhex-water-audit-v1';
export const WATER_EVIDENCE_PATH = 'evidence/water/water-audit-v1.json';
export const WATER_EVIDENCE_SEED = 20261119;

/** Rounding-stress values mixed into half of the runs. */
const EXTREMES = Float32Array.from([0, 1, 1 - 2 ** -24, 2 ** -149, 2 ** -126, 1e-6, 1.0000001e-6, 0.5, 0.25, 1 / 3]);

interface Case {
  readonly boundary: HexGolWaterBoundary;
  readonly rows: number;
  readonly cols: number;
  readonly layers: number;
  readonly layerExchange: number;
  readonly runs: number;
  readonly ticks: number;
}

export const WATER_EVIDENCE_CASES: readonly Case[] = Object.freeze([
  // Small grids first: few stores, so a single rounding is a large share of the budget.
  { boundary: 'edge', rows: 2, cols: 1, layers: 1, layerExchange: 0, runs: 100, ticks: 20 },
  { boundary: 'edge', rows: 3, cols: 4, layers: 1, layerExchange: 0, runs: 40, ticks: 30 },
  { boundary: 'torus', rows: 4, cols: 3, layers: 2, layerExchange: MAX_LAYER_EXCHANGE, runs: 40, ticks: 30 },
  { boundary: 'edge', rows: 9, cols: 7, layers: 1, layerExchange: 0, runs: 20, ticks: 60 },
  { boundary: 'torus', rows: 8, cols: 9, layers: 1, layerExchange: 0, runs: 20, ticks: 60 },
  { boundary: 'edge', rows: 12, cols: 12, layers: 1, layerExchange: 0, runs: 10, ticks: 100 },
  { boundary: 'edge', rows: 6, cols: 5, layers: 6, layerExchange: MAX_LAYER_EXCHANGE, runs: 20, ticks: 60 },
  { boundary: 'torus', rows: 8, cols: 6, layers: 4, layerExchange: MAX_LAYER_EXCHANGE, runs: 20, ticks: 60 },
  { boundary: 'edge', rows: 16, cols: 16, layers: 8, layerExchange: 0.0625, runs: 6, ticks: 100 },
] as const);

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomField(n: number, rand: () => number, extremeShare: number): Float32Array {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const u = rand();
    if (u < 0.2) out[i] = 0;
    else if (u < 0.3) out[i] = 1;
    else if (u < 0.3 + extremeShare) out[i] = EXTREMES[Math.floor(rand() * EXTREMES.length)]!;
    else out[i] = rand();
  }
  return out;
}

function stateBytes(water: Float32Array): Uint8Array {
  const bytes = new Uint8Array(water.length * 4);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < water.length; i += 1) view.setFloat32(i * 4, water[i]!, true);
  return bytes;
}

const abs = (x: bigint): bigint => (x < 0n ? -x : x);

export function buildWaterEvidence() {
  const rand = mulberry32(WATER_EVIDENCE_SEED);
  let totalSteps = 0;
  let totalExact = 0;
  let worstPpm = 0n;
  const cases = WATER_EVIDENCE_CASES.map((c) => {
    const table = c.boundary === 'torus'
      ? buildHexGolOddRTorusNeighborTable(c.rows, c.cols)
      : buildHexGolOddRNeighborTable(c.rows, c.cols);
    const profileId = `rval:water|odd-r|${c.boundary}|float32`;
    const digest = createHash('sha256');
    let steps = 0;
    let exactlyConserved = 0;
    let outsideBudget = 0;
    let maxDriftUnits = 0n;
    let maxDriftPpmOfBudget = 0n;
    let budgetUnits = '';
    let capacityBlocked = 0;
    let gravityTransfers = 0;
    let layerExchanges = 0;
    let minBits = 0xffffffff;
    let maxBits = 0;
    const bits = new DataView(new ArrayBuffer(4));
    for (let run = 0; run < c.runs; run += 1) {
      let volume: HexGolWaterVolume = {
        rows: c.rows, cols: c.cols, layers: c.layers, tick: 0,
        water: randomField(c.rows * c.cols * c.layers, rand, run % 2 === 0 ? 0.3 : 0),
      };
      for (let tick = 0; tick < c.ticks; tick += 1) {
        // Throws if a value leaves [0, 1]; reaching the end of this loop is the range evidence.
        const out = stepHexGolWaterVolume(profileId, volume, table, { layerExchange: c.layerExchange });
        const audit = waterMassAudit(profileId, volume.water, out.volume.water, c.rows, c.cols, c.layers);
        const drift = abs(BigInt(audit.driftUnits));
        const budget = BigInt(audit.budgetUnits);
        budgetUnits = audit.budgetUnits;
        steps += 1;
        if (audit.exactlyConserved) exactlyConserved += 1;
        if (!audit.withinBudget) outsideBudget += 1;
        if (drift > maxDriftUnits) maxDriftUnits = drift;
        const ppm = (drift * 1_000_000n) / budget;
        if (ppm > maxDriftPpmOfBudget) maxDriftPpmOfBudget = ppm;
        capacityBlocked += out.diagnostics.capacityBlocked;
        gravityTransfers += out.diagnostics.gravityTransfers;
        layerExchanges += out.diagnostics.layerExchanges;
        for (const value of out.volume.water) {
          bits.setFloat32(0, value, false);
          const b = bits.getUint32(0, false);
          if (b < minBits) minBits = b;
          if (b > maxBits) maxBits = b;
        }
        volume = out.volume;
      }
      digest.update(stateBytes(volume.water));
    }
    totalSteps += steps;
    totalExact += exactlyConserved;
    if (maxDriftPpmOfBudget > worstPpm) worstPpm = maxDriftPpmOfBudget;
    return {
      boundary: c.boundary, rows: c.rows, cols: c.cols, layers: c.layers,
      layerExchange: c.layerExchange, runs: c.runs, ticksEach: c.ticks,
      steps, exactlyConserved, outsideBudget,
      budgetUnits,
      maxDriftUnits: maxDriftUnits.toString(),
      maxDriftPpmOfBudget: Number(maxDriftPpmOfBudget),
      // Largest drift in units of 2^-40 (about 9.1e-13), rounded down: a readable integer.
      maxDriftInTwoToMinus40: Number(maxDriftUnits >> 1034n),
      // float32 bit patterns order like the values for non-negative numbers.
      minValueBits: minBits.toString(16).padStart(8, '0'),
      maxValueBits: maxBits.toString(16).padStart(8, '0'),
      diagnostics: { gravityTransfers, capacityBlocked, layerExchanges },
      finalStatesSha256: digest.digest('hex'),
    };
  });
  return {
    schema: WATER_EVIDENCE_SCHEMA,
    seed: WATER_EVIDENCE_SEED,
    prng: 'mulberry32',
    units: 'driftUnits and budgetUnits are exact multiples of 2^-1074',
    claim: 'per step |mass after - mass before| <= stores * (2^-25 + 2^-50); every value stays in [0, 1]',
    totals: { steps: totalSteps, exactlyConserved: totalExact, outsideBudget: cases.reduce((s, c) => s + c.outsideBudget, 0), worstDriftPpmOfBudget: Number(worstPpm) },
    cases,
  };
}
