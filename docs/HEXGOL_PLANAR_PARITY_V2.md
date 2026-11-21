# HexGol-Paritaet v2 · Profilmatrix, Stufen 1 und 2 (Issue #22, ROADMAP-#5)

Status: **VERIFIZIERT (eigener Lauf 2026-11-10)** · Produzenten-Patch bereit, **Produzenten-Merge in HexGol
ausstehend (Marco)** · `step()` bleibt PLACEHOLDER · Autor: Coworkerz

v1 (`docs/HEXGOL_PLANAR_PARITY_V1.md`) belegt genau ein Profil. Issue #22 verlangt eine Matrix aus
**einzeln falsifizierbaren** Profilen, bevor `src/core/simulation.ts::step()` ersetzt werden darf. Diese
Fassung liefert die Stufen 1 (zweite Totalistik-Regel) und 2 (Box-Torus).

## Matrix

| Zeile | Profil | Golden Vector | Gitter, Ticks | Gegenbeispiel (erster abweichender Tick) | Status |
|---|---|---|---|---|---|
| v1 | `H:B2/S34\|odd-r\|edge\|single-color\|no-modifiers` | `contracts/golhex-planar-golden-v1.json` | 5x6, 0..5 | - | belegt (PR #21) |
| 1 | `H:B2/S35\|odd-r\|edge\|single-color\|no-modifiers` | `contracts/golhex-planar-golden-v2/b2s35-oddr-edge.json` | 7x8, 0..8 | Regel B2/S34: Tick 1 | belegt |
| 2 | `H:B2/S34\|odd-r\|torus\|single-color\|no-modifiers` | `contracts/golhex-planar-golden-v2/b2s34-oddr-torus.json` | 6x6, 0..8 | Rand edge: Tick 1 | belegt |
| 3 | INT (Callahan o/m/p) | - | - | - | offen |
| 4 | Farbsemantik (QuadLife, Modifier) | - | - | - | offen |
| 5 | A1-A5 / Watzlawick / System | - | - | - | offen |
| 6 | rval (Reiter/Wasser) | Wasser: `contracts/golhex-planar-water-golden-v1/` (kanonisch HexGol #227, vendort) | 6x6, 0..12 | Genauigkeit/Rand: Tick 1 | **Wasser belegt** (2026-11-19, float32-Vertrag von HexGol, `docs/WATER.md`); Reiter/Schnee offen |

`src/engines/hexgol-planar.ts` fuehrt die Zeilen als festes Register (`HEXGOL_PLANAR_PROFILES`). Der
Schritt ist generisch-totalistisch, akzeptiert aber **nur** registrierte Zeilen. Regel, Label,
Topologie, Farb- und Modifier-Werte muessen exakt zur Zeile passen, sonst gibt es einen Fehler und
keine Extrapolation. `stepHexGolPlanarV1` bleibt unveraendert als Einstieg fuer v1.

## Herkunft (Produzent)

- **Produzent:** `marcohost33-maker/HexGol`, Engine `src/lib/sim-engine.js`, Blob `631c07d4713922ad`
  (unveraendert seit `15a1be0`, wie v1). Pin fuer den Nachbau: `main` @ `cc4944449ada` (Merge von HexGol #222).
- **Generator:** `scripts/generate-planar-golden-v2.mjs` (Kopie: `contracts/producer/generate-planar-golden-v2.mjs`,
  sha256 `375a68bc...`). Er ruft nur `buildNeighbors()` und `stepLife()` der Produktion auf und
  enthaelt keine CA-Logik. Er schreibt eine Datei je Profil (keine Mega-Fixture). Bei geaendertem
  Engine-Blob verweigert er die Arbeit ("v3 statt v2 auffrischen"). v1 bleibt unberuehrt.
- **Gegenbeispiel je Profil, beim Produzenten erzeugt:** derselbe Seed unter dem Kontrastprofil
  (B2/S34 bzw. edge), mit erstem abweichendem Tick und dessen Zustands-Hash. Ein Seed, der beide
  nicht unterscheidet, wird verweigert. Fuer B2/S35 wird zusaetzlich verlangt, dass lebende Zellen mit
  genau 4 **und** genau 5 Nachbarn vorkommen, denn nur dort unterscheiden sich S34 und S35 (gemessen:
  0..6). Fuer Torus muessen sich die Tabellen unterscheiden.
- **Produzenten-Test:** `tests/unit/planar-golden-v2-contract.test.js` (Vitest, im Patch). Er pinnt beide
  Dateien, erzeugt sie bytegleich neu und prueft die Gegenbeispiele sowie die v1-Pruefsumme. Lokal mit
  HexGols eigener Toolchain: 11/11 gruen (die zwei Vertragsdateien v1 + v2; die volle Suite siehe unten).
- **Produzenten-Merge:** HexGol #222, Merge-Commit `cc49444` (2026-11-11), der Patch unveraendert per `git am`
  auf `174abe4` angewandt; Codex ohne Befund, CI 4/4 gruen. Damit hat v2 dieselbe Herkunftsstufe wie v1
  ("Produzenten-PR gemergt"). Vorgeschichte: Schreibzugriff auf HexGol war in der Bausitzung nicht
  freigegeben. Der Produzenten-Commit liegt deshalb als `git am`-faehiger Patch bei
  (`contracts/producer/hexgol-planar-golden-v2.patch`, sha256 `7fc2ad7b...`, mit v2-Abschnitt in HexGols
  `contracts/README.md`). Er wendet sich sauber auf `174abe4` an. **HexGols volle Unit-Suite mit Patch:
  49 Dateien, 783/783 gruen** (Vitest, lokal 2026-11-10). Der Patch bleibt als Herkunftsbeleg liegen; die CI wendet ihn nicht mehr an.

**R3-Herkunft:** Node.js-ESM, ganzzahlige Speicherung (uint8/uint16), kein PRNG, Hash je Checkpoint
(`canonical-json-v1:{tick,col,age,ghost}`). Anders als v1 steht keine Node-Patchversion in der Datei: Die
Bytes sind auf Node 22.23.4 (lokal) und im CI auf Node 22.x gleich. Das belegt der CI-Job `producer`.

## Gates (Konsument, `tests/hexgol-planar-v2-parity.test.ts`, im CI)

Je Profil:
1. Vendorte Bytes = gepruefter sha256; Schema, Produzent, Engine-Blob, Generator; Checkpoint-Hashes nachgerechnet.
2. **Topologie unabhaengig nachgebaut** (`buildHexGolOddRTorusNeighborTable` ueber die axiale Einbettung,
   ohne Spendercode) und bytegleich zur Produzententabelle. Zusaetzlich lokal gegen den echten
   Produzenten verglichen: **288 Tabellen** (edge und torus, 1x1 bis 12x12, auch ungerade Zeilenzahl,
   wo die Paritaet am Umbruch kippt), 0 Abweichungen.
3. Jeder Checkpoint wird reproduziert (`col/age/ghost` + Geburten/Tode).
4. **Positivkontrolle des Gegenbeispiels:** Der Konsument rechnet das Kontrastprofil selbst. Er weicht
   am vom Produzenten notierten Tick ab und trifft **dessen** Zustands-Hash.
5. **Negativkontrollen:** andere Regel, andere Topologie, gesetzter Modifier, falsches Label und
   Profil ausserhalb der Matrix werden abgewiesen. Vorher laeuft jeweils eine Positivkontrolle mit
   dem gueltigen Datensatz.
6. Kein hart kodiertes B2/S34: Auf dem S35-Vektor geben S35 und S34 verschiedene Nachfolger, und nur
   S35 trifft den Produzenten.

CI-Job `producer` (unabhaengiger Nachbau bei jedem Lauf): HexGol oeffentlich @ `cc49444` auschecken;
der v1-Produzent erzeugt den vendorten v1-Vertrag bytegleich; der gemergte v2-Generator und die
v2-Fixtures in HexGol muessen der vendorten Kopie bytegleich sein; der Generator rechnet beide
v2-Profile mit `--check` nach.

7. **Torus nur im wohlgeformten Bereich** (Haertung nach Selbstpruefung 2026-11-10, siehe unten).
8. **Befoerderungsschwelle maschinenlesbar:** Jede Matrixzeile traegt `support: 'opt-in-adapter' | 'production'`.
   Ein Test verlangt, dass `step()` PLACEHOLDER bleibt, solange keine Zeile `production` ist. Eine Befoerderung
   ist damit eine bewusste, sichtbare Testaenderung.

**Differentieller Test** (`tools/hexgol-differential.mjs`, im CI-Job `producer`, gegen HexGol am Pin): Jede
Matrixzeile laeuft mit festem PRNG-Seed 20261110 ueber Gittergroessen (edge 3x4..12x12, torus 4x3..10x12),
Dichten 0.15/0.30/0.45 und je 25 Startzustaende, also **1050 unabhaengige Trajektorien zu je 24 Ticks**, in
Produzent und Konsument nebeneinander. Zustand, Geburten und Tode werden je Tick verglichen: **0
Abweichungen**. Tabellen-Sweep: **354 Tabellen** (edge 1x1..16x16, torus im wohlgeformten Bereich): 0
Abweichungen. Detektionskontrolle: Konsument B2/S35 gegen Produzent B2/S34 muss abweichen, gemessen 7/10
Laeufe; der Rest sind Seeds, die beide Regeln nicht trennen. Die Golden Vectors bleiben der Vertrag, der
Differentialtest verbreitert die Evidenz ueber einen Seed je Zeile hinaus.

**Mutationsprobe Konsument 6/6:** Torus mit `trunc` statt `floor` (Paritaet am Zeilenumbruch), S34 hart
kodiert, unbekanntes Profil faellt auf v1 zurueck, Torus-Profil gegen edge-Tabelle geprueft, Label nicht
gegen das Profil geprueft, Geburtenzaehlung ohne Zelle 0. Jeder Mutant macht mindestens einen Test rot.

## Methodik aus dem internen Wissen (angewandt)

- **Probe am exakt gepinnten Kopf, Spendercode nicht kopieren** (Lern-Ernte 2026-10-30, R10): Die
  Konsumententopologie ist ein eigener Nachbau. Die Produzenten-Engine liegt nie im Konsumenten-Repo,
  der CI-Job holt sie am Pin.
- **Negativtest braucht Positivkontrolle**: siehe Gates 4 und 5.
- **Keine stille Neuerzeugung alter Vertragsversionen** (Issue #22, HexGol v1-Generator): v1 ist
  bytegleich unberuehrt, v2 ist ein eigenes Schema mit eigener Blob-Sperre.
- **Byte-Pins brauchen feste Zeilenenden** (Lern-Ernte: CRLF-Manifest-Abweichungen auf Windows):
  Beide Repos haben `* text=auto eol=lf`.

## Haertung nach Selbstpruefung (2026-11-10)

| # | Befund | Fix |
|---|---|---|
| H1 | **Torus beim Produzenten nur bedingt ein Torus:** bei ungerader Zeilenzahl >= 3 ist die Nachbarrelation asymmetrisch (5x6: 12 Einweg-Kanten), bei 1-2 Zeilen/Spalten gibt es Selbst- bzw. Doppel-Nachbarn. Gerade Zeilen >= 4 mit >= 3 Spalten sind bis 40x40 wohlgeformt. Der Konsument haette jede Groesse als "Torus" akzeptiert, weil nur Tabellengleichheit geprueft wurde. | `assertWellFormedHexGolTorus`: Groessenregel plus strukturelle Pruefung (symmetrisch, keine Selbst-/Doppel-Nachbarn); Tests mit Positivkontrolle 8x5 und der gemessenen Asymmetrie. Im Produkt nicht erreichbar (alle Box-Voreinstellungen haben gerade Zeilen), im Produzenten-README als Vorbehalt dokumentiert (NR `hexgol-torus-ungerade-zeilen`). |
| H2 | Die 288-Tabellen-Gegenprobe lief nur lokal | jetzt im CI (differentieller Test, 354 Tabellen) |
| H3 | Ein Seed je Profil ist ein Diskriminierungs-, kein Breitennachweis | Differentialtest mit 1050 Trajektorien im CI |
| H4 | "HexGols eigene Tests 11/11" deckte nur die zwei Vertragsdateien ab | volle HexGol-Suite mit Patch gelaufen: 783/783 |
| H5 | Produzenten-Patch ohne Doku im Produzenten-README | v2-Abschnitt inklusive Torus-Vorbehalt im Patch |
| H7 | (Codex-Review #40, 2026-11-19) `sameList` nutzte `every()`, das Luecken duennbesetzter Arrays ueberspringt: `birth: new Array(1)` passte auf `[2]`, der v1-Vektor lieferte 0 statt 5 Geburten. Regression gegenueber den expliziten v1-Indexpruefungen | Vergleich je erwartetem Index mit `Object.hasOwn`; Regressionstest je Matrixzeile (Luecken, duenn, Strings); Mutant mit altem `every()` rot |
| H6 | Befoerderungsschwelle aus Issue #22 nur als Text | `support`-Feld je Zeile plus Test gegen `step()` |

## Was das nicht belegt

- INT, Farbsemantik, Modifier, rval ausser Wasser (`docs/WATER.md`), andere Rahmenformen (Kreis, Hexagon, ...), Torus mit Masken.
- Keine 3D-Dynamik. `step()` bleibt PLACEHOLDER, bis die Matrix ausdruecklich benennt, welche Zeilen
  produktiv unterstuetzt sind und das CI jede davon belegt (Issue #22, Promotion-Schwelle).
- Gegenbeispiele sind je ein Seed. Das ist ein Diskriminierungs-, kein Vollstaendigkeitsnachweis.
