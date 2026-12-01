# Inventar · golhex-3d

Bestands- / Content-Uebersicht dieses Repos (`ENG-06`). Stand 2026-11-27. "Reifegrad" beschreibt den
Zustand im Repo (Tests, Evidenz), nicht eine Freigabe: Promotion und Merge entscheidet Marco.

## Komponenten

| Pfad | Zweck | Reifegrad | Beleg |
|------|-------|-----------|-------|
| `src/hex/` | Hex-Geometrie: axial q,r + z, Index, Nachbarn 6+2 | getestet | `tests/grid.test.ts` |
| `src/core/simulation.ts` | Zustands-Kern, `step()` = **PLACEHOLDER** bis Paritaets-Gate ROADMAP-#5 | Geruest | `tests/core.test.ts` |
| `src/core/fvm*.ts` | 3D-FVM-Diffusion, exaktes CFL-Praedikat, paarige Fluesse | getestet, V&V | `docs/FVM_operator.md`, `docs/FVM_neumann_VV.md` |
| `src/audit/` | Exakte binary64-Audits (Masse, Energie, Trajektorie) | getestet | `tests/fvm-exact-audit.test.ts` |
| `src/engines/hexgol-planar.ts`, `hexgol-topology.ts` | HexGol-Paritaetsadapter (CA), Profilmatrix, odd-r-Topologie | opt-in-Adapter | `docs/HEXGOL_PLANAR_PARITY_V1.md`, `_V2.md` |
| `src/engines/hexgol-water.ts`, `water-evidence*.ts` | HexGol-Wasser planar + geschichtete 3D-Erweiterung, Masse-Audit | opt-in-Adapter | `docs/WATER.md`, `evidence/water/` |
| `src/fields/` | Zahlenfeld `v2(3n+1)`, BigInt-exakt | getestet | `docs/L1_FIELD_OBJECT.md` |
| `src/object/` | Hoehenfeld -> Saeulen-Netz, `InstancedMesh`-Datenvertrag | getestet | `docs/L1_FIELD_OBJECT.md`, `evidence/object/` |
| `src/worker/` | Tick-Engine (FVM), CA-Engine, Wasser-Engine, Web-Worker-Protokolle und Router | getestet | `tests/tick-worker.test.ts`, `tests/ca-engine.test.ts`, `tests/water-engine.test.ts` |
| `src/mesh/` | Surface Nets, Manifold- und Selbstschnitt-Gate, GLB | getestet | `docs/SURFACE_NETS.md`, `evidence/mesh/` |
| `src/replay/` | Event-Log, A/B-Replay, Kontraktions-Zertifikat | getestet | `docs/EVENT_REPLAY.md`, `evidence/replay/` |
| `src/validation/` | Regel-Validierung, begrenztes Orakel, Fourier-Symbol | Shadow-Gate | `docs/ADR/ADR-004-rule-validation-semantics.md` |
| `src/view/`, `viewer/` | Differenzfeld-SVG, Three.js-Renderer (Offline-Einzeldatei) | getestet, Sicht-Gate offen | `docs/VIEWER.md`, `evidence/view/` |
| `src/view/ca-frame.ts`, `water-frame.ts`, `game-input.ts`, `game/` | Spielbare Offline-Einzeldatei: Modi Spiel (HexGol-Regeln), Wasser (HexGol-Wasserregel, geschichtet), Diffusion | getestet, Browser-Gate, Sicht-Gate offen | `docs/VIEWER.md`, `docs/WATER.md`, `evidence/game/` |
| `contracts/` | Produzenten-Vektoren (planar v1, v2, Wasser v1) und Generatoren | gepinnt (sha256) | CI-Job `producer` |
| `tools/` | Viewer- und Spiel-Build, Browser-Gates, Differentialtests, Mutationsproben, Print-Export | Werkzeug | je Kopfkommentar |
| `research/` | numpy-Neumann-Orakel, Tool3D-Print-Score | Werkzeug | CI-Job `oracle`, `docs/PRINT_SCORE.md` |
| `evidence/` | Maschinell erzeugte, im Test oder CI nachgerechnete Evidenz | gepinnt | `npm run evidence:*:check` |
| `docs/` | Charter, Non-Goals, ADR-001..005, Roadmap, Fach-Dokus | gepflegt | `README.md` |
| `pr_nr/` | Positiv-/Negativ-Results | gepflegt | `pr_nr/README.md` |
| `compliance/` | Threat-Model, Daten-Klassifikation, Audit | **Entwurf, nicht ratifiziert** | `todo/README.md` |
| `messungen/` | Indikatoren-Register ueber die Evidenz (26 Indikatoren, Abdeckung aller Evidenz-JSON) | getestet | `tests/messungen.test.ts` |
| `007acc/`, `archiv/` | Cross-Family-Kommunikation, Archiv | leer | - |

Pflegen bei jeder Struktur-Aenderung.
