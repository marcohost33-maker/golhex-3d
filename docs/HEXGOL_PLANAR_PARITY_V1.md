# HexGol planar parity contract

Vendored producer fixture: `contracts/golhex-planar-golden-v1.json`

- producer repo: `marcohost33-maker/HexGol`
- producer schema: `golhex-planar-golden-v1`
- source engine commit: `15a1be0396ac72f754d8804220bb3f25d7b4a1c1`
- source engine blob: `631c07d4713922ad0f433ba408e36609dc148517`
- fixture SHA-256: `c4c3b1d9ae0d25bddcbce8e41f666e1f4814a9be33fea0bee96f3a2954a7b5b1`

## R3 provenance

The vendored fixture records the canonical reference backend (Node.js 22.23.2 /
npm 10.9.8), integer storage precision, the explicit no-PRNG initial condition,
the tick sequence, and a SHA-256 for every canonical checkpoint state
`{tick,col,age,ghost}`. The consumer recomputes all six hashes in CI.

## What this proves

`src/engines/hexgol-planar.ts` reproduces every committed HexGol checkpoint for the bounded
v1 profile: odd-r edge topology supplied by the producer, H:B2/S34, single living colour,
A1-A5/System/adiabatic modifiers off, full `col/age/ghost` state plus births/deaths.

## What this does not prove

- The generic unmasked 3D axial rectangle is **not** treated as identical to HexGol's finite
  odd-r rectangle. `hexgol-topology.ts` embeds the odd-r rectangle into a widened axial
  bounding grid with an explicit validity mask; its reconstructed neighbour table must equal
  the producer table byte-for-byte.
- No parity claim for INT, Watzlawick, torus, shapes, colour mixing, rval, water, HQST or 3D.
- `src/core/simulation.ts::step()` remains a PLACEHOLDER and is not replaced by this PR.

## Promotion path

1. v1 transition parity (implemented);
2. explicit odd-r <-> axial masked topology parity (implemented for edge rectangle);
3. broader rule/profile and boundary/shape vector matrix;
4. only then wire a production adapter into the 3D simulation entry point.
