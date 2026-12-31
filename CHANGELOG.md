# Changelog

Alle nennenswerten Aenderungen an diesem Projekt werden hier dokumentiert.

Format nach [Keep a Changelog 1.1](https://keepachangelog.com/de/1.1.0/),
Versionierung nach [SemVer](https://semver.org/lang/de/).

## [Unreleased]

### Added

- **GolHex 3D Field 0.4.0 ist als App installierbar** und startet ohne Netz; Updates kommen unter derselben Adresse.
  Bisher fehlten Manifest und Service Worker, und zwei Regeln haetten sie gesperrt: die CSP der Seite
  (`default-src 'none'`) und dieselbe CSP als Header auf allen Dateien, die auch dem Service Worker jeden Abruf
  verboten haette (`connect-src 'none'`). `tools/build-pages.mjs` baut jetzt die ganze Webfassung: `index.html` mit
  Manifest, Icons und Offline-Speicher, `golhex-3d-field.html` (Studio-Datei bytegleich), `sw.js`, `404.html`. Im
  Header stehen nur noch Regeln, die fuer jede Datei gelten; die Hash-CSP der Seite bleibt im Meta-Tag, `connect-src
  'none'` gilt dort weiter. Die blob-Worker des Studios laufen unveraendert.
- **Browser-Gate `tools/webapp-check.mjs`** (`npm run verify:webapp`, CI-Job `browser`): Installation, CSP, Start ohne
  Server, Update von einer aelteren Fassung, unvollstaendiger Deploy, 404, dazu Kontrollen mit den zwei Fehlern oben.

### Fixed

- **GolHex 3D Field 0.4.1: Die installierte App startet auch, wenn die Verbindung mitten in der Seite abreisst.**
  Der Offline-Speicher entschied schon bei den Kopfzeilen (Status 200). Brach die Seite danach ab oder blieb sie
  stehen, zeigte die App einen Ladefehler, obwohl eine vollstaendige Fassung gespeichert war (in Chromium
  nachgestellt). Jetzt gelten die 5 Sekunden fuer die ganze Seite, und eine abgerissene, leere, gekuerzte oder
  fremde Antwort fuehrt zur gespeicherten Fassung. Eine neuere vollstaendige Seite erscheint weiter beim ersten
  Start. Die Installation prueft alle Dateien statt nur der Seite und raeumt einen Speicher auf, den sie wegen
  Platzmangel nicht fertig schreiben konnte. Hinweis aus der Gegenpruefung 007acc2 (2026-12-31).
- **Unbekannte Adressen auf golhex-3d.pages.dev** lieferten die Startseite mit Status 200, auch `/sw.js` und
  `/manifest.webmanifest`. Mit `404.html` antwortet Pages mit 404.
- **Naechtlicher Mutationslauf meldete abgebrochene Laeufe als ueberlebende Mutanten.** Vier Naechte in Folge rot
  (2026-12-23 bis 12-26), wechselnde Mutanten, immer ohne gescheitertes Gate; am selben Stand `357c77a` war der
  Lauf am 12-22 gruen. Brach das Browser-Gate ab, stand `SURVIVED ... failed -` im Log, und seine Ausgabe fehlte.
  `tools/mutation-verdict.mjs` trennt jetzt `caught`, `survived` und `not-run`. Ein abgebrochener Lauf wird gemeldet
  und einmal wiederholt; bricht er wieder ab, bleibt der Lauf rot. Ein Mutant, der nicht baut, gilt nicht mehr als
  gefunden. Warum das Gate abbricht, ist offen: Die Ausgabe dazu steht ab jetzt im Log.

### Changed

- **Studio-Oberflaeche heisst "GolHex 3D Field", Version 0.3.0** (Entscheid E2 vom 2026-12-16; bisher R19.1 bis
  R19.4). Titel, Kopf, Statuszeile, Dialog "Version, Quellen und Qualitaet" und generator-Meta nennen Name und
  Version, der Kern R19-RC1 bleibt als Herkunft genannt. Der Titel endet weiter auf `R19-RC1`, daher ist der
  eingebaute Selbsttest unveraendert. Original und geschuetzte Rechenbereiche sind byte-gleich (Test S1/S4). Die
  Version in `package.json` bleibt 0.2.0: sie gehoert zur spielbaren Datei, deren Browser-Evidenz daran haengt.
- **Studio immer dunkel** (Entscheid E3 vom 2026-12-16, `studio/src/ui-hardening.css`): Hellmodus-Regeln entfernt,
  `color-scheme: dark`; forced-colors und Druck unveraendert. `tools/studio-check.mjs` Gruppe `themes` prueft jetzt
  bei hell und dunkel dieselben dunklen Farben und den Kontrast; Test S10 haelt Name, Version und CSS fest.
- **Studio: Leisten der Buehne ueberlappen sich nicht mehr.** Werkzeugleiste und Legende ragten ab 841 px Breite in die
  Wiedergabeleiste, im Querformat am Telefon lagen auch Ansichtsknoepfe und Hinweise uebereinander. Gruppe `overflow` in
  `tools/studio-check.mjs` misst das jetzt in 13 Fenstergroessen, mit breiter Schrift.
- **Studio: Tastaturfokus in der Aktionsleiste.** Ein halb verdeckter Knopf rollt beim Fokus ganz in Sicht. Gefunden in
  der Linux-CI; Gruppe `focus` prueft das jetzt auch mit breiter Schrift.
- **Test S8 prueft den HTML-Kontext mit einer Erlaubnisliste** (Befund GH-S8-F1 der Gegenpruefung vom 2026-12-17). Die
  bisherige Verbotsliste liess vier Kontexte durch: unquotierter Wert mit Praefix, dynamischer Attributname, dynamischer
  Tagname, `srcdoc`. Erlaubt sind jetzt nur Elementtext und der quotierte Wert harmloser Attribute, alles Unbekannte ist
  ein Verstoss. 16 neue Faelscher, 4 neue legitime Formen, 7 von 7 Mutanten erkannt. Die Seite selbst ist unveraendert.
- **Publish-Ordner fuer golhex-3d.pages.dev** (`tools/build-pages.mjs`, `npm run build:pages`): `index.html`,
  `version.json` und `_headers` nach `build/pages/`, ohne Upload. Die CSP im Header ist die Hash-CSP der Seite plus
  `frame-ancestors 'none'`.
- **CI: pipefail fuer jeden Schritt** (`defaults.run.shell: bash` in `ci.yml` und `nightly.yml`). Ohne `shell:`
  laeuft ein Schritt als `bash -e` ohne pipefail; der Drift-Schritt `node tools/hexgol-water-differential.mjs |
  tee` + `grep provenance` waere bei Abweichungen gruen geblieben (Zusammenfassung vor dem Exit-Code). Waechter
  `tests/ci-shell.test.ts` mit Negativkontrolle. NR `ci-pipe-ohne-pipefail`. Dazu `concurrency` (ueberholte
  PR-Laeufe werden abgebrochen, `main` nie; zizmor `concurrency-limits`).
- **Naechtlicher Lauf `nightly.yml`**: `tools/game-app-mutation-probe.mjs` (15 Mutanten von `game/app.ts`, je
  ein voller Browser-Gate-Lauf, Baseline als Positivkontrolle) taeglich 03:23 UTC und manuell. Die Probe
  meldet jetzt bei nicht gestartetem Gate dessen Ausgabe (vorher stumm).
- **Differential-Detektion konstruktiv statt zufaellig** (`tools/hexgol-differential.mjs`, CI-Job `producer`;
  Reaudit R2 "Differential-Detektion 5/10"): Fuer jedes geordnete Paar verschiedener Produzentenregeln und beide
  Raender (480 Paare) setzt ein Zeuge eine Innenzelle mit genau k lebenden Nachbarn, k aus der symmetrischen
  Differenz der B- bzw. S-Mengen; Tick 1 muss abweichen. Gemessen 480/480, Gate verlangt 480/480 und genau 480
  Paare. Mutant "k+1 Nachbarn" faellt. Die alte Zufallskontrolle (B2/S35 gegen B2/S34) bleibt als Information
  (5/10; bei Einfuehrung 7/10, die Quote haengt an der PRNG-Position). Doku-Drift in
  `docs/HEXGOL_PLANAR_PARITY_V2.md` mitkorrigiert (1050 -> 10800 Trajektorien seit v3). NR
  `detektionskontrolle-aus-zufallsseeds`.
- **Positivkontrollen der Topologie im HexGol-Differential**: Torus- muss von edge-Tabelle abweichen (98/98 Groessen),
  jede Matrixzeile muss die Tabelle des anderen Randes mit der Topologie-Meldung ablehnen (32/32). Mutant
  "`validateNeighborTable` aus" faellt nur an dieser Kontrolle; die 10800 Trajektorien bleiben dabei gruen.
- **Schranke `mesh.fuzz.negative-control` von >= 1 auf >= 51** (Reaudit R2 "Kontext pruefen, nicht still
  aendern"): Kontext geprueft. Der Wert 245 ist per Schnappschuss exakt gepinnt; die Schranke greift nur beim
  Neu-Pinnen und war schwaecher als derselbe Kontrollwert in `tests/mesh.test.ts` (`> 50`). Gleicher Generator,
  400 Faelle: 241 (Seed des Unit-Tests) bzw. 245 (Seed der Evidenz), Abstand zur Schranke ~4,7x. Verschaerfung.
- **Producer-Drift HexGol c22e44b2 geprueft (Reaudit R2, Gate P0)** - neuer CI-Job `producer-drift` faehrt die
  Producer-Pruefungen gegen HexGol `c22e44b2` (Engine-Blob `d34e0cd`, HexGol #229/#234). Expliziter Diff und Urteil in
  `contracts/producer/DRIFT-HexGol-c22e44b2.md`: alle Verhaltens-Hunks liegen hinter Modifikatoren (INT, A1, A4, A5),
  die kein Vertragsprofil einschaltet; v1/v2/v3 und Wasser reproduzieren byte-gleich, Differentialtests 0 Abweichungen.
  Keine neuen Vektoren; INT/A1/A4/A5/Farbe bleiben unbelegt (v4-Thema). Provenienz-Regel wie HexGol
  `assertProvenance` in `generate-planar-golden-v3.mjs` (Schreiben nur vom Generierungs-Blob, `--check` akzeptiert
  einen spaeteren Blob nur bei byte-gleicher Reproduktion) und in `tools/hexgol-water-differential.mjs` (spaeterer
  Blob nur, wenn HexGols Wassergenerator die vendorten Profile byte-gleich reproduziert). Negativkontrollen lokal:
  manipulierte Engines werden abgelehnt. Pins `HEXGOL_COMMIT`/`HEXGOL_WATER_COMMIT` unveraendert.
- **Adversariale Suche gegen das float32-Wasserbudget** (`tools/water-budget-adversary.mjs`, neuer Schritt im CI-Job
  `test`; Reaudit R2 P1 "Wasserbudget formal pruefen"): Hill-Climbing auf 40 kleinen Faellen, 0 Schritte ausserhalb,
  naechster Fall 44,4 % des Budgets (3x1), ueber der zufaelligen Evidenz (33,3 %). Zeuge in
  `tests/hexgol-water.test.ts`. Falsifikationsversuch, kein Beweis.
- **Schranke `exact.oracle.vectors` von >= 1 auf >= 200** (= deterministische Vektorzahl des Generators; Reaudit R2
  "Schwellenwertdrift"). Verschaerfung, keine Lockerung.
- **ADR-005-Status in `todo/README.md` und `docs/ROADMAP.md` nachgezogen** (stand noch "PROPOSED"/"ratifizieren").

- **ADR-005 (Wasser-Modellwahl) ACCEPTED** - Marco-Entscheid 2026-12-01 (Merge von #46 als 9d90ee45). Nur Status-
  zeile; die Promotion ueber den opt-in-Adapter hinaus bleibt ein eigener Marco-Entscheid.

### Fixed

- **Orakel-Drift-Toleranz nach Bezugsgroesse** (`research/fvm_neumann_oracle.py`): `relError*`/`relativeSplit`
  sind Ausloeschungen (Naeherung - exakt)/exakt mit exakt ~ O(lambda); ihr Rundungsfehler ist delta_lambda/lambda,
  also gilt jetzt 1e-9 absolut statt 1e-9 x |Ergebnis|. `observedOrder` (abgeleitet aus geprueften Feldern) 1e-5
  absolut, Schranke aus der Evidenz hergeleitet (max 9.0e-6). Anlass: CI auf PR #46 (bc4ea1a) driftete 6e-12 bei
  `cellsPerRadius` 32 (Groesse wie die Spaltung des D6-entarteten lambda1-Paars; CPU-abhaengige LAPACK-Kernel
  vermutet, nicht gemessen), `main` bestand mit derselben numpy 2.5.5
  auf anderer CPU. Neue Diskriminierungspruefung `research/test_fvm_oracle_tolerance.py` (13 Faelle, inkl. NaN und
  Kontrolle "alte Regel lehnt die CI-Werte ab") im Job `oracle`. Werte der Evidenz unveraendert, nur `generatorSha256`.

- **Studio R19.2: kein horizontaler Ueberlauf auf schmalen Telefonen, unabhaengig von der Plattformschrift**
  (`studio/src/ui-hardening.css`). CI R19.1 (Run 49917091429, Linux) mass 362/360 bei 360x740, Windows bestand:
  bis 840 px fehlte der `.app`-Spur die Begrenzung, die implizite auto-Spur nahm die min-content-Breite des Kopfs an
  (nowrap-Titel + Luecken + 44-px-Knoepfe), mit DejaVu 362.4 px. Jetzt `minmax(0,1fr)`, Titel darf umbrechen,
  Kopf-Mindestluecke bis 400 px 6 px; Kopf bei 320/360/390 px (hell/dunkel) und 800 px pixelgleich zu R19.1.
  `tools/studio-check.mjs` `overflow` laeuft zusaetzlich mit WCAG-1.4.12-Textabstand (320/360/390/740 px),
  damit der Fehler auch unter Windows-Schriften rot wird (vorher 381/360).

- **Studio R19.3: Marke darf bis 840 px schrumpfen** (`studio/src/ui-hardening.css`). CI R19.2 (Run 50043376266,
  Linux) mass mit WCAG-1.4.12-Textabstand 366/360 bei 360x740: das Original setzt global `.brand{flex-shrink:0}`,
  dadurch griff der Titelumbruch aus R19.2 nie und `#showRight` ragte hinaus. Jetzt `.brand{flex-shrink:1}` bis
  840 px; lokal mit Verdana als Linux-Schriftersatz + Textabstand vorher 366/360, nachher 360/360.

- **Studio R19.4: kein Datei-/Zustandstext mehr unescaped in Dialog-HTML** (`tools/build-studio.mjs`). CodeQL
  `js/xss-through-dom` #3-#6 am Kopf 06db275: `modal()` schreibt den Body per `innerHTML` (einzige HTML-Senke des
  Skripts); Labor-Parameter aus Datei-/Arbeitsbereich-Import (Wasser, CA, FVM), Netz-Audit-Zahlen und
  Selbsttest-Zeilen kamen dort ohne Escaping an. Die Import-Validatoren halten sie heute numerisch, der Dialog
  verlaesst sich nicht mehr darauf: alle 19 dynamischen Interpolationen laufen durch `escapeHtml` (& < > " ').
  `download()` gibt nur noch json/csv/png/glb als blob:-Link heraus (kein text/html oder SVG). Waechter
  `tests/studio-static.test.ts` S8 (eine HTML-Senke; jede Body-Interpolation escaped oder rein literal; kein
  unquotiertes, URL-, Event- oder style-Attribut, kein script/style; Helfer verlustfrei) und S9 (Typ-Allowlist);
  Browser-Gate `tools/studio-check.mjs` `xss` (Probe-Kopie schreibt feindlichen Text am Validator vorbei in den
  Laborzustand: kein Element, kein Attribut, Feld zeigt den Text woertlich; Kontrolle mit echten Werten).
  Vorher rot: S8 19 Interpolationen, S9 ohne Waechter, `xss` 3 erzeugte Knoten. Numerik-Regionen byte-gleich (S4).
  Offen: CodeQL-Pfad `a.href=url` (blob:) und die Treffer im unveraenderten Original sind statisch nicht schliessbar.

### Added

- **Studio-Linie R19.1** (`studio/`, Kern R19-RC1 aus 007acc2, Pin afd6ca0c im Original unveraendert):
  `tools/build-studio.mjs` baut `studio/dist/index.html` byte-reproduzierbar aus Original + `studio/src/ui-hardening.css`
  (feste Ersetzungen mit Trefferzahl, CSP nur mit Hashes ohne `unsafe-*`, Skip-Link, Fokusring 3D-Feld, 44-px-Ziele,
  Hellmodus fuer den Bedienrahmen, forced-colors, Print, Ueberlauf-Fix 841-1200 px). Numerik-Regionen byte-gleich
  (Waechter S4). Gates: `tests/studio-static.test.ts` S1-S6, Browser-Gate `tools/studio-check.mjs` (15 Gruppen,
  `--gpu=hardware` lehnt Software-Rasterer ab), CI-Schritte `build:studio:check` (Job test) und `verify:studio`
  (Job browser). Herkunft und offene Punkte: `studio/HANDOFF_R19.md`, `studio/PROVENANCE.json`.

- **Spielbare Datei v0.2.0: Modus "Wasser"** (ROADMAP-#9, Worker- und Spiel-Anbindung; `docs/WATER.md`,
  `docs/VIEWER.md`). Die HexGol-Wasserregel als geschichtetes Volumen: `src/worker/water-engine.ts`
  (Protokoll `golhex-water-protocol-v1`; jeder Tick durch `stepHexGolWaterVolume()`, in jedem Schritt
  exaktes Masse-Audit mit laufender Summe; Szenen `empty`/`dam`/`drop`/`random`; fail-closed),
  `src/worker/game-handler.ts` routet drei Protokolle, `src/view/water-frame.ts` (aufrechtes Hexfeld,
  Schichten als Tiefe, Zellen von unten gefuellt, Picking ueber sichtbares Wasser, Startansicht),
  `game/app.ts` (eigene Felder Rand/Groesse/Schichten/Schichtausgleich/Szene, Klick/Tipp/Malen/Tastatur,
  Statuszeile mit Mengen-Audit). Tests `tests/water-engine.test.ts` (21) und `tests/water-frame.test.ts`
  (10): beide Zeilen des kanonischen HexGol-Wasservertrags ueber das Protokoll bitgleich, Schnittparitaet,
  Negativkontrollen. Mutationsprobe `tools/water-game-mutation-probe.mjs` 61/61 (erster Lauf 44/51, Luecken
  geschlossen). Unabhaengige Zweitlesung am Stand `b897f98`: kein schwerer Befund; behoben sind der
  Tastatur-Cursor (lag an der Stapelfront, jetzt auf dem Klickziel der Zelle), einmaliges Lesen von
  Aufruferobjekten in der Engine, eigener Cursor je Modus, Edits waehrend eines Szenenwechsels, und blinde
  Flecken des Browser-Gates (neue Gates W10-W12, Probe `tools/game-app-mutation-probe.mjs`: 15/15, jeder
  Mutant von einem fuer ihn benannten Gate gefunden).
  Browser-Gate `tools/game-check.mjs` um W1-W12 und WN1 erweitert und an v0.2.0 neu gefahren
  (alle Gates gruen), Evidenz `evidence/game/game-browser-chromium.json`, Screenshots
  `evidence/game/game-water*.png`. Opt-in: `step()` bleibt PLACEHOLDER, ADR-005 bleibt PROPOSED. Ein
  Spiel-Zellautomat, keine Physik; getrennt vom Repo `wasser-matrix` (`docs/WATER.md`, "Abgrenzung").
- **CI-Job `browser`**: Viewer- (G1-G18 + N1), Spiel- (G1-G16 + N1, HexGol-Paritaet im Browser) und
  Browser-Worker-Gate laufen jetzt bei jedem Push/PR mit Chromium der gepinnten Playwright-Version
  (SwiftShader); danach darf ausser Screenshots keine Datei veraendert sein. Bisher liefen sie nur lokal.
- **`messungen/`** gefuellt: `messungen/indikatoren.json` (26 Indikatoren: Konvergenzordnungen,
  Erhaltung, Paritaet, Robustheit, Zugaenglichkeit, Dateigroessen-Budget) mit Quelle, JSON-Pointer,
  Schranke, Schnappschuss und Claim-Grenze; `tests/messungen.test.ts` rechnet jeden Wert aus der
  Evidenz nach, prueft die Schranke und verlangt, dass jede Evidenz-JSON einen Indikator speist.
  Mutationsprobe 5/5 (Evidenz-Drift, Schnappschuss, Schranke, README-Zeile, Pointer).

- **Spielbare Datei v0.1.1** (Codex-Runde auf #45 @ `0fa0976`): Klick/Tipp/Malen trifft die Zelle,
  deren sichtbare Saeule der Sichtstrahl zuerst trifft (`pickRay` in `src/view/ca-frame.ts`, exaktes
  Prisma wie gezeichnet), die Ebene y = 0 nur noch fuer leere Zellen; vorher waehlte ein Klick auf eine
  Saeule oberhalb der Basis die Zelle dahinter. Feldstart und Zufallsfuellung reisen in EINER
  `init`-Nachricht (`init.random`, atomar im Worker; `startCaBoard` in `src/view/game-input.ts`): ein
  "Leeren" oder Malen zwischen Groessenwechsel und Antwort wird nicht mehr vom Zufallsfeld
  ueberschrieben; Zellen-Edits waehrend eines laufenden Starts werden verworfen (alte Indizes). Tests
  `tests/game-pick-start.test.ts` mit Positivkontrollen, Diskriminierung `DK-20261123T093746-e034dd8a1e0f`
  (4/4). Browser-Gate nicht neu gefahren (Evidenz `game-browser-chromium.json` beschreibt v0.1.0).
- **Spielbare Offline-Einzeldatei `golhex-3d-v0.1.0.html`** (`npm run build:game`, Pin
  `evidence/game/game-build.json`, Doku `docs/VIEWER.md` Abschnitt "Spielbare Datei"). Modus Spiel: die
  16 totalistischen HexGol-Regeln (B/S, Standard H:B2/S34) auf einem odd-r-Feld 16/24/32, Torus oder
  Rand, als 3D-Saeulen (Hoehe = Alter oder Zustand, Farbe = Alter); Zellen per Klick/Tipp setzen und
  loeschen, "Malen" fuer Striche, Zufall/Leeren, Start/Pause/Schritt/Tempo, Tastatur (Leertaste, N, R,
  C, M, H, +/-, Pfeiltasten + Eingabe auf dem Feld), Kurzhilfe, `prefers-reduced-motion` (Tempo 2/s).
  Modus Diffusion: die unveraenderte FVM-Diffusion des Viewers. Jeder Tick laeuft im Web Worker durch
  `stepHexGolPlanar()` (`src/worker/ca-engine.ts`). Gleiche Hash-CSP wie der Viewer (`connect-src 'none'`,
  Trusted Types). Browser-Gate `tools/game-check.mjs` G1-G16 + N1 (Paritaet IM Browser: 32 Profile x
  65 Zustaende bitgleich zu HexGol), Evidenz `evidence/game/game-browser-chromium.json`, Screenshots.
- **HexGol-Paritaetsmatrix v3** (Issue #22 Stufe 1 verbreitert): `contracts/golhex-planar-golden-v3/`
  fuer alle 16 HexGol-Regeln x {edge, torus}, erzeugt von `contracts/producer/generate-planar-golden-v3.mjs`
  aus der HexGol-Produktionsengine (`stepLife` @ Blob `631c07d`), je Datei Vollcheckpoints,
  Spielgroessen-Lauf 24x24 mit Hash nach jedem Tick, Alters-Saettigungssegment und zwei
  Gegenbeispiele; CI-Job `producer` erzeugt sie mit `--check` neu. Die Matrix hat 32 Zeilen (alle
  `opt-in-adapter`); `simulation.ts::step()` bleibt PLACEHOLDER (Promotion-Schwelle unberuehrt).

### Fixed

- `tools/game-check.mjs` las im Pruefmodus die committete Evidenz nie (verfaelschte Evidenz bestand).
  Jetzt Vergleich wie im Viewer-Gate (alles ausser dem Browser-String). Erster Lauf fand die
  bekannte Luecke: `evidence/game/game-browser-chromium.json` beschrieb v0.1.0; alle Gates auf
  v0.1.1 neu gefahren und bestanden, Evidenz nachgezogen (Version, Datei, sha256).
- **Browser-Gates warteten auf Bildwiederholungen statt auf Zustand** (Spiel-Gate G7 im CI 2 von 3
  Laeufen rot). Die eingebaute Diagnose zeigte im Fehllauf 46081858277: Zelle umgeschaltet und
  angesagt, trotzdem Zeitueberschreitung. Ursache: Playwrights `waitForFunction` pollt ohne
  `polling`-Option per `requestAnimationFrame` (playwright-core `types.d.ts`: "Defaults to `raf`"),
  und die Chrome Headless Shell des Runners liefert zeitweise keine Frames. Alle Wartestellen in
  Spiel- (#47) und Viewer-Gate pollen jetzt im 50-ms-Intervall; Praedikate und Zeitlimits
  unveraendert. Neuer Waechter `tests/gate-polling.test.ts` lehnt jedes `waitForFunction` ohne
  explizites Intervall in `tools/*-check.mjs` ab (Negativkontrolle, Mutante getoetet; meldet auch das
  `waitWater` aus PR #46).

- **Viewer-Gate G15 (Vollbild) wartete auf den Browser statt auf die App.** Das Warte-Praedikat
  `snapshot().fullscreen || document.fullscreenElement` ist wahr, bevor der `fullscreenchange`-Handler
  des Viewers `aria-pressed` setzt; rAF-Polling hatte das verdeckt, unter Playwright 1.65.1 fiel G15.
  Jetzt wird auf Browser-Zustand UND App-Reaktion gewartet (Ein- und Austritt). Negativkontrolle:
  Viewer ohne `aria-pressed`-Update scheitert namentlich an G15 (14 s, kein Haengen).

### Changed

- Browser-Gate G13: gemessen werden nur die sichtbaren Bedienelemente (die Felder des anderen Modus sind
  ausgeblendet); G14 (axe) laeuft zusaetzlich im Wasser-Modus. `rayColumn` in `src/view/ca-frame.ts` ist
  exportiert (von `water-frame.ts` mitbenutzt), Verhalten unveraendert.
- Toolchain (ersetzt Dependabot #44/#48): three 0.186.1 -> 0.187.0, @types/three 0.187.0,
  playwright 1.63.0 -> 1.65.1, axe-core 4.14.1, @types/node ^26.6.10. Viewer- und Spiel-Build neu
  gepinnt (`a03387f2…`, `c9a764a3…`), Browser-Evidenz neu geschrieben: Aenderungen nur in Build-Hashes,
  CSP-Skript-Hash, axe-Version und Browser-Angabe; Paritaet, Zugaenglichkeit, Checkpoints und
  Instanzpuffer unveraendert. 437 Tests gruen gegen das echte three 0.187. Groessen-Indikatoren
  nachgezogen. Neu: `GOLHEX_CHROMIUM` als optionaler lokaler Browserpfad fuer die drei Browser-Gates.
  Versionsangaben in `docs/VIEWER.md` und `docs/L1_FIELD_OBJECT.md` nachgezogen; `tests/docs-references.test.ts`
  prueft sie kuenftig gegen `package.json` (Negativkontrolle, Mutante getoetet).

- `stepHexGolPlanar`: eine ueberlebende Zelle mit Alter 65535 bleibt bei 65535 (wie der Produzent),
  belegt durch das v3-Saettigungssegment; vorher wurde abgelehnt, weil kein Vektor es zeigte.

- ROADMAP-#9 Wasser (`docs/WATER.md`, `docs/ADR/ADR-005-wasser-modellwahl.md`): `src/engines/hexgol-water.ts`
  mit `stepHexGolWater` (planar, bitgleich zum HexGol-Produktions-`stepWater`, Profile edge und torus,
  nur registrierte Zeilen und exakte Topologie) und `stepHexGolWaterVolume` (geschichtete
  3D-Erweiterung, Schichtausgleich `c <= 1/8`, 2D-Schnitt bitgleich, Schichtspiegelung bitgleich),
  Diagnosen (`capacityBlocked` u.a.), exaktes Masse-Audit `waterMassAudit` gegen ein hergeleitetes
  float32-Rundungsbudget. Produzenten-Vektoren `contracts/golhex-water-golden-v1/` aus
  `contracts/producer/generate-water-golden-v1.mjs` (ruft nur `buildNeighbors` und `stepWater` der
  Produktion). CI-Job `producer`: Vektoren mit `--check` neu erzeugt, Differentialtest
  `tools/hexgol-water-differential.mjs` (480 Trajektorien x 32 Ticks, 120 Schnittlaeufe, 0 Abweichungen,
  Detektionskontrolle 10/10). `tests/hexgol-water.test.ts` (26 Tests). Gepinnte Evidenz
  `evidence/water/water-audit-v1.json` (`npm run evidence:water[:check]`, im Test nachgerechnet),
  Mutationsprobe als Werkzeug `tools/water-mutation-probe.mjs` (26/28, arbeitet auf einer Kopie).
  Haertung nach unabhaengiger Zweitlesung: Aufruferobjekte einmal gelesen (Kopie vor der Pruefung, Kern
  rechnet auf der intern nachgebauten Tabelle), `-0` in der Ausgabe abgelehnt, `waterMassAudit` nimmt
  Profil statt Tabelle und nur float32-Fuellstaende, Detektionskontrolle verlangt 10/10, Differentialtest
  prueft den Engine-Blob, Generator importierbar und meldet fremde Dateien, Tests unabhaengig vom
  Arbeitsverzeichnis, Driftangabe je Gittergroesse (bis 33 % des Budgets auf 2x1).
  Zweite Runde: **Produzenten-Patch fuer HexGol** (`contracts/producer/hexgol-water-golden-v1.patch`,
  Generator bytegleich in beiden Repos, HexGol-Suite mit Patch 794/794, CI wendet ihn auf den Pin an),
  erschoepfende float32-Gittertests an beiden Enden von `[0, 1]` (131.072 Schritte), Vektoren ohne
  konsumentenseitige Herkunftsfelder neu erzeugt, `tests/hexgol-water.test.ts` jetzt 28 Tests.
  **Vertrag A (2026-11-21):** Es gibt nur einen Wasser-Vertrag. Kanonisch ist HexGols
  `golhex-planar-water-golden-v1` (HexGol #227); er ist bytegleich vendort
  (`contracts/golhex-planar-water-golden-v1/`, Pin `contracts/golhex-planar-water-golden-v1.pin.json` mit
  Repo, PR, Merge-Commit `420c7e0` (Blobs gleich dem geprueften Kopf `8729b549`), Git-Blob, sha256 und Groesse je Datei) und ist das Paritaets-Orakel. Der
  eigene `contracts/golhex-water-golden-v1/`, sein Generator und der Produzenten-Patch sind entfernt;
  CI-Job `producer` vergleicht die Kopie mit HexGol #227 und laesst HexGols Generator `--check` laufen.
- `compliance/` als Entwurf gefuellt (Threat-Model, Daten-Klassifikation Vorschlag T1, Audit-Log);
  CI: `persist-credentials: false` auch in den Jobs `test` und `oracle`.
  `inventar/README.md` ausgefuellt. `step()` bleibt PLACEHOLDER.

- ROADMAP-#4/#6 Three.js-Renderer (`docs/VIEWER.md`): `src/view/instanced-frame.ts` (ein festes
  `InstancedMesh`, `applyFrame` kopiert je Tick nur Matrizen/Farben und rechnet die Bounding-Sphere
  neu; geschlossene, enge Startansicht fuer alle Ticks), `viewer/app.ts` (Worker-Tick-Loop mit
  Recycling, Drag/Zoom/Reset, Zurueck, Schliessen), Offline-Einzeldatei `tools/build-viewer.mjs`
  mit reiner Hash-CSP (kein `'unsafe-inline'`, schliesst GHEX-17-01) und bytegleich gepinntem Build
  (CI), Browser-Gate `tools/viewer-check.mjs` (G1-G10 + N1, Mutationsprobe 6/6), Node-Gates
  `tests/viewer-frame.test.ts` (Mutationsprobe 3/3). Referenzszene nach
  `src/object/reference-scene.ts` (browser-tauglich). devDependencies `esbuild` 0.28.2 und
  `playwright` 1.63.0 exakt gepinnt.

- ROADMAP-#13 DoD: Tool3D-Print-Validator-Score (`docs/PRINT_SCORE.md`): `tools/export-print-glbs.mjs`
  (deterministische Pruef-GLBs), `research/tool3d_print_score.py` (echte Tool3D-Gates `mesh_ok` und
  `printability_ok`, Tool3Ds eigene Zusammensetzung und strikte Release-Entscheidung, 4 Profile, Pin
  `tool3d-print@1811a7b` fail-closed, deklarierter Rahmen/Massstab, 3 Negativkontrollen), Evidenz
  `evidence/print/tool3d-print-score.json`.
- Viewer nach GPT-6-Adjudikation 2026-11-10: Vollbild des ganzen Viewers auf Nutzeraktion
  (feature-detektiert, `webkit`-Fallback, auf iPhone verborgen), Pause im Hintergrund
  (`visibilitychange`) mit Fortsetzen, Safe-Area (`viewport-fit=cover`, `env(safe-area-inset-*)`,
  `100dvh`). Browser-Gate v3 mit G15 Vollbild, G16 Lebenszyklus (Ereignis simuliert), G17 Safe-Area
  (CDP-Insets); Mutationsprobe 3/3.

- Issue #22 Stufe 1+2 (`docs/HEXGOL_PLANAR_PARITY_V2.md`): Profilmatrix `HEXGOL_PLANAR_PROFILES` mit
  `H:B2/S35` edge und `H:B2/S34` Box-Torus neben v1; `stepHexGolPlanar` generisch-totalistisch, aber nur
  fuer registrierte Zeilen; unabhaengiger Torus-Nachbau `buildHexGolOddRTorusNeighborTable` (288 Tabellen
  gegen den Produzenten gleich); vendorte Produzenten-Vektoren v2 je Profil mit Gegenbeispiel;
  Produzenten-Generator + `git am`-Patch fuer HexGol; Tests mit Positiv- und Negativkontrollen
  (Mutationsprobe 6/6); CI-Job `producer` rechnet v1 und v2 mit HexGol @ `cc49444` (Merge von HexGol #222) nach.
  Haertung nach Selbstpruefung: Torus nur im wohlgeformten Bereich (gerade Zeilen >= 4, Spalten >= 3,
  strukturelle Symmetriepruefung; Produzenten-Torus ist bei ungerader Zeilenzahl asymmetrisch),
  `support`-Feld je Zeile mit Gate gegen `step()`, differentieller Test Konsument vs Produzent im CI
  (1050 Trajektorien, 354 Tabellen, Detektionskontrolle), Produzenten-Patch mit README-Abschnitt,
  volle HexGol-Suite mit Patch 783/783.

### Fixed

- Codex-Review #40 (2026-11-19): Profilabgleich ueberspringt keine Luecken duennbesetzter Regel-Arrays mehr
  (vorher passte `birth: new Array(1)` auf `[2]`); ein Worker-Fehler nach der ersten Antwort schaltet den Viewer
  fail-closed (Anfragen weisen sofort ab, Simulationsknoepfe gesperrt) statt neue Anfragen haengen zu lassen;
  Browser-Gate v4 mit G18. Je ein Regressionstest bzw. Gate, beide Mutanten rot.
- Viewer-Haertung nach kritischer Selbstpruefung (2026-11-10, `docs/VIEWER.md` Entscheidungen 7-10):
  Fehlerantworten und `Schliessen` beenden wartende Anfragen (vorher blieb ein Promise bei einer
  Fehlerantwort offen); ein Worker, der asynchron beim Laden scheitert, faellt auf den Hauptthread
  zurueck (vorher leerer Viewer); nach WebGL-Kontextverlust wird neu gezeichnet; Trusted Types
  erzwungen (`require-trusted-types-for 'script'`, eine einmalige Blob-URL-Richtlinie), `img-src`
  entfernt; Tastatur (Pfeiltasten), Rolle/Beschreibung der Flaeche, `aria-pressed`, Live-Region nur
  fuer diskrete Ereignisse; Umlaute in der Oberflaeche; Build-Kennung sichtbar. Browser-Gate v2: G3
  mit **GPU-Readback** (`getBufferSubData`), neu G11 Kontextverlust, G12 Worker-Ladefehler, G13
  Telefon/Touch/dunkel inkl. 24-px-Ziele, G14 axe-core 4.14.0 (devDependency, gepinnt), feste
  Zeitgrenzen statt Haengern. Korrigierte Behauptung: G3 hatte vorher nur die CPU-Kopie gemessen
  (NR `viewer-gpu-claim-ohne-readback`).
- Issue #39 (Review von #38): F1 ein nach `recycle` abgetrennter Puffer blockierte die Engine im
  Hauptthread dauerhaft; F2 Protokollfehler spiegelten die Anfrage-`id` nicht; F3 eine Hoehe > 0, die
  in float32 zu 0 rundet, ergab einen flachen Deckel statt einer kollabierten Instanz; F4
  `browser-worker-check.mjs` nutzt `fileURLToPath` (Windows), Playwright ist gepinnt, die
  Negativkontrolle laeuft bei jedem Lauf. Je ein Regressionstest, Mutationsprobe 3/3.

- ROADMAP-#6 Viewer-Datenvertrag + Web-Worker-Tick-Loop (renderer-frei, browser-tauglich):
  - `src/object/instances.ts`: ein festes `InstancedMesh` mit einer Prismen-Geometrie
    (`prismTemplate()`), je Tick nur spaltenweise Matrizen und linear-sRGB-Farben (feste
    Viridis-Domaene), +Y oben wie `encodeGlb`, Hoehe 0 kollabiert die Instanz.
  - `src/worker/tick-engine.ts` + `src/worker/tick-worker.ts`: Protokoll `golhex-tick-protocol-v1`
    (`init`/`advance`/`recycle` -> `frame`/`error`), Frames als Transferables, Puffer-Recycling,
    fail-closed Validierung inkl. CFL-Vorpruefung und Arbeitsschranke; Dynamik = FVM-Diffusion.
  - Gates `tests/instances.test.ts` (Kreuzpruefung gegen das Saeulen-Netz, 60 Fuzz-Felder) und
    `tests/tick-worker.test.ts` (Worker-Thread bitgleich zum Hauptthread ueber 1000 Ticks);
    Evidenz `evidence/object/instances-number-field-12x12.json` (`npm run evidence:instances[:check]`);
    Mutationsprobe 16/16.
  - Haertung nach Selbst-Review: float32-Ausdehnung des Layouts (vorher still `Infinity`), `advance`
    committet erst nach Zustellung (vorher verlorener Tick bei gescheitertem Transfer), `recycle`
    nur mit ganzem, eigenem, ungeteiltem Puffer, Kopie-vor-Pruefung der Anfangshoehen (TOCTOU),
    Anfrage-`id` in jeder Antwort. Kontrakttest gegen three@0.186.1 (devDependency, gepinnt),
    Browser-Gate `tools/browser-worker-check.mjs` (Chromium 153 bitgleich, Evidenz
    `evidence/object/browser-worker-chromium.json`). Doku-Korrektur zur Ursache der Massedrift.

- `src/replay/` (ROADMAP-#10): Event-Sourcing + A/B-Replay fuer die FVM-Diffusion. Kanonischer
  Event-Log `golhex-fvm-event-log-v1` (Floats als IEEE-754-Bitmuster, strikte Validierung), Hash je
  Checkpoint (explizit Little-Endian), A/B mit erstem divergentem Checkpoint, Differenzfeld und Labels
  `identical/damped/undetermined/sensitive/unstable/stochastic`. Kontraktions-Gate aus dem Satz
  "doppelt stochastische Schrittmatrix unter CFL" plus Rundungszuschlag. Evidenz `evidence/replay/`,
  Doku `docs/EVENT_REPLAY.md`, Tests `tests/replay.test.ts` (Mutationsprobe 9/9).
- Review-Runde 2 zu ROADMAP-#10:
  - `src/replay/fvm-certificate.ts` ersetzt den heuristischen Rundungszuschlag durch ein exaktes
    a-posteriori-Zertifikat. Gemessen wird die Abweichung `e = v - T_w u` je Teilschritt, dyadisch
    exakt, gegen das hergeleitete Budget `32 u M_i + 16·2^-1074`. Damit faellt auch ein
    daempfender Fehloperator auf, den die Wachstumspruefung nicht sieht.
  - `explicitStencilWeights()` in `src/core/fvm.ts` ist ein reiner Audit-Export; Loeserpfade
    unveraendert.
  - Differenzfeld-Ansicht `src/view/difference-svg.ts` (RdBu, symmetrische Grenzen) mit Evidenz
    `evidence/replay/diff-a-vs-b.svg`.
  - Haertung: Grenzen fuer Zellen, Events und Textlaenge; Replay-Budget nach Messung auf 10^7
    Zell-Schritte.
  - A/B wiederverwendet den Hauptlauf als ersten Selbst-Replay.
  - Mutationsprobe 17/17.
- Review-Runde 3 (Codex auf PR #36):
  - Das Fidelity-Budget deckt skalierten Zwischen-Unterlauf (`+ 8 s · 2^-1074`, `s = dt·D`).
  - Das Replay-Budget zaehlt die Gesamtarbeit inklusive Checkpoint-Kopie und Hash je Event
    (`MAX_REPLAY_WORK`).
  - Regressionstests fuer beide Befunde; Mutationsprobe 19/19.
- FVM no-flux-Rand V&V (Issue #23): unabhaengiges numpy-Orakel `research/fvm_neumann_oracle.py`,
  Evidenz `evidence/fvm-neumann-v1.json`, Spektral-Hilfen `src/validation/fvm-spectral.ts`,
  CI-Gate `tests/fvm-neumann.test.ts`, Befund `docs/FVM_neumann_VV.md` (lateraler Rand O(h)).
- Revision b: Falsifikation der Dilatations-Erklaerung, Kreis-Maskenrand (Orakel), Beweis
  `rho(-L) <= 9 c_xy + 4 c_z`, Stale-Evidence-Hash, `--check`-Modus, CI-Job `oracle`
  (setup-python per SHA gepinnt, numpy per Hash), Dependabot `pip`.
- Scaffold aus `code-factory` Copier-Template (14-Element-Struktur).
- `src/mesh/surface-nets.ts`: Surface Nets auf dem Hexprismen-Dual (ROADMAP-#11) mit Vertex je
  Zusammenhangskomponente, Asymptotic Decider und Bridge-Vertices (ROADMAP-#12), `meshHash`.
- `src/mesh/manifold.ts`: unabhaengiges Mesh-Gate (Rand/Non-Manifold/Orientierung/Vertex-Link/Euler).
- `src/mesh/glb.ts`: glTF-2.0-GLB-Export (+Y-up, float32) (ROADMAP-#13).
- `src/mesh/evidence.ts` + `evidence/mesh/surface-nets-v1.json`: reproduzierbare Evidenz mit Drift-Gate.
- `diffusionStepPairedFluxWithDiagnostics()` (Cross-Family ENG06 R37): zaehlt Donor-Kappungen der
  Paired-Face-Referenz (`cappedFaces`, `largestRelativeCap`); `rejectDonorCaps` lehnt statt zu kappen.
  Die Kappung war der einzige stille nichtlineare Zweig (eigene Probe: 9/20'000 Faelle am CFL-Rand).
- `src/audit/` (ENG06 R38-R42): exakte Masse und zentrierte Energie gespeicherter binary64-Felder
  in Einheiten von 2^-1074, korrekt gerundeter Drift-Quotient mit explizitem Status
  (overflow/underflow/zero baseline), exaktes Toleranz-Gate, Langzeit-Trajektorien-Audit.
  Orakel: `evidence/fvm-exact/exact_oracle.py` (Python `Fraction`). Nur Test-/Evidenzpfad.
- Orakel-Fixture an ihren Generator gebunden (Cross-Family R11): `generatorSha256` im JSON,
  der Node-Test lehnt eine Fixture eines anderen Generators ab; CI regeneriert sie mit
  `exact_oracle.py --check` byte-genau (faengt auch einen Vorzeichenwechsel von `-0.0`).
- Trajektorien-Audit: Tests fuer die privaten Kopien von Baseline und letztem akzeptierten
  Feld (zwei vorher ueberlebende Mutanten der eigenen Probe zu #28).
- `src/engines/hexgol-planar.ts` (ROADMAP-#5 Phase 1/2, PR #21): HexGol-Golden-Vector-v1-Paritaet
  (H:B2/S34, odd-r Edge, Single-Color), Producer-Pins gegen HexGol verifiziert.
- `tests/fvm-isotropy.test.ts` (PR #20): Fourier-Isotropie-Gate des Bulk-Stencils ueber
  `applyLaplacian()` auf ebenen Wellen (512 Richtungen, zwei Aspektverhaeltnisse, D6-Rotation).
- `src/fields/number-field.ts` (ROADMAP-#7): Zahlenfeld `v2(3n+1)` BigInt-exakt, Restklassen-Satz
  als unabhaengiger Pfad, totale Stoppzeit (OEIS A006577) mit Schrittbudget.
- `src/object/hex-columns.ts` (ROADMAP-#6 Backend, L1): Hoehenfeld -> ein geschlossenes,
  orientiertes Hexsaeulen-Netz ohne T-Junctions; `evidence/object/number-field-12x12.{json,glb}`
  mit Drift-Gate (`npm run evidence:object[:check]`). `checkedBake()` nimmt optional einen
  GLB-`generator`-Namen.

- `src/mesh/self-intersection.ts`: exaktes geometrisches Selbstschnitt-Gate (BigInt-Praedikate auf den
  gespeicherten Doubles, kein Epsilon; Faelle ohne/mit gemeinsamem Vertex/Kante), meldet koinzidente
  Vertices. `checkedBake()` prueft es auf den exportierten float32-Koordinaten (`FLOAT32_SELF_INTERSECTION`).
- `tests/glb-khronos.test.ts`: Khronos glTF-Validator 2.0.0-dev.3.10 (exakte devDependency) im CI fuer
  L1-GLB, Golden-Quadrik, Iso-Tie-Kugel und Torus; Negativkontrolle mit korruptem GLB.
- `tests/r3-arithmetic.test.ts`: prueft exakt, dass `Math.sqrt` korrekt rundet (ECMA-262 `sec-math.sqrt`).

### Changed

- **Verhaltensbruch (Fail-closed, ADR-004):** `src/validation/rules.ts` prueft alle geschlossenen
  Mengen zur Laufzeit als Allowlist: unbekannter Verdict, Claim-Kind oder Evidenz-Status
  (vorher: `status:'proven'` passierte still), ein String statt einer Liste, ein Praedikat ohne
  Boolean-Rueckgabe und undeklarierte Terminal-Semantik an jeder Trace-Position (vorher nur am Ende).
  Uebernimmt den Branch `agent/rule-validation-hardening` (PROVEN-Allowlist, MODEL|PROXY, ROADMAP-#5-Zitat).
- **Verhaltensbruch (Fail-closed):** `stepHexGolPlanarV1()` lehnt Regel-Records mit gesetzten
  HexGol-Modifiern oder unbekannten Feldern ab (vorher still als B2/S34 gerechnet), ebenso
  Age/Colour-Widerspruch und Ueberlebende bei Age `0xffff` (vorher auf `0xffff` gekappt).
- **Verhaltensbruch:** `applyLaplacian()` und `fvmCoefficients()` werfen bei nicht darstellbaren
  Zwischenwerten (NaN/Infinity, Ueberlauf der Koeffizientensumme) einen Fehler, statt NaN/Infinity
  still zurueckzugeben. Aufrufer, die NaN-Ergebnisse selbst gefiltert haben, muessen den Fehler fangen.

### Fixed

- `src/mesh/surface-nets.ts`: Schnittparameter auf `[2^-12, 1-2^-12]` begrenzt (`CROSSING_INSET`). Samples auf
  `iso` legten Schnittpunkte auf geteilte Gitterecken; Vertices benachbarter Dual-Zellen fielen zusammen und
  die (kombinatorisch manifolde) Flaeche beruehrte sich selbst: 64/400 Fuzz-Netze, feinste Kugelstufe,
  488 Null-Flaechen-Dreiecke, 79/786 Bake-Ablehnungen. Jetzt 0; Topologie, Konvergenzordnungen und
  Golden-Hash unveraendert. `evidence/mesh/surface-nets-v1.json` neu erzeugt (neue Felder, Metriken in
  der 5. Stelle).
- `src/validation/fvm-spectral.ts`: Jacobi-Eigenwerte auf einer Zweierpotenz-skalierten Kopie;
  vorher unterliefen/ueberliefen die Quadrate der Nebendiagonale bei `|a| < ~1e-154` bzw.
  `> ~1e154` und die unrotierte Diagonale kam als Ergebnis zurueck (Normalbereich bit-identisch).
- `src/core/fvm.ts` (Cross-Family ENG06 R28..R36, 007acc2): CFL-Pruefung ohne absolute
  Epsilon-Toleranz (bei `a=h=1e-9` wurde ~3333x die Schranke angenommen, Zentrum -3332);
  `maxStableTimeStep()` ueberlauf-/unterlauffest skaliert und an ein exaktes Praedikat der
  gespeicherten Gewichte gebunden (vorher in 187/401 Stichproben exakte Summe > 1);
  lokales diskretes Maximumprinzip je Schritt (Rundungs-Klemme nur ausserhalb der Huelle);
  kein stilles NaN/Infinity und kein Einfrieren bei `dt*D`-Unterlauf. Normale Eingaben
  bleiben byte-identisch. `applyLaplacian()` und `fvmCoefficients()` werfen jetzt bei nicht
  darstellbaren Zwischenwerten statt NaN/Infinity zu liefern.

<!-- Leere Sektionen weglassen. Verfuegbar: Added, Changed, Deprecated, Removed, Fixed, Security. -->
