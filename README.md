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
Stand 2026-11-27 (Details `docs/ROADMAP.md`, offene Faeden `todo/README.md`):

- **M0** abgeschlossen (Charter, Non-Goals, ADR-001..004, FVM-Operator, Roadmap).
- **M1:** Paritaetsvertrag HexGol Golden Vector v1 (ROADMAP-#5 Phase 1/2, `docs/HEXGOL_PLANAR_PARITY_V1.md`);
  Zahlenfeld `v2(3n+1)` (ROADMAP-#7) und Hoehenfeld -> geschlossenes Saeulen-Netz (ROADMAP-#6 Backend,
  `docs/L1_FIELD_OBJECT.md`); Viewer-Datenvertrag (`InstancedMesh`) + Web-Worker-Tick-Loop (ROADMAP-#6) und der
  **Three.js-Renderer** als Offline-Einzeldatei mit reiner Hash-CSP (ROADMAP-#4/#6, `docs/VIEWER.md`). `step()` bleibt **PLACEHOLDER**, bis das Paritaets-Gate von ROADMAP-#5
  ueber die Profilmatrix (Issue #22) besteht — ROADMAP-#5 ist eine ROADMAP-Nummer, **keine**
  GitHub-Issue-Nummer. Offen: Sicht-Gate des Viewers (Optik = Marco).
- **M2 (#8):** FVM mit exaktem CFL-/Maximumprinzip-Praedikat, exakten binary64-Masse-/Energie-Audits,
  Isotropie- und Neumann-Rand-V&V (`docs/FVM_operator.md`, `docs/FVM_neumann_VV.md`).
- **M2 (ROADMAP-#9):** Wasser als opt-in-Adapter: HexGol-`stepWater` bitgleich nachgebaut (Produzenten-Vektoren +
  Differentialtest im CI), geschichtete 3D-Erweiterung mit bitgleichem 2D-Schnitt und exaktem
  Masse-Audit gegen ein float32-Rundungsbudget (`docs/WATER.md`, Modellwahl `docs/ADR/ADR-005-wasser-modellwahl.md`).
  Seit 2026-11-27 als Modus "Wasser" in der spielbaren Datei v0.2.0 (Worker-Engine, aufrechtes Hexfeld mit
  Schichten als Tiefe, Masse-Audit in jedem Schritt; opt-in, ADR-005 bleibt PROPOSED). Kein Hydrodynamik-Claim;
  getrennt vom Repo `wasser-matrix` (IAPWS-95), siehe `docs/WATER.md` "Abgrenzung".
- **M2 (#10):** Event-Sourcing + A/B-Replay der FVM: kanonischer Event-Log, Hash je Checkpoint,
  erster divergenter Checkpoint, Differenzfeld-Ansicht (SVG), Labels; exaktes Kontraktions-Zertifikat (`docs/EVENT_REPLAY.md`).
- **M3 (#11-#13):** Surface Nets auf dem Prismen-Dual, kombinatorisches Manifold-Gate, exaktes
  geometrisches Selbstschnitt-Gate, GLB-Export mit Khronos-Validator im CI (`docs/SURFACE_NETS.md`).
- **CI:** Job `test` (Typecheck inkl. Viewer ohne Node-Typen, alle Tests, Exact-Orakel `--check`,
  bytegleicher Viewer-Nachbau), Job `producer` (HexGol-Golden-Vectors v1/v2 am Pin nachgerechnet) und Job `oracle`
  (numpy-Neumann-Orakel `--check`) sowie Job `browser` (Viewer-, Spiel- und Worker-Gate in Chromium, Evidenz im
  Pruefmodus nachgerechnet). Indikatoren-Register: `messungen/README.md`. Repo-Audit: `docs/REVIEW_2026-07-11.md`.
  Kanon: `LANDKARTE_VEROSYSTEM_REPOS_v0.1.md` (v0.2).

## Build / Test
`npm ci --ignore-scripts && npm run ci` (Typecheck + alle Tests). Mesh-Evidenz neu erzeugen:
`npm run evidence:mesh`, Drift pruefen: `npm run evidence:mesh:check`. L1-Objekt-Evidenz
(Zahlenfeld -> Hexsaeulen -> GLB): `npm run evidence:object` / `npm run evidence:object:check`. A/B-Replay-Evidenz: `npm run evidence:replay` /
`npm run evidence:replay:check`. Instanz-/Tick-Evidenz (Viewer-Datenvertrag): `npm run evidence:instances` /
`npm run evidence:instances:check`. Wasser-Evidenz (Masse-Audit): `npm run evidence:water` /
`npm run evidence:water:check`. Browser-Worker-Gate (lokal, braucht Chromium fuer das gepinnte Playwright):
`npm run verify:browser-worker`. Ohne Download des gepinnten Browsers (z.B. Cloud-Sitzung): `GOLHEX_CHROMIUM=/pfad/zu/chrome`
setzt fuer die drei Browser-Gates ein anderes Chromium; das CI laesst es leer. Viewer (Offline-Einzeldatei): `npm run build:viewer`, oeffnen
`build/viewer/golhex-3d-viewer.html`; Browser-Gate `npm run verify:viewer`. Druck-Score (Tool3D-Print,
lokal, gepinnt): `npm run export:print`, dann `research/tool3d_print_score.py` (`docs/PRINT_SCORE.md`).

## Doku-Einstieg (`docs/`)
- `CHARTER.md` — Zweck, Engine-Wiederverwendung, Renderer-Trennung, Leiter L0-L6.
- `non-goals.md` — Scope-Schutzmauer (keine Menschen/MRT/Scan/Medizin).
- `ADR/ADR-001-reproduzierbarkeit.md` — R1/R2/R3 + Provenienz + Gate-Stufung.
- `ADR/ADR-002-prismen-saeulen.md` — Prismen-Säulen (8 Nachbarn) statt HCP.
- `ADR/ADR-003-sprache-und-bake.md` — TS-only L0-L1 / WASM ab L2; Surface Nets + Manifold-Gate.
- `FVM_operator.md` — verifizierter 3D-FVM-Laplace + Stabilitäts-Assert.
- `SURFACE_NETS.md` — Iso-Flaeche auf dem Prismen-Dual, Manifold-Beweisskizze, Falsifikations-Lineage.
- `L1_FIELD_OBJECT.md` — Zahlenfeld `v2(3n+1)` (ROADMAP-#7) + Hoehenfeld -> geschlossenes Saeulen-Netz (ROADMAP-#6 Backend).
- `HEXGOL_PLANAR_PARITY_V2.md` — Profilmatrix Stufe 1+2 (H:B2/S35 edge, H:B2/S34 Torus), Produzenten-Patch, CI-Nachbau (Issue #22).
- `WATER.md` — HexGol-Wasser: planare Paritaet, geschichtete 3D-Erweiterung, Schranken, Worker-/Spiel-Anbindung, Abgrenzung zu `wasser-matrix` (ROADMAP-#9).
- `ADR/ADR-005-wasser-modellwahl.md` — Wasser-Modellwahl und Schnittvertrag (PROPOSED).
- `HEXGOL_PLANAR_PARITY_V1.md` — Paritaetsvertrag HexGol Golden Vector v1 (ROADMAP-#5 Phase 1/2).
- `PRINT_SCORE.md` — Tool3D-Print-Validator-Score der GLB-Exporte (ROADMAP-#13 DoD).
- `VIEWER.md` — Three.js-Renderer: ein `InstancedMesh`, Offline-Einzeldatei mit Hash-CSP, Browser-Gates (ROADMAP-#4/#6).
- `EVENT_REPLAY.md` — Event-Log, A/B-Replay, Labels, exaktes Kontraktions-Zertifikat der FVM, Differenzfeld-SVG (ROADMAP-#10).
- `ROADMAP.md` — Milestones M0-M4 / Issues #1-#17.
- `OPEN_DECISIONS.md` — E1/E2/E3 + offene Challenge (WASM-Kern vorziehen?).
- `CONCEPT_golhex-3d_v0.1.md` — Konzept-Basis (v0.2 arbeitet cwzl-Analyse ein).
