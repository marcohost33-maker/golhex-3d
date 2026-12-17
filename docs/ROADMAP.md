# ROADMAP — golhex-3d (`ENG-06`)

Status: **M1 aktiv** (M0 abgeschlossen; M2-#8 und M3-#11..#13 weitgehend umgesetzt, siehe je Ticket) · Stand 2026-11-27 · Basis: cwzl-Analyse Roadmap v0.1 (advisory), CONCEPT v0.1
Jeder Milestone hat ein Merge-Gate (Tests + Paritaet + Erhaltung), kein Self-Cert.

> **Nummerierungs-Hinweis:** `#1-#17` sind ROADMAP-Ticket-Nummern, KEINE GitHub-Issue-Nummern.
> GitHub vergibt Issue-/PR-Nummern fortlaufend gemischt (z.B. ist GitHub-PR #5 nicht ROADMAP-#5).
> Referenzen auf diese Liste immer als "ROADMAP-#n" schreiben; GitHub-Issues verlinken die
> ROADMAP-Nummer im Titel.

## Milestone M0 — Fundament

- **#1 Repo-Haertung + Fundament-Docs.** CI-Workflow (lint+test), Dependabot, Branch-Protection,
  `00_landkarte/` + `docs/CHARTER.md` + `docs/non-goals.md` (Scope-Schutzmauer G6).
  DoD: CI gruen auf leerem Geruest.
- **#2 CONCEPT v0.2 + ADRs.** cwzl-Analyse einarbeiten (F1/F6-Korrekturen ins CONCEPT);
  ADR-001 (Reproduzierbarkeit R1-R3), ADR-002 (Prismen-Saeulen statt HCP),
  ADR-003 (Sprache/Bake), `FVM_operator.md`. DoD: v0.2 im Repo + Drive-Spiegel.
- **#3 Hex-Geometrie-Port.** `src/hex/` aus HexGol `hex-geom.js` portieren: axial q,r + z-Ebene,
  1D-Offset-Index `I(q,r,z)=z*W*H+r*W+q`, Nachbar-Iteratoren 6+2. DoD: Unit-Tests
  Nachbarschaft/Index, Roundtrip axial<->kartesisch.

## Milestone M1 — L0/L1 (reduzierter Start)

- **#4 L0 Hex-Prisma-Viewer.** Eine Zelle -> extrudiertes Prisma, Three.js offline (Viewer-Muster
  von Nigin-3D: Drag/Zoom/Reset, Zurueck+Schliessen). DoD: Screenshot-Gate = Marco (Optik = Marco).
  - **Umgesetzt (2026-11-10, `docs/VIEWER.md`) zusammen mit dem #6-Renderer:** Offline-Einzeldatei
    (`npm run build:viewer`), Drag/Zoom/Reset, Zurueck (Tick 0), Schliessen; reine Hash-CSP ohne
    `'unsafe-inline'`; Build bytegleich gepinnt (CI). Browser-Gate G1-G10 + N1, Mutationsprobe 6/6.
    Nachgezogen 2026-11-10 (GPT-6-Adjudikation): Vollbild auf Nutzeraktion, Lebenszyklus (Pause im
    Hintergrund), Safe-Area (G15-G17). **Offen:** nur das Screenshot-Gate (Optik = Marco).
- **#5 Engine-Adapter CA/rval (KEIN Neubau).** `src/engines/` adaptiert die produktive
  HexGol-Logik ueber versionierte Golden-Vector-Vertraege.
  - **Phase 1 auf `main` gemergt (PR #21, `03dba1d`):** `golhex-planar-golden-v1` fuer H:B2/S34,
    odd-r Edge-Topologie, Single-Color/no-modifiers, komplette Checkpoints t=0..5.
    Der Consumer reproduziert `col/age/ghost` + births/deaths bitgleich. Producer-Beleg
    2026-10-30: HexGol #187 gemergt, Pin `15a1be0` auf dem Default-Branch, Engine-Blob
    `631c07d` unveraendert, Generator-Neulauf bytegleich. Modifier-Flags, Age/Colour-Widerspruch
    und Age-Saettigung werden abgelehnt statt ignoriert (Folge-PR).
  - **Phase 2 auf `main` gemergt (PR #21):** odd-r Rechteck wird in ein maskiertes axiales
    Bounding-Gitter eingebettet; Roundtrip + Producer-Nachbartabelle sind bytegleich. Der
    Adapter verlangt die eigene rekonstruierte Tabelle, Transition und Topologie sind damit
    gemeinsam gegatet (nicht mehr isoliert).
  - **Matrix Stufe 1+2 (2026-11-10, `docs/HEXGOL_PLANAR_PARITY_V2.md`):** `H:B2/S35` (Bays) edge 7x8 und
    `H:B2/S34` Box-Torus 6x6, je eigene Produzenten-Vektoren (HexGol-Produktionsengine @ Blob `631c07d`)
    mit Gegenbeispiel, unabhaengiger Torus-Nachbau, CI-Job `producer` rechnet sie bei jedem Lauf nach.
    Produzenten-Patch fuer HexGol liegt bei (Merge = Marco).
  - **Noch offen fuer DoD (Issue #22):** INT-/Color-/Watzlawick-/rval-Profile sowie weitere Shapes. Erst nach diesen Gates den PLACEHOLDER-Einstieg
    `src/core/simulation.ts::step()` ersetzen.
  - **DoD bleibt:** 2D-Feldzustand nach N Schritten **bitgleich** zur gepinnten HexGol-Referenz;
  keine Dynamik-Promotion aus nur einem Teilprofil.
- **#6 L1 Feld -> Objekt.** Belegte Zellen -> `THREE.InstancedMesh`-Prismen; rval-Wert = Hoehe
  (Heightfield); nur Matrizen/Farben pro Tick updaten, kein Mesh-Rebuild. DoD: Determinismus-Test
  (Seed -> identischer Geometrie-Hash, **R3 im Backend**), Web Worker fuer den Tick-Loop.
  - **Backend-Teil umgesetzt (2026-10-30, `docs/L1_FIELD_OBJECT.md`):** Hoehenfeld ->
    ein geschlossenes, orientiertes Hexsaeulen-Netz (`src/object/hex-columns.ts`), unabhaengig
    gegatet (Manifold, Volumen, Komponenten/Geschlecht gegen die Grundflaeche, Fuzz 120),
    R1-Hash gepinnt, GLB per Float32-Preflight; Evidenz `evidence/object/number-field-12x12`
    (Khronos-Validator 0/0/0/0).
  - **Viewer-Datenvertrag + Web-Worker-Tick-Loop umgesetzt (2026-11-09, `docs/L1_FIELD_OBJECT.md`):**
    ein festes `InstancedMesh` (eine Prismen-Geometrie), je Tick nur Matrizen/Farben, kein Rebuild;
    Worker-Protokoll `golhex-tick-protocol-v1` mit Transferables, `recycle` und fail-closed Validierung;
    Worker-Thread bitgleich zum Hauptthread, Instanzen gegen das unabhaengige Saeulen-Netz gegatet,
    Evidenz `evidence/object/instances-number-field-12x12.json`, Mutationsprobe 16/16; Haertung nach
    Selbst-Review (float32-Ausdehnung, atomare Zustellung, Recycle-Besitz, TOCTOU, Anfrage-IDs; 8/8),
    gegen echtes three@0.186.1 und einen echten Chromium-Web-Worker bitgleich gegatet. Dynamik = FVM
    (ROADMAP-#8), nicht CA/rval.
  - **Three.js-Renderer umgesetzt (2026-11-10, `docs/VIEWER.md`):** ein festes `InstancedMesh`,
    `applyFrame` kopiert je Tick nur Matrizen/Farben und rechnet die Bounding-Sphere neu (three
    cacht sie sonst einmalig, Frustum-Culling waere veraltet); Instanzpuffer im Browser bitgleich zur
    Node-Evidenz (Ticks 0..1000); geschlossene enge Startansicht, gueltig fuer alle Ticks
    (Maximumprinzip). Issue #39 F1-F4 behoben. **Offen:** Screenshot-Gate (Optik = Marco).
- **#7 Number-Field (Collatz).** `v_2(3n+1)` exakt (disjunkte Klassen) -> Hoehe/Farbe.
  DoD: Tests gegen direkt berechnete Referenz.
  - **Umgesetzt (2026-10-30):** `src/fields/number-field.ts`, BigInt-exakt (R3). Division,
    `n & -n` und Restklassen-Zugehoerigkeit stimmen erschoepfend fuer n < 2^17 und auf
    ~128-Bit-Zahlen ueberein; Klassendichte `2^-k` exakt ueber volle Perioden; totale
    Stoppzeit gegen Definition + OEIS A006577.

## Milestone M2 — L2 Volumen + konservatives Feld

- **#8 3D-FVM-Diffusion.** `FVM_operator.md` implementieren (c_xy, c_z vorberechnet),
  **Stabilitaets-Assert** `dt <= V/sum_j(A_ij D_ij/d_ij)`. DoD: Erhaltungs-Test (Masse bis 1e-12),
  Konvergenz-Test (dt, dt/2, dt/4), Symmetrie-Test, Isotropie-Regression (Fourier-Symbol-Check).
  **Rand-V&V (Issue #23, 2026-10-07):** Spektrum + Refinement gegen numpy-Orakel als CI-Gate
  (`docs/FVM_neumann_VV.md`, CI-Job `oracle` rechnet die Evidenz nach). Gemessen: z-Rand O(h^2),
  lateraler Zickzack-Rand **O(h)** (modenabhaengig, kein Geometrie-Versatz), Kreis-Maskenrand
  O(h) zum richtigen Grenzwert. Bewiesene Stabilitaet fuer jedes Teilgebiet.
- **#9 rval-Wasser volumetrisch.** Masse-erhaltende Regel auf dem 3D-Gitter. DoD: 2D-Schnitt
  reproduziert die 2D-Engine (Paritaet), 3D-Masse erhalten.
  - **Umgesetzt als opt-in-Adapter (2026-11-19, `docs/WATER.md`, `docs/ADR/ADR-005-wasser-modellwahl.md`):**
    eigener Konsument der HexGol-Wasserregel (`src/engines/hexgol-water.ts`), **bitgleich** zum
    Produktions-`stepWater` (kanonischer HexGol-Vertrag `golhex-planar-water-golden-v1` aus HexGol #227,
    edge und torus 6x6, je 13 Checkpoints mit Gegenbeispiel, vendort mit Herkunfts-Pin; Differentialtest im CI-Job `producer`: 480 Trajektorien x 32 Ticks, 0 Abweichungen).
    3D als geschichtete Erweiterung: jede Schicht nimmt den planaren Schritt, dazu ein paariger
    Schichtausgleich (`c <= 1/8`). **Schnitt bitgleich zur 2D-Engine** (eine Schicht, `c = 0`,
    schichtgleiches Volumen; zusaetzlich 120 Laeufe direkt gegen den Produzenten), Schichtspiegelung
    bitgleich, Masse exakt gemessen gegen ein hergeleitetes float32-Rundungsbudget (gepinnte Evidenz
    `evidence/water/water-audit-v1.json`: 10.800 Schritte, 0 ausserhalb; groesste Drift 33 % des Budgets
    auf 2x1, unter 7 % ab 9x7). Mutationsprobe 26/28 (`tools/water-mutation-probe.mjs`). Unabhaengige
    Zweitlesung 2026-11-19: kein Paritaets-, Bereichs- oder Budgetfehler, 11 Befunde behoben (`docs/WATER.md`).
    Modellwahl ratifiziert: ADR-005 ACCEPTED (Marco 2026-12-01; Schwerkraft im Blatt, nicht entlang der
    Saeulenachse). **Offen:** z-Schwerkraft-Modell (R02-Forschung) ist `NOT_EQUIVALENT` zur 2D-Engine und
    braucht einen eigenen Vertrag; Vertrags-Pins stehen auf dem HexGol-#227-Merge-Commit `420c7e0`;
    Rundungsbudget maschinell pruefen. Keine Hydrodynamik-Aussage.
  - **Worker- und Spiel-Anbindung umgesetzt (2026-11-27, `docs/WATER.md`, `docs/VIEWER.md`):** Modus "Wasser"
    der spielbaren Datei v0.2.0. Wasser-Engine im Worker (`src/worker/water-engine.ts`, Protokoll
    `golhex-water-protocol-v1`), jeder Tick durch den Adapter und in jedem Schritt exakt masse-auditiert;
    Ansicht als aufrechtes Hexfeld mit Schichten als Tiefe (`src/view/water-frame.ts`). Node: beide
    Vertragszeilen ueber das Protokoll bitgleich, Schnittparitaet, Negativkontrollen (31 Tests);
    Mutationsprobe 61/61 (`tools/water-game-mutation-probe.mjs`); unabhaengige Zweitlesung ohne schweren
    Befund, ihre Befunde behoben; Browser-Gate W1-W12 gruen
    (`evidence/game/game-browser-chromium.json`). Opt-in, `step()` bleibt PLACEHOLDER, ADR-005 ist
    ACCEPTED (2026-12-01). **Offen:** Sicht-Gate und Blickrichtung (Marco), Geraetetest.
- **#10 Event-Sourcing + A/B-Replay.** Command-Liste, Replay, Differenzfeld-Ansicht. DoD:
  identische Event-Liste -> identischer Hash; Ergebnis-Labels sensitive/unstable/stochastic
  (nicht "Chaos"-Behauptung).
  - **Umgesetzt (2026-11-03, `docs/EVENT_REPLAY.md`) fuer die FVM-Diffusion:** kanonischer
    Event-Log (Floats als Bitmuster, `-0`-treu), Hash je Checkpoint, A/B mit erstem divergentem
    Checkpoint, Labels `identical/damped/undetermined/sensitive/unstable/stochastic` und
    Differenzfeld-Ansicht (SVG, RdBu symmetrisch). Kontraktion wird **exakt zertifiziert**: Die
    Abweichung jedes Teilschritts vom doppelt stochastischen Referenzoperator `T_w` wird dyadisch
    exakt berechnet und gegen ein hergeleitetes Rundungsbudget `32 u M_i + (16 + 8 s)·2^-1074`
    geprueft (gemessen: max 1,41 u M_i). Codex-Review: zwei P2-Befunde behoben. Mutationsprobe 19/19; Evidenz `evidence/replay/`.
    **Offen:** Optik der Ansicht (Marco), CA-Anschluss erst nach ROADMAP-#5, maschinell
    gepruefte Budget-Herleitung (optional).

## Milestone M3 — L3 Iso-Flaeche + Bake

- **#11 Surface Nets auf Hexprismen-Dual.** 1 Vertex/geschnittene Zelle, Interpolation entlang der
  8 Nachbar-Achsen, Vertex-Clamping. DoD: watertight-Check.
- **#12 Manifold-Gate + Repair.** Non-Manifold-Edge-Check (Wiederverwendung Tool3D-Print v1.5.1),
  Vertex-Splitting fuer ambige Zellen. DoD: 0 offene Kanten, 0 Non-Manifold-Edges auf Testkoerpern
  (Kugel-/Zylinder-SDF).
- **#13 glTF/GLB-Export** an Tool3D-Print-Validator. DoD: Validator-Score dokumentiert.

> **Stand #11-#13: auf `main` gemergt** (PR #26, `a83ed7f`, 2026-10-23; vorher Branch `claude/golhex-3d-next-steps-tvgzyd`)
> (`src/mesh/`, `docs/SURFACE_NETS.md`, `evidence/mesh/surface-nets-v1.json`). #11: Surface Nets auf
> dem Dreiecksprismen-Dual, Ordnung ~2 (Vertex-Abstand/Volumen/Flaeche). #12: Vertex-Splitting je
> Komponente + Asymptotic Decider + Bridge-Vertices; unabhaengiges Gate; 0 Defekte im Fuzz-Korpus,
> Negativkontrolle per-cell 245/400 defekt. #13: GLB-Export, Khronos-Validator 0/0/0/0 (lokal).
> **2026-10-30:** exaktes geometrisches Selbstschnitt-Gate (`src/mesh/self-intersection.ts`, auch in
> `checkedBake` auf float32). Befund: 64/400 Fuzz-Netze und die feinste Kugelstufe beruehrten sich an
> koinzidenten Vertices (Schnittpunkte auf geteilten Gitterecken bei Samples auf `iso`); behoben mit
> `CROSSING_INSET` (0/400, 0 Null-Flaechen-Dreiecke, Ordnungen und Golden-Hash unveraendert).
> Khronos-Validator laeuft im CI. **2026-11-10 #13-DoD erfuellt:** Tool3D-Print-Validator-Score dokumentiert
> (`docs/PRINT_SCORE.md`, echte Tool3D-Gates @ `1811a7b`, gepinnt): `mesh_ok` PASS fuer Saeulenobjekt, Kugel und
> Torus; `printability_ok` Saeulen PASS in allen 4 Profilen, Kugel/Torus FDM/SLA FAIL (Ueberhang, Stuetzen noetig),
> SLS/MJF PASS; strikte Freigabe FAIL (7 Gates NOT_RUN, korrekt: Score, keine Freigabe). **Offen:** Independent
> Review, Merge = Marco.

## Milestone M4 — Kern-Haertung (danach, bei Bedarf)

- **#14 Rust/WASM-Kern** (noetig fuer HQST-3D/Kuramoto): libm, kein Relaxed-SIMD, NaN-Guard,
  Cargo.lock-Pin. DoD: identischer State-Hash Chrome/Firefox/Edge nach 1000 Ticks (**R3 cross-browser**).
- **#15 HQST-3D.** Crank-Nicolson auf dem 3D-Gitter, Norm-Gate `|1 - Norm| < 1e-10`.
- **#16 (Forschung, optional) HCP/FCC-Gitter-Spike** (ADR-002-Alternative) — **NUR nach Go**.
- **#17 (Forschung, optional) Kuramoto 2. Ordnung** als neue Engine — **NUR nach Go**.

## Querschnitt (jede PR)

Kein Merge ohne: **Tests gruen** · **Determinismus-Hash-Test** · relevantes **Erhaltungs-Gate** ·
**Paritaets-Regression**, wo 2D-Referenz existiert · ehrliche Selbst-Messung (007-Regel). Kein Self-Cert;
Equalita ratifiziert, Data loggt, Marco entscheidet Promotion.
