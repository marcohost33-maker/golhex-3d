# golhex-3d  ·  `ENG-06`  ·  domain:`hex`

GolHex 3D: Objekte auf/aus dem Hexfeld berechnen (reduziert startend, progressiv komplexer) mit den golhex-Engines (CA/rval/HQST).

**Teil des Nigin/Vero-Engine-Systems.** Navigation über die Wissenskarte
`MATRIX_REPOS.md` (Vero-SoT) ↔ Repo-Code `ENG-06` ↔ `00_landkarte/`.

## Ordner = Prozess
Jeder Ordner ist ein Prozess mit eigener Betriebsfrage (wie arbeiten / messen /
auditieren / verbessern). Siehe `00_landkarte/README.md`.

| Ordner | Prozess |
|---|---|
| 00_landkarte/ | Code, Zweck, Verwandte, Rückverweis zur Matrix |
| docs/ | charter, konzept, ziele, non-goals, RFC/ADR, roadmap, runbook |
| contracts/ | WIT/JSON-Schemas, Kompat-Matrix (Motoren) |
| src/ | Kern-Code |
| evidence/ | Ledger, Provenienz, Freshness |
| tests/ | Testsuiten, Golden Vectors, Benchmarks |
| messungen/ | Metriken, Indikatoren, Kalibrierung |
| research/ | Recherche, Ideen, Wissenstransfer, Formelbuch-Anschluss |
| compliance/ | Datenschutz/Recht, Threat-Model, Audit |
| pr_nr/ | Positiv-/Negativ-Results |
| inventar/ | Inhaltsverzeichnis, Datei-Inventar |
| 007acc/ | Cross-Family-Kommunikation |
| todo/ | offene Fäden (datiert + Owner) |
| .github/ | CI (coworkerz-ci), dependabot, branch-protection, CODEOWNERS |

## Speicher-Orte
- **GitHub** = Release/Kollaboration/Härtung (Code-Wahrheit).
- **Lokal** `C:/Users/marco/dev/golhex-3d/` = Arbeitsklon.
- **Google Drive** `G:/Meine Ablage/Vero/` = kanonische Wissens-/Evidenz-Ablage (Rückverweis).

## Status
**M1 in Arbeit** (M0 Fundament abgeschlossen). Deterministischer 3D-Hex-Kern (`src/hex/`,
`src/core/`) mit Golden-Hash-Tests und CI liegt auf `main`; `step()` ist als **PLACEHOLDER**
gekennzeichnet, bis das Paritäts-Gate gegen golhex-v29 besteht (ROADMAP M1, Ticket
ROADMAP-#5 in `docs/ROADMAP.md` — eine ROADMAP-Nummer, **keine** GitHub-Issue-Nummer).
Fundament-Docs (Charter, Non-Goals, ADR-001..003, verifizierter FVM-Operator, Roadmap,
offene Entscheide) liegen in `docs/`. Fleet-Härtung läuft: CI aktiv; Dependabot + CI-Pinning
in PR #6, FVM-Diffusionskernel (L2-Vorgriff) in PR #7. Repo-Audit: `docs/REVIEW_2026-07-11.md`.
Kanon: `LANDKARTE_VEROSYSTEM_REPOS_v0.1.md` (v0.2).
L3-Bake (ROADMAP-#11..#13) ist auf `main` gemergt (PR #26, `a83ed7f`): Surface Nets auf dem
Hexprismen-Dual + Manifold-Gate + GLB-Export (`src/mesh/`, `docs/SURFACE_NETS.md`).

## Build / Test
`npm ci --ignore-scripts && npm run ci` (Typecheck + alle Tests). Mesh-Evidenz neu erzeugen:
`npm run evidence:mesh`, Drift pruefen: `npm run evidence:mesh:check`. L1-Objekt-Evidenz
(Zahlenfeld -> Hexsaeulen -> GLB): `npm run evidence:object` / `npm run evidence:object:check`.

## Doku-Einstieg (`docs/`)
- `CHARTER.md` — Zweck, Engine-Wiederverwendung, Renderer-Trennung, Leiter L0-L6.
- `non-goals.md` — Scope-Schutzmauer (keine Menschen/MRT/Scan/Medizin).
- `ADR/ADR-001-reproduzierbarkeit.md` — R1/R2/R3 + Provenienz + Gate-Stufung.
- `ADR/ADR-002-prismen-saeulen.md` — Prismen-Säulen (8 Nachbarn) statt HCP.
- `ADR/ADR-003-sprache-und-bake.md` — TS-only L0-L1 / WASM ab L2; Surface Nets + Manifold-Gate.
- `FVM_operator.md` — verifizierter 3D-FVM-Laplace + Stabilitäts-Assert.
- `SURFACE_NETS.md` — Iso-Flaeche auf dem Prismen-Dual, Manifold-Beweisskizze, Falsifikations-Lineage.
- `L1_FIELD_OBJECT.md` — Zahlenfeld `v2(3n+1)` (ROADMAP-#7) + Hoehenfeld -> geschlossenes Saeulen-Netz (ROADMAP-#6 Backend).
- `HEXGOL_PLANAR_PARITY_V1.md` — Paritaetsvertrag HexGol Golden Vector v1 (ROADMAP-#5 Phase 1/2).
- `ROADMAP.md` — Milestones M0-M4 / Issues #1-#17.
- `OPEN_DECISIONS.md` — E1/E2/E3 + offene Challenge (WASM-Kern vorziehen?).
- `CONCEPT_golhex-3d_v0.1.md` — Konzept-Basis (v0.2 arbeitet cwzl-Analyse ein).
