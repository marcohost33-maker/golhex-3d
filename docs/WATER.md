# Wasser · HexGol-Paritaet (planar) und geschichtete 3D-Erweiterung (ROADMAP-#9)

Status: **VERIFIZIERT (eigener Lauf 2026-11-19 lokal gegen HexGol @ `cc49444`; CI-Jobs `test`, `producer`, `oracle`
gruen)** · CI-Job `producer` rechnet bei jedem Lauf nach · Adapter ist **opt-in**, `step()` bleibt PLACEHOLDER · Modellwahl: `ADR/ADR-005-wasser-modellwahl.md`
(PROPOSED, Entscheid Marco) · Autor: Coworkerz

Liefert zwei Dinge:

1. **Planar:** einen eigenen TypeScript-Konsumenten der HexGol-Wasserregel (`stepWater`), **bitgleich** zum
   Produktionscode des Produzenten. Das ist der Wasser-Teil der Matrixzeile 6 ("rval") aus Issue #22.
2. **3D:** eine geschichtete Erweiterung, deren Schnitt die 2D-Engine **bitgleich** reproduziert und deren
   Masse bis auf ein hergeleitetes float32-Rundungsbudget erhalten bleibt. Das ist das DoD von ROADMAP-#9.

Code: `src/engines/hexgol-water.ts`. Tests: `tests/hexgol-water.test.ts` (28 Tests). Vertraege:
`contracts/golhex-water-golden-v1/`. Produzentenlauf: `contracts/producer/generate-water-golden-v1.mjs`.
Differentialtest: `tools/hexgol-water-differential.mjs`. Evidenz: `evidence/water/water-audit-v1.json`
(`npm run evidence:water` / `evidence:water:check`, im Test bytegleich nachgerechnet). Mutationsprobe:
`tools/water-mutation-probe.mjs`.

## Die Regel (Produzent: HexGol `src/lib/sim-engine.js::stepWater`, Blob `631c07d`)

Ein Spiel-Zellautomat fuer Fluessigkeit auf float32-Fuellstaenden `w in [0, 1]`, odd-r-Gitter, Zeilenindex
waechst nach unten. Ein Schritt:

1. **Schwerkraft**, sequenziell und in place von der letzten zur ersten Zelle. Fuer eine Zelle mit
   `w > 1e-6` und den unteren Nachbarn `d4`, `d5` (Tabellenplaetze 4 und 5, nur wenn ihre Zeile echt
   groesser ist): `room_k = max(0, 1 - w[d_k])`, `flow = min(w, room_4 + room_5) / 2`, Aufteilung
   proportional zum freien Platz.
2. **Schnappschuss** des Zustands nach der Schwerkraft.
3. **Zeilenausgleich**: jede Kante einmal ueber den rechten Nachbarn (Platz 3),
   `diff = (s_i - s_j) / 4` aus dem Schnappschuss, `w_i -= diff`, `w_j += diff`.

Die Reihenfolge ist Teil der Regel. Bitgleichheit laesst dem Konsumenten deshalb keinen eigenen
Algorithmus, nur eigenen Code, eigene Validierung und eine eigene Topologie (`hexgol-topology.ts`).
Gerechnet wird wie beim Produzenten: Operanden aus float32, Verknuepfung in binary64, eine Rundung beim
Speichern.

## Matrixzeilen und Herkunft

| Profil | Golden Vector | Gitter, Ticks | Gegenbeispiel (erster abweichender Tick) |
|---|---|---|---|
| `rval:water\|odd-r\|edge\|float32` | `water-oddr-edge.json` (sha256 `3dcf472d...`) | 8x7, 0..12 | Rand torus: Tick 1 |
| `rval:water\|odd-r\|torus\|float32` | `water-oddr-torus.json` (sha256 `9afb28d2...`) | 6x6, 0..12 | Rand edge: Tick 1 |

- Der Generator ruft nur `buildNeighbors()` und `stepWater()` der Produktion auf (mit dem
  Doppelpuffer-Protokoll der App) und enthaelt keine Wasserlogik. Er prueft den Engine-Blob und verweigert
  bei einem anderen Blob ("v2 schneiden, nicht v1 auffrischen").
- Zustaende stehen als float32-Bitmuster (little-endian, hex) in der Datei, jeder Checkpoint mit sha256.
- Seed ohne PRNG: `w = 1` in den zwei untersten Zeilen, sonst `((7*i + 3*row) mod 9) / 8`. Der Konsumententest
  verlangt, dass der Vektor Schwerkraft, Kapazitaetssperre, Bodenlage und Zeilenausgleich wirklich durchlaeuft.
- **Herkunftsstufe:** "Produktions-Engine am gepinnten Blob, CI-Nachlauf, **Produzenten-Patch bereit**". Das
  ist noch eine Stufe unter den planaren v2-Vektoren ("Produzenten-PR gemergt"); der fehlende Schritt ist
  ein `git am` in HexGol (Marco). Schreibzugriff auf HexGol gab es in der Bausitzung nicht.
- **Produzenten-Patch (Muster `producer-patch-und-ci-nachbau`):** `contracts/producer/hexgol-water-golden-v1.patch`
  (sha256 `923051d0...`, im Test gepinnt). Er fuegt in HexGol den Generator (`scripts/`), beide Vektoren,
  einen Vitest-Vertragstest und einen README-Abschnitt hinzu und beruehrt **keinen** Engine- oder
  App-Code (der Test laesst nur diese fuenf Dateien zu). Der Generator ist **eine** Datei, bytegleich in
  beiden Repos (sha256 `fb0c8548...`): in HexGol nimmt er die eigene Engine, hier `--hexgol <Checkout>`.
  Mit Patch laeuft **HexGols volle Suite: 50 Dateien, 794/794** (783 + 11 neue; lokal 2026-11-19 mit HexGols
  eigener Toolchain inkl. Typecheck). Der CI-Job `producer` wendet den Patch bei jedem Lauf auf den Pin an
  und verlangt Generator und Vektoren bytegleich. Nach dem Merge in HexGol: Pin verschieben, `git apply`
  durch `cmp` ersetzen (wie bei v2).
- Der Engine-Commit `15a1be0` (letzte Aenderung des Blobs) ist gegen die HexGol-Historie nachgeprueft, und
  HexGols `main` stand am 2026-11-19 weiter auf dem Pin `cc49444`.

## Gates

Im Job `test` (`tests/hexgol-water.test.ts`):

1. Vendorte Bytes = gepruefter sha256, Schema, Produzent, Blob, Pin; Checkpoint-Hashes nachgerechnet; 13
   verschiedene Zustaende.
2. Topologie unabhaengig nachgebaut und gleich der Produzententabelle.
3. Jeder Checkpoint bitgleich reproduziert.
4. Positivkontrolle des Gegenbeispiels: Der Konsument rechnet den Kontrastrand selbst, weicht am notierten
   Tick ab und trifft den Hash des Produzenten.
5. Negativkontrollen: fremde Tabelle, Profil ausserhalb der Matrix, kein `Float32Array`, Laenge, `NaN`,
   `Infinity`, Werte ausserhalb `[0, 1]`, `-0`, nicht ganzzahlige Tabelleneintraege, Tick. Torus nur im
   wohlgeformten Bereich: ungerade Zeilenzahl, weniger als 4 Zeilen und weniger als 3 Spalten werden
   abgelehnt, **obwohl der Produzent sie rechnet** (Selbst- und Doppelnachbarn, NR `hexgol-torus-ungerade-zeilen`).
6. **Handgerechnete dyadische Faelle ohne Produzenten:** Saeule `[1, 0] -> [0.5, 0.5] -> [0.25, 0.75]`,
   Sperre `[1, 1]`, Zeile `[1, 0, 0, 0.5] -> [0.75, 0.25, 0.125, 0.375]`, Trockenschwelle, Aufteilung 2:1.

7. **Erschoepfende float32-Gitter an beiden Enden von `[0, 1]`:** Mittelzelle mit ihren zwei Zeilen- und
   zwei Schichtnachbarn ueber alle Werte `k * 2^-149` und `1 - k * 2^-24` (`k = 0..7`), `c` = 1/8 und 0,1:
   131.072 Schritte, keine Bereichsverletzung, kein `-0`, Budget gehalten. Das deckt den Subnormalbereich
   ab, den das Argument ueber relative Fehler nicht erfasst.
8. Produzenten-Artefakte (Generator, Patch) per sha256 gepinnt und untereinander konsistent.

Im Job `producer` (gegen HexGol @ `cc49444`):

9. Der Generator erzeugt beide Vektoren mit `--check` bytegleich neu; der Produzenten-Patch laesst sich
   anwenden und liefert denselben Generator und dieselben Vektoren.
10. **Differentialtest:** 480 Trajektorien zu je 32 Ticks (edge 1x1..12x12, torus 4x3..10x12, fester
   PRNG-Seed 20261119, die Haelfte mit Rundungs-Stresswerten wie `1 - 2^-24`, `2^-149`, Schwellennachbarn),
   Produzent und Konsument nebeneinander, Vergleich der float32-Bitmuster je Tick: **0 Abweichungen**.
   Detektionskontrolle: Konsument edge gegen Produzent torus, **10/10** erkannt; der Job faellt, wenn es
   weniger als 10 sind. Sie belegt nur, dass der Vergleich ueberhaupt anschlaegt; die Empfindlichkeit fuer
   Rechenfehler belegt die Mutationsprobe. Das Skript prueft den Engine-Blob wie der Generator.

## 3D-Erweiterung

Speicher: `layers` gestapelte planare Blaetter, Index `layer * rows * cols + row * cols + col`. Die
Schwerkraft wirkt **im Blatt** (entlang der Zeilen), die Schichten sind die waagrechte Tiefe. Ein Schritt:

1. Jede Schicht nimmt exakt den planaren Schritt (derselbe Kern, dieselbe Tabelle).
2. Schichtausgleich aus demselben Schnappschuss, erste und letzte Schicht geschlossen:
   `next[l,i] += c * ((s[l-1,i] - s[l,i]) + (s[l+1,i] - s[l,i]))`, mit `0 <= c <= 1/8`.

Belegte Eigenschaften:

| Eigenschaft | Aussage | Gate |
|---|---|---|
| Schnittparitaet | Bei einer Schicht, bei `c = 0` und bei schichtgleichem Volumen ist **jede Schicht bitgleich** zur planaren Regel (der Ausgleichsterm ist exakt `+0` oder `-0`). | Golden-Vector-Seeds gestapelt (2 und 5 Schichten, `c` = 0, 1/16, 1/8): jede Schicht trifft jeden Produzenten-Checkpoint. Im Job `producer` zusaetzlich 120 Laeufe **direkt gegen den Produzenten**: 0 Abweichungen. |
| Schichtspiegelung | Umkehren der Schichtreihenfolge vertauscht mit dem Schritt, **bitgleich**. Die zwei Flaechenterme werden addiert, bevor auf float32 gerundet wird, und die Addition ist kommutativ. | 30 Zufallsvolumen x 15 Ticks |
| Masse | In exakter Arithmetik konstant (paarige Fluesse). Auf float32 aendert sie sich nur durch Speicherrundung, siehe unten. | exakte BigInt-Summen gegen Budget |
| Kopplung wirkt | Jedes Zufallsvolumen weicht mit `c > 0` vom entkoppelten Schritt ab; handgerechnet `[1 \| 0 \| 0.5] -> [0.875 \| 0.1875 \| 0.4375]`; nach 400 Schritten Ausgleich auf den Mittelwert. | Tests |

## Schranken

**Masse.** float32-Speicher ist **nicht** bitgenau massenerhaltend (Befund GH-R03-05 der R03-Nachpruefung,
hier nachgemessen). Behauptet wird: `|Masse nachher - Masse vorher| <= S * (2^-25 + 2^-50)` je Schritt, mit
`S` = Zahl der moeglichen float32-Speicherungen (3 je Zelle fuer die Schwerkraft, 2 je Zeilenkante, 1 je
Zelle fuer den Schichtausgleich). Begruendung **je Zelle, nicht je Speicherung**: Die erste Speicherung auf
einer Zelle rundet einen Wert `<= 1`, also um hoechstens `2^-25`. Eine spaetere Speicherung derselben Zelle
arbeitet auf einem schon gerundeten Wert; ihr exakter Operand kann bis `1 + 2^-25` (planar) bzw.
`1 + 2^-24` (3D) reichen, und sie kann dann um bis zu `2^-24` runden. Das tritt nur nach einer frueheren
Aufrundung derselben Zelle ein und in die Gegenrichtung, die Summe je Zelle bleibt im Budget ihrer
Speicherungen. `2^-50` je Speicherung deckt die binary64-Operationen davor ab (Platzanteile, `1 - x` fuer
winziges `x`, `(a + b) * c`). `waterMassAudit` vergleicht die **exakten** Summen der gespeicherten Werte
(BigInt, Einheit `2^-1074`) mit diesem Budget und nimmt nur float32-Fuellstaende in `[0, 1]` auf der
Topologie des Profils an.

Gemessen und als Evidenz gepinnt (`evidence/water/water-audit-v1.json`, fester Seed, 9 Faelle von 2x1 bis
16x16x8): **10.800 Schritte, 0 ausserhalb des Budgets**, 1.987 Schritte exakt erhalten (davon 1.329 auf
dem 2x1-Gitter, das oft gar nicht speichert). Wie nah die Drift am Budget liegt, haengt stark von der
Gittergroesse ab:

| Gitter | groesste Drift / Budget |
|---|---|
| 2x1 | **33,3 %** (zwei von sechs Speicherungen runden gleich; handgerechneter Zeuge im Test) |
| 3x4, 4x3x2 | 12,4 %, 11,1 % |
| 9x7, 8x9, 12x12 | 6,6 %, 5,5 %, 3,7 % |
| 6x5x6, 8x6x4, 16x16x8 | 3,1 %, 4,1 %, 0,8 % |

Absolut hoechstens `3074376 * 2^-40` (etwa 2,8e-6, auf 16x16x8). Der unabhaengige Zweitleser fand in rund
4,3 Mio. erschoepfenden und 170.000 zufaelligen 3D-Schritten keine Ueberschreitung (groesstes Verhaeltnis
dort 33,3 % planar, 18,7 % in 3D). Das Budget ist von Hand hergeleitet, nicht maschinell geprueft.

**Wertebereich.** In exakter Arithmetik ist der planare Schritt eine Konvexkombination, der 3D-Schritt fuer
`c <= 1/4` ebenfalls. Bei genau `c = 1/4` hat die Zelle selbst Gewicht 0, und die float32-Rundung der
Zeilenphase kann einen Wert ein ulp unter 0 lassen. Deshalb ist `c` auf `1/8` begrenzt (Eigengewicht 1/4).
Dass `[0, 1]` auf float32 erhalten bleibt, ist fuer wohlgeformte Tabellen **argumentiert und gemessen, nicht
bewiesen**: 0 Verletzungen in allen Laeufen oben; in der Evidenz liegt kein Bitmuster ueber dem von `1`
(also kein Wert ueber 1 und kein Vorzeichenbit). Der Schritt prueft seine Ausgabe und wirft, statt einen Wert ausserhalb oder ein `-0`
weiterzugeben (das der naechste Schritt ablehnen wuerde). Diese Pruefungen haben nie ausgeloest; in der
Mutationsprobe sind sie die zwei erwartet ueberlebenden Mutanten. Dass `c = 1/4` wirklich unter 0 fuehrt,
hat der Zweitleser mit angehobener Grenze gezeigt (`6 * 2^-149` allein ergibt `-2^-149`, ausserdem `-0`).

**Aufrufer.** Jedes Feld des Aufrufers wird genau einmal gelesen. Der Zustand wird **vor** der Pruefung
kopiert (auch aus geteiltem Speicher), und der Kern rechnet auf der intern nachgebauten Tabelle, nicht auf
der uebergebenen. Eine Tabelle oder ein Zustand, der nach der Pruefung anders antwortet (Proxy, Getter,
`SharedArrayBuffer`), kann den Schritt nicht lenken (Test mit dem Zeugen des Zweitlesers). Die nachgebaute
Tabelle wird je Gitter einmal gebaut und geprueft (kleiner Cache); die Tabelle des Aufrufers wird weiter in
jedem Schritt verglichen.

**Diagnosen.** `capacityBlocked` trennt "Wasser ueber vollem unteren Nachbarn" von "nichts zu bewegen"
(Uebernahme von NR-GH3D-R03-01: Ein gesperrter Gradient darf nicht wie kein Gradient aussehen). Dazu
`gravityTransfers`, `restingOnFloor`, `rowExchanges`, `layerExchanges`. Die Zaehler fuer Zeilen- und
Schichtausgleich zaehlen **Fluesse ungleich null**, nicht geaenderte Werte: Ein Fluss kann kleiner als ein
halbes ulp sein und den gespeicherten Wert unveraendert lassen. Diagnosen wirken nie auf den Zustand.

## Mutationsprobe (2026-11-19): 26/28

`node tools/water-mutation-probe.mjs --hexgol <HexGol-Checkout>` arbeitet auf einer Kopie der Quellen,
prueft zuerst, dass die unveraenderte Kopie gruen ist, und weist beide Gates getrennt aus.
28 Mutanten am Konsumenten, jeder einzeln gegen `tests/hexgol-water.test.ts` und den Differentialtest:
Trockenschwelle (hoeher, tiefer), Schwerkraftanteil, Zeilenkoeffizient, Sweep-Richtung, Zeilenpruefung der
unteren Nachbarn, Gleichverteilung statt Platzanteil, Spender behaelt Wasser, Zeilenfluss in place, linker
statt rechter Nachbar, falsche Tabellenplaetze, Schichtfluss aus dem falschen Zustand, offenes Schichtende,
einseitiger Schichtfluss, Vorzeichen, `c`-Grenze, `-0` zugelassen, fremde Tabelle zugelassen, Torus-Pruefung
entfernt, Kern liest die Tabelle des Aufrufers, Zustand nicht kopiert, Audit ohne Wertebereich, Diagnosen
vertauscht, Budget zu gross, Budget ohne Zeilenkanten, Tick nicht erhoeht: **gefunden**.
**Ueberlebt (erwartet):** die zwei defensiven Ausgabepruefungen (Wertebereich, `-0`), die nie ausloesen.

Die Probe fand eine Luecke: Ein Mutant mit Trockenschwelle `1e-5` fiel zuerst nur im Differentialtest
auf, nicht in den Unit-Tests. Ein handgerechneter Fall mit dem **naechsten float32 ueber der Schwelle**
schliesst sie. `<=` gegen `<` an der Schwelle ist ein aequivalenter Mutant: `1e-6` ist kein float32.

## Was das nicht belegt

- **Keine Hydrodynamik.** Keine Einheiten, keine Kalibrierung, kein Darcy-, MODFLOW- oder
  Flachwassermodell, keine Konvergenzaussage. Die Regel ist ein Spielautomat nach dem Muster "Simple Fluid
  Simulation With Cellular Automata" (w-shadow, 2009).
- **Kein z-Schwerkraft-Modell.** Wasser, das entlang der Stapelachse der Prismensaeulen faellt, ist ein
  anderes Modell und kann die 2D-Engine unter der naheliegenden Abbildung nicht als Schnitt enthalten
  (ADR-005, NR `wasser-z-schwerkraft-kein-2d-schnitt`). Das Forschungsmodell R02 (CVFD-Kompartimente) ist
  nicht Teil dieses Repos.
- Andere Rahmenformen (Kreis, Hexagon, Masken), offene Systeme (`openSys`), Quellen und Senken, Reiter/Schnee.
- Keine Viewer-Anbindung, kein Worker-Pfad, keine Performance-Aussage. Jeder Schritt kopiert den Zustand
  und vergleicht die Tabelle; das ist ein Adapter, kein Hot-Path.
- Andere JavaScript-Engines als V8 (Node 22). Die Regel nutzt nur `+ - * /`, `min`, `max` und
  float32-Speicherung (ECMAScript: Umwandlung nach binary32 mit `roundTiesToEven`); gemessen ist nur Node.
- **Keine float32-Portierung.** Die Zwischenwerte (`flow`, `room / totalRoom`, der Schichtfluss) sind
  binary64. Doppelte Rundung ist nur fuer eine **einzelne** Grundoperation auf binary32-Operanden
  unschaedlich (Figueroa; Roux, maschinell geprueft), nicht fuer zusammengesetzte Ausdruecke. Ein
  WASM- oder GPU-Kern, der in f32 rechnet, ist deshalb **nicht** bitgleich; er muss die Zwischenwerte in
  f64 fuehren (Auflage fuer ROADMAP-#14).
- Der Schichtkoeffizient `c` ist eine Modellwahl ohne Vorbild beim Produzenten.

## Quellen

- HexGol `src/lib/sim-engine.js` @ `cc4944449ada`, Blob `631c07d4713922ad` (Produzent).
- w-shadow, "Simple Fluid Simulation With Cellular Automata" (2009), vom Produzenten als Vorbild genannt (V4).
- ECMAScript, `NumericToRawBytes`: Float32 wird mit `roundTiesToEven` nach IEEE 754 binary32 umgewandelt (V2).
- P. Roux, "Innocuous Double Rounding of Basic Arithmetic Operations", Journal of Formalized Reasoning 7(1),
  2014 (Coq-geprueft, mit Underflow); S. Figueroa, Dissertation NYU 2000, Abschnitt 6.2 (V1/V3).
