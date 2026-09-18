# HexGol planar parity contract

Vendored producer fixture: `contracts/golhex-planar-golden-v1.json`

- producer repo: `marcohost33-maker/HexGol`
- producer schema: `golhex-planar-golden-v1`
- source engine commit: `15a1be0396ac72f754d8804220bb3f25d7b4a1c1`
- source engine blob: `631c07d4713922ad0f433ba408e36609dc148517`
- fixture SHA-256: `7ce339095d7507b4c413dbacc7b7f6a23eb9636e636ae40d2016e93ddc07f974`

## What this proves

`src/engines/hexgol-planar.ts` reproduces every committed HexGol checkpoint for the bounded
v1 profile: odd-r edge topology supplied by the producer, H:B2/S34, single living colour,
A1-A5/System/adiabatic modifiers off, full `col/age/ghost` state plus births/deaths.

## What this does not prove

- The current 3D axial-coordinate neighbourhood is not yet asserted equivalent to HexGol's odd-r
  rectangular topology. v1 intentionally consumes the producer's explicit neighbour table so
  transition parity and coordinate-adapter parity are separate falsifiable gates.
- No parity claim for INT, Watzlawick, torus, shapes, colour mixing, rval, water, HQST or 3D.
- `src/core/simulation.ts::step()` remains a PLACEHOLDER and is not replaced by this PR.

## Promotion path

1. v1 transition parity (this contract);
2. explicit odd-r <-> axial coordinate/topology parity vectors;
3. broader rule/profile vector matrix;
4. only then wire a production adapter into the 3D simulation entry point.
