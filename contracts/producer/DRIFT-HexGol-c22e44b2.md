# Producer drift record: HexGol c22e44b2 against the contract pins cc49444 / 420c7e0

Reaudit R2 gate P0 "Producer-Drift": explicit diff, new vectors only if the behaviour in a
supported profile changed; the A1 mask fix must not be extrapolated unchecked.

| | commit | `src/lib/sim-engine.js` blob |
|---|---|---|
| v1/v2/v3 contract pin (`HEXGOL_COMMIT`) | `cc4944449ada8ad1d5ae33cdb0c9a7a0fbe2332d` | `631c07d4713922ad0f433ba408e36609dc148517` |
| water contract pin (`HEXGOL_WATER_COMMIT`) | `420c7e0ea8a29df7e5f7e8ec0c198d3676b7af0c` | `631c07d4713922ad0f433ba408e36609dc148517` |
| producer under audit (`HEXGOL_DRIFT_COMMIT`) | `c22e44b2704af2ac7e78c3dc717fe906d07ef69e` (v33.5.0, 08.12.2026) | `d34e0cd28c737d71bb8d8a31ababec42dfe08dbd` |

`sim-core.js` and `hex-geom.js` are unchanged (the v3 profiles record their blobs and reproduce).
The later HexGol main `8948701` differs from `c22e44b2` only in `README.md`.

## Explicit engine diff (`git diff cc49444 c22e44b2 -- src/lib/sim-engine.js`, 31 lines)

Two commits: HexGol #229 (`3bf3746`) and #234 (`cd23544`).

| hunk | change | gated by | reached by a contract profile? |
|---|---|---|---|
| `hexClass2` | direction bits mapped through `UMLAUF = [0,1,5,2,4,3]` (o/m/p by real angle) | `isINT` (only `INT_META`) | no: contracts use `RMETA` (totalistic) |
| neighbour loop | an A4 ghost sets its direction bit in `mask` | `a4` | no: `a4: false` |
| `needMax` loop | also sums `nCol`; `maxN` value unchanged | `needMax` | value-neutral |
| A5 `sym` | threshold on the total count plus gates `K <= S` (survival), `S > K` (birth) | `A5 === "sym"` | no: `a5: "off"` |
| A1 | spontaneous births respect `dmask` and are counted in `births` | `a1` | no: `a1: false` |

Every behavioural hunk sits behind a modifier that all contract profiles switch off
(`MODIFIERS_OFF`, single-colour, `RMETA`); the water rule `stepWater` is not touched.

## Evidence (re-run by the CI job `producer-drift`)

- v1 producer re-run at `c22e44b2`: byte-identical to `contracts/golhex-planar-golden-v1.json`.
- v2: HexGol's fixtures equal the vendored ones; HexGol's own generator (with `assertProvenance`)
  reports `reproduced-after-engine-change` and `--check` reproduces both profiles.
- v3: `generate-planar-golden-v3.mjs --check` reproduces all 32 profiles and the index
  (`provenance: reproduced-after-engine-change`).
- Differential consumer vs producer: 10800 trajectories, 0 mismatches, 354 tables, 0 table mismatches.
- Water: HexGol's water fixtures equal the vendored ones, its generator `--check` reproduces both,
  the water differential reports 480 trajectories / 120 slice runs, 0 mismatches, 10/10 detection.
- Negative controls (local, 2026-12-17): engine copies with `stepWater` diff factor `0.25 -> 0.2500001`
  and with the (unconditional) birth counter `births += 2` are refused (water: "water profiles changed";
  v3: `DRIFTED (33)` ... "create v4 instead of refreshing v3"). Writing v3 from a non-pinned blob is refused.

## Verdict

No new vectors: the supported profiles (16 totalistic rules x edge/torus, single colour, no modifiers;
water edge/torus) behave identically at `d34e0cd`. Not covered and NOT extrapolated: INT, A1, A4, A5
and colour modes. Their parity needs modifier profiles in a new contract version (v4), produced from
the changed engine; that is the open P1 gate "Parity INT/colours/modifiers".
