# ToDo · golhex-3d

Offene Faeden, datiert. Anschluss an das zentrale `OFFENE_THEMEN`-Board.

## Offen

| Datum | Thema | Prio | Status |
|-------|-------|------|--------|
| <YYYY-MM-DD> | Scaffold mit projekt-spezifischem Inhalt fuellen: ~~`inventar/`~~ (2026-11-19); ~~`compliance/`~~ als **Entwurf** (2026-11-19; Vorschlag T1, Ratifizierung = Marco); ~~`messungen/`~~ (2026-11-27: Indikatoren-Register, im Test nachgerechnet) | P0 | erledigt |
| 2026-10-19 | ~~Tool3D-Print-Validator-Score fuer GLB-Export dokumentieren (ROADMAP-#13 DoD)~~ erledigt 2026-11-10 (`docs/PRINT_SCORE.md`) | P1 | erledigt |
| 2026-10-19 | Geometrie-Fehlerzerlegung PR #24 (areaRelError + radiale Envelope) — Mesh-Metriken wiederverwenden | P1 | offen |
| 2026-10-19 | `oracle`-Job als Required Check (Owner-Gate, Ruleset protect-main) | P1 | Marco |
| 2026-10-19 | ~~Geometrische Selbstdurchdringung im Mesh-Gate~~ erledigt 2026-10-30 (`src/mesh/self-intersection.ts`, exakt; Surface-Nets-Befund behoben) | P2 | erledigt |
| 2026-10-30 | Beweisbar schnittfreie Extraktion fuer beliebige Felder (Vertices mehrerer Komponenten derselben Zelle); Literatur: Schaefer/Ju/Warren | P3 | offen |
| 2026-10-30 | ~~ROADMAP-#6 `InstancedMesh`-Datenvertrag + Web Worker fuer den Tick-Loop~~ erledigt 2026-11-09 (`src/object/instances.ts`, `src/worker/`) | P1 | erledigt |
| 2026-11-09 | ~~ROADMAP-#6 Three.js-Renderer auf den Instanz-Vertrag setzen (offline, Drag/Zoom/Reset)~~ erledigt 2026-11-10 (`docs/VIEWER.md`) | P1 | erledigt |
| 2026-11-10 | Viewer sichten: `build/viewer/golhex-3d-viewer.html` bzw. `evidence/view/*.png` (Screenshot-Gate: Farben, Licht, Blickwinkel, CVD) | P1 | Marco (Optik) |
| 2026-11-10 | Viewer in Firefox/Safari und auf echtem Touch-Geraet/GPU pruefen (belegt: Chromium/SwiftShader inkl. emuliertem Telefon) | P2 | offen |
| 2026-11-10 | ~~Viewer-HTML in `0 Htmls und develop links/` ablegen (007acc2-Regel 5)~~ erledigt 2026-11-10: `GolHex 3D/GolHex3D_Viewer_InstancedMesh_2026-11-10_790a0f41.html`, sha256 `790a0f41…edaec` = Pin | P2 | erledigt |
| 2026-11-10 | Viewer manuell mit Screenreader (NVDA/VoiceOver) pruefen; axe deckt nur automatisierbare Regeln ab | P3 | offen |
| 2026-10-30 | ROADMAP-#5 DoD-Referenz von golhex-v29 auf HexGol (#21) ratifizieren | P1 | Marco |
| 2026-10-30 | Issue #22 Profilmatrix: ~~zweites Totalistikprofil~~, ~~Torus~~ (2026-11-10, `docs/HEXGOL_PLANAR_PARITY_V2.md`); INT, Farben/Modifier offen | P1 | teilweise |
| 2026-11-10 | ~~HexGol-Produzenten-Patch als PR in HexGol einbringen, danach Pin -> Merge-Commit~~ erledigt 2026-11-11: HexGol #222, Pin `cc49444` | P1 | erledigt |
| 2026-10-30 | ~~Tool3D-Print-Validator-Score auch fuer das L1-Saeulen-GLB~~ erledigt 2026-11-10: `mesh_ok` + `printability_ok` PASS in allen 4 Profilen (5 mm/Einheit) | P1 | erledigt |
| 2026-11-10 | Druckmassstab und Orientierung festlegen (Score nutzt 5 mm/Einheit, Lage wie exportiert); fuer Kugel/Torus bei FDM/SLA Stuetzen oder `orientation_optimize` | P2 | Marco |
| 2026-11-10 | Vollbild/Lebenszyklus/Safe-Area auf echtem iPhone/Android pruefen (headless: Vollbild + CDP-Insets echt, `visibilitychange` simuliert; iPhone-Safari hat kein Element-Vollbild, Knopf dort verborgen) | P2 | offen |
| 2026-11-03 | ~~ROADMAP-#10 Event-Sourcing + A/B-Replay (Backend, FVM)~~ erledigt (`docs/EVENT_REPLAY.md`) | P1 | erledigt |
| 2026-11-03 | ROADMAP-#10 Differenzfeld-Ansicht: SVG `evidence/replay/diff-a-vs-b.svg` sichten (Screenshot-Gate) | P2 | Marco (Optik) |
| 2026-11-03 | ~~Rundungszuschlag A/B per exakter Arithmetik ersetzen~~ erledigt (exaktes Zertifikat, `src/replay/fvm-certificate.ts`) | P3 | erledigt |
| 2026-11-03 | Budget-Herleitung `32 u M_i + (16 + 8 s)·2^-1074` maschinell pruefen (z.B. FloVer/Coq); Codex fand einen uebersehenen Pfad | P2 | offen |
| 2026-11-03 | Differenzfeld-SVG mit CVD-Simulation pruefen (Optik = Marco) | P3 | Marco |
| 2026-11-19 | ~~ROADMAP-#9 Wasser: planare Paritaet + geschichtete 3D-Erweiterung~~ erledigt als opt-in-Adapter (`docs/WATER.md`) | P1 | erledigt |
| 2026-11-19 | ~~ADR-005 ratifizieren: Wasser mit Schwerkraft im Blatt (2D-Schnitt bitgleich) statt entlang der Saeulenachse~~ erledigt 2026-12-01: ADR-005 ACCEPTED (Marco, Vero-Log E1201b-06, PR #46). Offen bleiben Blickrichtung im Viewer und Promotion ueber opt-in hinaus | P1 | Marco (Blickrichtung) |
| 2026-11-19 | ~~Wasser-Produzenten-Patch in HexGol anwenden~~ ersetzt 2026-11-21 (Vertrag A): kanonisch ist HexGol #227 `golhex-planar-water-golden-v1`, eigener Vertrag und Patch entfernt | P2 | erledigt |
| 2026-11-21 | ~~Nach Merge von HexGol #227: `contracts/golhex-planar-water-golden-v1.pin.json` (`source.commit`) und `HEXGOL_WATER_COMMIT` im CI auf den Merge-Commit setzen~~ erledigt 2026-11-21: Pin `420c7e0` | P2 | erledigt |
| 2026-11-19 | ~~Wasser im Viewer/Worker anbinden (Tick-Protokoll, Fuellstand -> Hoehe/Farbe)~~ erledigt 2026-11-27 als opt-in-Modus "Wasser" der spielbaren Datei v0.2.0 (`docs/WATER.md`); auf Marcos Auftrag vor der ADR-005-Ratifizierung gebaut (ADR-005 seit 2026-12-01 ACCEPTED) | P2 | erledigt |
| 2026-11-27 | Wasser-Modus sichten: `build/game/golhex-3d-v0.2.0.html` bzw. `evidence/game/game-water*.png` (Blickrichtung aufrechtes Blatt, Fuellstand-Darstellung, Farben, CVD) | P1 | Marco (Optik) |
| 2026-11-27 | ~~`golhex-3d-v0.2.0.html` in `0 Htmls und develop links/GolHex 3D/` ablegen (007acc2-Regel 5)~~ erledigt 2026-11-27: `GolHex 3D/golhex-3d-v0.2.0.html`, 669404 Bytes, sha256 `b62b0ffb…457e0` (Build mit three 0.186.1, bleibt unveraendert liegen). **2026-11-30 neu gepinnt** mit three 0.187.0: 672732 Bytes, sha256 `03ce317e…c2114` = Pin `evidence/game/game-build.json`, daneben abgelegt als `golhex-3d-v0.2.0_three0.187_03ce317e.html` (Ablage ist keine Freigabe) | P2 | erledigt |
| 2026-11-27 | Cross-Family-Review des Wasser-Modus ueber 007acc2 (bisher: eigene Gates und eine unabhaengige Zweitlesung derselben Familie) | P2 | offen |
| 2026-11-27 | Wasser-Modus auf echtem Touch-Geraet und in Firefox/Safari pruefen (belegt: Chromium/SwiftShader inkl. emuliertem Telefon) | P2 | offen |
| 2026-11-27 | ~~Browser-Gate im CI (heute lokal: `npm run verify:game`)~~ erledigt 2026-11-30: CI-Job `browser` (aus #47) faehrt das Spiel-Gate inkl. W1-W12, WN1 und vergleicht die committete Evidenz | P3 | erledigt |
| 2026-11-19 | float32-Rundungsbudget des Wasserschritts und Erhalt von `[0, 1]` maschinell pruefen (heute hergeleitet bzw. gemessen). 2026-12-17: adversariale Suche ergaenzt (`tools/water-budget-adversary.mjs`, CI `test`; 0 ausserhalb, schlechtester Fall 44,4 % auf 3x1, `docs/WATER.md`); Beweis (z.B. Gappa/FloVer/Coq) weiter offen | P3 | offen (Beweis) |
| 2026-11-19 | z-Schwerkraft-Wasser (R02/R03-Forschung, 007acc2): eigener Vertrag, Status `NOT_EQUIVALENT` zur 2D-Engine, Physikmodell benennen | P3 | offen |
| 2026-11-19 | R03-Archiv-/Viewer-Pruefwerkzeuge (007acc2 `05_REVIEW_BUNDLE`) im echten Repo bewerten; Buendel-Bytes waren in der Cloud-Sitzung nicht uebertragbar | P3 | offen |
| 2026-11-27 | ~~Browser-Gates (Viewer, Spiel, Worker) nur lokal~~ erledigt 2026-11-27: CI-Job `browser`; `game-check.mjs` vergleicht jetzt die committete Evidenz (war blind, Evidenz beschrieb noch v0.1.0) | P1 | erledigt |
| 2026-11-27 | ~~Dependabot #44/#48 (three 0.187, playwright 1.65.1, axe 4.14.1, @types) rot wegen Build-Pin-Drift~~ erledigt 2026-11-30: Bump mit Re-Pin Viewer/Spiel und neu geschriebener Browser-Evidenz (Diff nur Hashes, CSP-Skript-Hash, axe-Version, Browser-Angabe); dabei G15-Warte-Wettlauf behoben. #48 nach Merge schliessen. Folge fuer #46 erledigt 2026-11-30: Spiel-Build v0.2.0 mit three 0.187 neu gepinnt, Evidenz neu geschrieben (Diff nur Hashes, Groesse, axe-/Browser-Angabe), `waitWater` pollt im Intervall | P2 | erledigt |
| 2026-11-27 | ~~Spiel-Gate G7 sporadisch rot im CI~~ geklaert 2026-11-27: Diagnose (Run 46081858277) zeigte Zelle umgeschaltet und angesagt, aber `waitForFunction` (Standard: rAF-Polling) wertete nie aus; Chrome Headless Shell liefert zeitweise keine Frames. Spiel-Gate pollt jetzt im 50-ms-Intervall. Viewer-Gate 2026-11-30 ebenso umgestellt; Waechter `tests/gate-polling.test.ts` | P1 | erledigt |
| 2026-11-30 | CHANGELOG `[Unreleased]` traegt Altlast doppelte Abschnitte (`### Fixed`/`### Changed` mehrfach) und keine Versionsabschnitte seit v0.1.0; beim naechsten Release-Schnitt (nach #46) nach Keep a Changelog 1.1 ordnen | P3 | offen |
| 2026-11-30 | Spiel-Gate G5 (erster Touch-Tipp auf der frischen Telefon-Seite) im CI einmal rot (Run 46484196565, Chrome Headless Shell 159), naechster Lauf gruen, lokal (Chromium 158) nie. Ausgeschlossen: Tipp-Punkt (identisch zu lokal), Layout-Aenderung vor dem Tipp (gemessen: keine), Kamera (synchron gesetzt). Der spaetere Wasser-Tipp derselben Seite (W9) ging. Offene Vermutung: Touch-Zustellung des Browsers haengt am ersten praesentierten Frame (gleiche Frame-Armut wie bei G7). G5 meldet seit `d8581c6` Eingabe-Ereignisse, Ansage, Zustand und spaetes Umschalten. Beim naechsten Ausfall auswerten, nicht wegwiederholen | P1 | offen |
| 2026-12-17 | ~~Reaudit R2: Differential-Detektion 5/10 (Zufallsseeds), Quote pinnen~~ erledigt 2026-12-21: konstruktive Zeugen je geordnetem Regelpaar, 480/480 bei Tick 1 als Gate im Job `producer` (`docs/HEXGOL_PLANAR_PARITY_V2.md`, NR `detektionskontrolle-aus-zufallsseeds`) | P2 | erledigt |
| 2026-12-17 | ~~Reaudit R2: Schwelle `mesh.fuzz.negative-control` (>= 1 bei 245) im Kontext pruefen~~ erledigt 2026-12-21: an den Unit-Test angeglichen (>= 51; 241/245 bei zwei Seeds), `messungen/README.md` | P3 | erledigt |
| 2026-12-21 | three 0.188.0 erschienen (npm, 2026-12-21). Nicht sofort bumpen: Dependabot-Cooldown 7 Tage, Vorschlag ab 2026-12-28 erwarten; dann wie #44/#48 Viewer/Spiel neu pinnen, Browser-Evidenz neu schreiben (Diff nur Hashes/Groesse/Versionen), Changelog pruefen | P3 | offen |
| 2026-12-21 | `producer-drift` als Required Check in `protect-main` aufnehmen (heute Pflicht: test, producer, oracle, browser); der Job traegt seit #58 die Drift-Aussage und seit #60 die Zeugen-Gates | P2 | Marco (Einstellung) |
| 2026-11-27 | Mutationsproben ins CI: ~~`water-mutation-probe.mjs`~~ 2026-11-30 im Job `producer` (mit Produzenten-Gate, ~2 min); ~~`water-game-mutation-probe.mjs`~~ 2026-11-30 im Job `test` (61 Mutanten, ~1-2 min); ~~`game-app-mutation-probe.mjs`~~ 2026-12-21 naechtlich (`.github/workflows/nightly.yml`, 03:23 UTC + manuell); lokal vorher gemessen: Baseline gruen, 15/15 gefangen | P3 | erledigt |

<Erledigtes nach `archiv/` verschieben oder abhaken.>
