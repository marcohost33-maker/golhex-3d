# Wasser · HexGol-Paritaet (planar) und geschichtete 3D-Erweiterung (ROADMAP-#9)

Status: **VERIFIZIERT (eigener Lauf 2026-11-19 lokal gegen HexGol @ `cc49444`; CI-Jobs `test`, `producer`, `oracle`
gruen)** · CI-Job `producer` rechnet bei jedem Lauf nach · Adapter ist **opt-in**, `step()` bleibt PLACEHOLDER · Modellwahl: `ADR/ADR-005-wasser-modellwahl.md`
(PROPOSED, Entscheid Marco) · Worker- und Spiel-Anbindung: Abschnitt "Anbindung an Worker und spielbare Datei" (2026-11-27,
eigener Lauf, opt-in) · Autor: Coworkerz

Liefert zwei Dinge:

1. **Planar:** einen eigenen TypeScript-Konsumenten der HexGol-Wasserregel (`stepWater`), **bitgleich** zum
   Produktionscode des Produzenten. Das ist der Wasser-Teil der Matrixzeile 6 ("rval") aus Issue #22.
2. **3D:** eine geschichtete Erweiterung, deren Schnitt die 2D-Engine **bitgleich** reproduziert und deren
   Masse bis auf ein hergeleitetes float32-Rundungsbudget erhalten bleibt. Das ist das DoD von ROADMAP-#9.

Code: `src/engines/hexgol-water.ts`. Tests: `tests/hexgol-water.test.ts` (28 Tests). Vertrag: der
**kanonische HexGol-Vertrag** `golhex-planar-water-golden-v1` aus HexGol #227, hier bytegleich vendort unter
`contracts/golhex-planar-water-golden-v1/` mit Herkunfts-Pin `contracts/golhex-planar-water-golden-v1.pin.json`.
golhex-3d fuehrt **keinen eigenen** Wasser-Vertrag (Entscheid Vertrag A, 2026-11-21).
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
| `rval:water\|odd-r\|edge\|float32` | `water-oddr-edge.json` (sha256 `13d3acb5...`) | 6x6, 0..12 | Genauigkeit (`Float64Array`-Puffer): Tick 1 |
| `rval:water\|odd-r\|torus\|float32` | `water-oddr-torus.json` (sha256 `4cc31435...`) | 6x6, 0..12 | Rand edge: Tick 1 |

- **Ein Vertrag, nicht zwei.** Bis 2026-11-21 fuehrte dieser PR einen eigenen Vertrag gleicher Version
  (`golhex-water-golden-v1`, edge 8x7 / torus 6x6) samt Produzenten-Patch fuer HexGol. Fuer denselben
  Engine-Blob `631c07d` waere das ein zweiter "v1" gewesen. Er ist entfernt; die einzige Abdeckung, die
  #227 nicht hat (edge 8x7: nicht quadratisch, ungerade Zeilenzahl), pruefen gegen die Produktion weiter der
  Differentialtest im CI (edge bis 12x12, darunter 8x7) und die Zufallstests ohne Produzenten.
- Generator und Rezept gehoeren HexGol (`scripts/generate-planar-water-golden.mjs`, Beschreibung im
  HexGol-`contracts/README.md`): nur `buildNeighbors()` und `stepWater()` der Produktion, Engine-Blob gepinnt.
- Zustaende als binary32-Bitmuster (`wBits`, uint32 je Zelle), `stateSha256` ueber `uint32le(tick)` und die
  Zellen als float32le; Seed als explizite `[row, col, value]`-Tripel, kein PRNG.
- **Pin:** `contracts/golhex-planar-water-golden-v1.pin.json` nennt Repo, PR #227, Merge-Commit `420c7e0`, Git-Blob,
  sha256 und Groesse je Datei. Der Test vergleicht die vendorten Bytes damit; geaenderte Bytes ohne
  Pin-Update fallen. **Herkunftsstufe:** "Produzent gemergt (HexGol #227, Merge-Commit `420c7e0`), CI-Nachlauf am Merge-Commit".
  Vertrags- und Generator-Blobs sind am Merge-Commit identisch mit dem geprueften Kopf `8729b549`; die
  Fixtures blieben unveraendert.
- **Abdeckungsluecke (gemessen 2026-11-21):** Der kanonische Torus-Vektor loest die Kapazitaetssperre nie aus
  (edge: 2-mal). Der Test haelt das als Erwartung fest; belegt ist der Zweig durch den edge-Vektor und den
  Differentialtest.
- Das edge-Gegenbeispiel (`Float64Array`-Puffer) kann dieser Konsument nicht nachrechnen, er nimmt nur
  `Float32Array` an; der Test prueft, dass er es ablehnt und dass der Hash vom Checkpoint abweicht. Das
  Torus-Gegenbeispiel (edge-Tabelle) rechnet er nach und trifft den Hash des Produzenten.
- Der Engine-Commit `15a1be0` (letzte Aenderung des Blobs) ist gegen die HexGol-Historie nachgeprueft.

## Gates

Im Job `test` (`tests/hexgol-water.test.ts`):

1. Vendorte Bytes = Pin-Datei (sha256, Git-Blob, Groesse), Schema, Produzent, Blob; Checkpoint-Hashes
   nachgerechnet; Tick 0 = Seed; 13 verschiedene Zustaende.
2. Topologie unabhaengig nachgebaut und gleich der Produzententabelle.
3. Jeder Checkpoint bitgleich reproduziert.
4. Gegenbeispiele: Torus - der Konsument rechnet den Kontrastrand selbst, weicht am notierten Tick ab und
   trifft den Hash des Produzenten; edge (`Float64Array`) - abgelehnt, Hash verschieden.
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
8. Genau ein Wasser-Vertrag: Pin nennt HexGol #227 als kanonisch, deckt genau die vendorten Dateien, die
   Profile zeigen genau darauf; ein Verzeichnis `contracts/golhex-water-golden-v1` laesst den Test fallen.

Im Job `producer` (Engine gegen HexGol @ `cc49444`, Vertrag gegen HexGol #227 @ Merge-Commit `420c7e0`, gleicher Blob):

9. Die vendorten Fixtures sind gleich denen in HexGol #227 (`diff -r`), und HexGols Generator erzeugt sie mit
   `--check` bytegleich neu.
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

**Adversariale Suche (2026-12-17, `tools/water-budget-adversary.mjs`, CI-Job `test`):** Hill-Climbing ueber
float32-Felder in `[0, 1]` auf 40 kleinen Faellen (Rand 1x2 bis 4x2, Torus 4x3 bis 6x3, 1-3 Schichten,
Schichtausgleich 0, 0,1, 1/8), je Schritt exakt auditiert. Seeds 2-5 mit 6000 Iterationen: 4 x 1,44 Mio.
Schritte, **0 ausserhalb**, naechster Fall **44,4 %** des Budgets auf der 3x1-Randspalte (Zeuge im Test).
Die zufaellige Evidenz oben unterschaetzt damit den schlechtesten Fall (33,3 %), das Budget haelt mit
Faktor ~2,25. Das ist ein Falsifikationsversuch, kein Beweis; die maschinelle Herleitung bleibt offen.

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

Wiederholt 2026-11-21 nach dem Wechsel auf den kanonischen Vertrag (HexGol #227): wieder 26/28, kein Mutant
nur vom Produzenten-Gate gefunden (`caughtOnlyByProducerGate: []`).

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

## Anbindung an Worker und spielbare Datei (2026-11-27, v0.2.0)

Das Wasser ist als dritter Modus "Wasser" in der spielbaren Einzeldatei angebunden (`docs/VIEWER.md`,
Abschnitt "Spielbare Datei v0.2.0"). Es bleibt ein **opt-in-Adapter**: Die Profile tragen weiter
`support: 'opt-in-adapter'`, `step()` bleibt PLACEHOLDER, ADR-005 ist ACCEPTED (Marco 2026-12-01); die Promotion ueber opt-in hinaus ist ein eigener Entscheid.

| Teil | Datei |
|---|---|
| Wasser-Engine im Worker, Protokoll `golhex-water-protocol-v1` | `src/worker/water-engine.ts` |
| Router (CA, FVM, Wasser in einem Worker) | `src/worker/game-handler.ts` |
| Ansicht: aufrechtes Blatt, Schichten als Tiefe, Fuellstand, Picking, Startansicht | `src/view/water-frame.ts` |
| Node-Gates | `tests/water-engine.test.ts` (21), `tests/water-frame.test.ts` (10) |
| Mutationsproben | `tools/water-game-mutation-probe.mjs` (Engine, Router, Ansicht), `tools/game-app-mutation-probe.mjs` (Bedienoberflaeche, ueber das Browser-Gate) |
| Browser-Gate W1-W12, WN1, Evidenz, Screenshots | `tools/game-check.mjs`, `evidence/game/` |

**Engine.** Jeder Tick laeuft durch `stepHexGolWaterVolume()`; die Engine baut die Nachbartabelle ueber
`hexgol-topology.ts` und rechnet keine eigene Uebergangsregel. Anfragen: `init` (Gitter, Schichten,
Schichtkoeffizient und Startfuellung in **einer** Nachricht), `advance`, `pour` (Fuellstand von Zellen
setzen), `profile` (Rand edge/torus), `exchange` (Schichtkoeffizient), `scene`. Grenzen: bis 64x64x16
Zellen, hoechstens 1000 Schritte und `2^22` Zellschritte je Nachricht. Jede ungueltige Anfrage bekommt
eine Fehlerantwort und laesst den Zustand unveraendert; ein fehlgeschlagenes `init` hinterlaesst keine
Engine. Antworten tragen eine Kopie des Zustands (uebertragener Puffer). Objekte des Aufrufers werden
einmal gelesen: Puffer und Indexlisten werden kopiert und an der Kopie geprueft (auch die Laenge),
`scene.kind` wird einmal gelesen.

**Masse-Audit in jedem Schritt.** Die Engine ruft nach **jedem** Schritt `waterMassAudit` auf dem Gitter
des Laufs auf und fuehrt eine laufende Summe (`addWaterAudit`): Zahl der Schritte, Schritte ausserhalb
des Rundungsbudgets, bitgenau erhaltene Schritte, groesster Anteil `|Drift| / Budget`. Die Statuszeile
des Spiels zeigt die ersten beiden Zahlen. Das ist dieselbe Aussage wie oben unter "Schranken" (Budget
von Hand hergeleitet, nicht maschinell geprueft), nur an jedem gespielten Schritt gemessen.

**Startfuellungen** (`waterScene`, deterministisch, alle Werte float32-exakt): `empty`; `dam` (linkes
Drittel jeder Reihe voll, in jeder Schicht gleich); `drop` (voller Block oben in der mittleren Schicht);
`random` (xorshift32, 35 % der Zellen mit Stand `k/8`). Der Hash der Zufallsszene ist im Test gepinnt.

**Ansicht** (Vorschlag zur offenen Blickrichtung aus ADR-005, Entscheid Marco): Das Hexfeld steht
aufrecht, Reihe 0 oben, die Schwerkraft zeigt nach unten; die Schichten liegen hintereinander, Schicht 0
vorn. Jede Zelle ist das gemeinsame Hexprisma, auf der Seite liegend. Der Fuellstand wird **von unten
gefuellt** gezeichnet: Das Sechseck behaelt seine Breite und wird zur untersten Ecke hin auf den Anteil
`w` gestaucht, die gezeichnete Flaeche ist damit proportional zu `w`. Unter `w = 0,08` bleibt die
gezeichnete Hoehe bei 8 % (duenner Film), unter `2^-10` wird die Zelle nicht gezeichnet. Die Farbe laeuft
von hell- nach dunkelblau mit streng fallender Helligkeit. Die angezeigte Wassermenge ist die Summe der
Engine, nie aus dem Bild abgeleitet.

**Bedienung.** Klick, Tipp oder Eingabetaste fuellt eine Zelle **durch alle Schichten** oder leert sie
(mittlerer Stand der Zelle ueber die Tiefe >= 0,5 heisst "gefuellt", `depthColumnFilled`); "Malen" zieht
Striche. Getroffen wird die Zelle, deren **sichtbares** Wasser der Sichtstrahl zuerst trifft (exakt das
gezeichnete, gestauchte Prisma), sonst die Kachel der Rueckwand (`pickWater`, gleiche Invariante wie
`pickRay`). Der Tastatur-Cursor liegt auf dem, was ein Klick in seine Mitte trifft (vorderstes
gezeichnetes Wasser der Zelle, sonst ihre Rueckwandkachel; `waterCursor`), und folgt dem Wasserstand.
Solange ein Volumenstart oder ein Szenenwechsel unterwegs ist, werden Zell-Edits verworfen. Jeder Modus
fuehrt seinen eigenen Cursor.

**Belege.**

- *Node, ueber das Worker-Protokoll:* beide Zeilen des kanonischen Vertrags, jeder der 13 Checkpoints
  bitgleich (Bitmuster, Zustands-Hash, Massendiagnose des Vertrags); der Seed in 4 gleichen Schichten
  bleibt mit `c = 0` und `c = 1/8` in **jeder** Schicht auf den Produzenten-Checkpoints;
  Negativkontrollen (Torus-Seed unter der edge-Zeile trifft den Gegenbeispiel-Hash des Vertrags;
  ungleiche Schichten verlassen den planaren Lauf); Engine gleich Adapter Schritt fuer Schritt samt
  Diagnosen und Audit auf genau diesem Gitter; handgerechnete Saeule; Szenen; Fail-closed; Routing.
- *Mutationsprobe (2026-11-27):* 61 von Hand gewaehlte Mutanten an Engine, Router und Ansicht,
  **61/61 gefunden** (Stand nach der Zweitlesung; davor 52/52). Der erste Lauf fand 44/51; die sieben
  Ueberlebenden waren Testluecken (Audit auf
  falschem Gitter, Diagnosen des ersten statt des letzten Schritts, Randwechsel mit alter Tabelle,
  fehlgeschlagenes `init` nach erfolgreichem, Zaehler fuer Budgetverletzungen, Picking von hinten,
  geparkte Instanz) und sind mit eigenen Tests geschlossen (PR `mutationsprobe-vor-evidenz`).
- *Browser (Chromium + SwiftShader, headless, lokal und im CI-Job `browser`):* W1 Paritaet im Worker im Browser (2 Zeilen
  x 13 Checkpoints), W2 Schnittparitaet mit 4 Schichten und `c = 1/8`, WN1 Negativkontrollen, W3
  300 auditierte Schritte eines Zufallsvolumens 24x24x4 ohne Budgetverletzung, W4 Klick, W5 Malen und
  Tastatur, W6 Auswahlfelder und Szenen, W7 Moduswechsel erhalten beide Zustaende, W8 gezeichnet wird
  genau jede Zelle ab der Anzeigeschwelle, W9 Telefon 390 px mit Tipp, W10 Statuszeile und Legende
  gegen den Engine-Zustand (10 Situationen), W11 verspaetete Antworten und Anfragen unterwegs, W12 keine
  Wartebedingung lief in ihr Zeitlimit. Zahlen: `evidence/game/game-browser-chromium.json` (Abschnitt `water`).

### Unabhaengige Zweitlesung (2026-11-27)

Ein zweiter Leser ohne Zugriff auf die Bausitzung hat Engine, Ansicht, Bedienoberflaeche und Gate gegen
den Stand `b897f98` zu widerlegen versucht. **Kein Befund der Schwere "hoch".**

Standgehalten haben: Picking gegen die tatsaechlich gezeichnete Geometrie (Dreiecke aus Vorlage mal
Instanzmatrix, Moeller-Trumbore; 300 Zufallsvolumen, 120.000 Strahlen aus allen Richtungen, dazu
24.000 Kamerastrahlen ueber den three.js-Raycaster: 0 Abweichungen), Startansicht (192 Ansichten),
Validierung der Engine (42 Faelle), `waterScene` auf kleinen Gittern (600 Kombinationen), ein Fuzz ueber
23.037 Laeufe und 2.303.700 Schritte mit Extremwerten (0 Fehler, 0 Schritte ausserhalb des Budgets,
groesster Anteil 0,333), und die Nachrechnung der Browser-Evidenz in Node (Masse und groesster
Budgetanteil identisch).

Befunde und Behandlung:

| Befund | Behandlung |
|---|---|
| Browser-Gate blind fuer 12 Mutanten in `game/app.ts` (Statuszeile, Legenden, Sichtbarkeit von Boden und Rueckwand, verspaetete Antworten, Sperre waehrend eines Starts, Fuell-Schwelle) | Gates W10-W12 neu, W4/W5/W7 erweitert; Fuell-Schwelle als `depthColumnFilled` DOM-frei mit Node-Test; Probe `tools/game-app-mutation-probe.mjs` |
| Tastatur-Cursor lag an der Stapelfront und zeigte in der Schraegansicht auf eine fremde Zelle (24x24x4: Mitte nur bei 6 von 576 Zellen ueber der eigenen Kachel) | Cursor auf dem Klickziel der Zelle (`waterCursor`), folgt dem Wasserstand; Node-Test ueber alle 576 Zellen der Startansicht |
| `init` nahm eine `Float32Array`-Unterklasse mit gefaelschter `length` an; `scene.kind` und `cells` wurden zweimal gelesen (nur im Hauptthread-Rueckfall erreichbar) | Laenge an der Kopie geprueft, `kind` einmal gelesen, `cells` kopiert; Tests mit Unterklasse, Getter und Proxy |
| Gemeinsamer Cursor-Index fuer Spiel und Wasser | je Modus ein eigener Index |
| Klick direkt nach "Leeren" wurde am alten Bild beurteilt | Szenenwechsel zaehlt wie ein Start: Edits werden bis zur Antwort verworfen (W11) |
| Wartebedingungen im Gate ohne Auswertung; W5 pruefte nur eine Pfeilrichtung | W12; W5 prueft alle vier Richtungen ab einer Innenzelle |
| Kommentare zu fehlgeschlagenem `init` widersprachen dem Verhalten; `layerExchange = -0` wurde als `-0` zurueckgegeben | Kommentare angeglichen; `-0` wird zu `+0` |

**Gegenprobe am Gate (`tools/game-app-mutation-probe.mjs`, eigener Lauf 2026-11-27, 2 parallele Laeufe):**
15 Mutanten in `game/app.ts`, je ein vollstaendiger Gate-Lauf auf einer eigenen Kopie, Basislauf gruen.
**15/15 gefunden, jeder von einem fuer ihn benannten Gate** (ein Gate, das aus anderem Grund faellt,
zaehlt nicht): vier Textfehler der Statuszeile und die Legenden an W10 bzw. W7, Boden und Rueckwand an
W7, drei Faelle verspaeteter Antworten und Anfragen unterwegs an W11/W12, Szenenwechsel ohne Stopp an W6,
Cursor an der Stapelfront an W5, Klick auf nur eine Schicht an W4, Wasser-Schritt an die falsche Engine
an W1. Von den zwoelf Mutanten des Zweitlesers sind zehn in dieser Liste und einer (Fuell-Schwelle) in
der Node-Probe. **Nicht abgedeckt:** der Mutant "Cursor wird bei verspaeteter Antwort im Spiel-Modus
umgesetzt" (Folge: Cursor-Index im Spiel wird geklemmt; im Gate-Zustand nicht sichtbar).

Bewusst offen: `cellClientPoint` (Diagnose-Schnittstelle des Gates) ist in gefuellten Volumen aus der
Schraegansicht nicht immer der sichtbare Punkt, weil Wasser einer vorderen Schicht davor liegen kann; die
Gates nutzen ihn nur dort, wo das nicht vorkommt. Die Zweitlesung ersetzt kein Cross-Family-Review.

**Gemessen, keine Zusage:** Ein Adapter-Schritt kostet bei 32x32x8 Zellen etwa 0,2 ms, eine exakte
Summe etwa 1,1 ms (Node 22, ein Lauf in der Bausitzung). Das Audit je Schritt ist damit der teurere
Teil; fuer das Spiel (hoechstens 60 Schritte je Sekunde) reicht es.

## Abgrenzung: drei getrennte Wasser-Linien

"Wasser" bezeichnet im Vero-System drei verschiedene Dinge. Sie teilen **keinen Code, keine Daten und
keine Aussage**.

| Linie | Was es ist | Aussage |
|---|---|---|
| **golhex-3d-Wasser** (dieses Dokument) | Spiel-Zellautomat: HexGols `stepWater` auf Fuellstaenden in `[0, 1]`, hier geschichtet | bitgleich zum Produzenten, Masse bis auf Rundung; **keine** Physik |
| **wasser-matrix** (eigenes Repo, "Wassermatrix") | Thermodynamik realen Wassers: IAPWS-95-Zustands- und Phasen-Gates | Stoffdaten und Phasengrenzen mit Orakeln; kein Zellautomat |
| **nigin-wasserwelt** (eigenes Repo) | Spielwelt | Gestaltung; keine Rechenaussage |

Folgen fuer dieses Repo:

- Ein Fuellstand `w` ist eine dimensionslose Spielgroesse. Er ist keine Masse in kg, keine Dichte, kein
  Druck und keine Temperatur, und aus ihm folgt nichts ueber reales Wasser.
- Aus `wasser-matrix` wird hier nichts verwendet und nichts behauptet. Wer Stoffdaten an ein Hexgitter
  koppeln will, braucht ein eigenes Modell mit Einheiten, einem eigenen ADR und einem eigenen Vertrag
  (Option D in ADR-005); der Modus "Wasser" ist dafuer keine Grundlage.
- Der Begriff im Spiel und in dieser Doku heisst "Wasser (HexGol-Regel)", nicht "Wassermatrix".

## Was das nicht belegt

- **Keine Hydrodynamik.** Keine Einheiten, keine Kalibrierung, kein Darcy-, MODFLOW- oder
  Flachwassermodell, keine Konvergenzaussage. Die Regel ist ein Spielautomat nach dem Muster "Simple Fluid
  Simulation With Cellular Automata" (w-shadow, 2009).
- **Kein z-Schwerkraft-Modell.** Wasser, das entlang der Stapelachse der Prismensaeulen faellt, ist ein
  anderes Modell und kann die 2D-Engine unter der naheliegenden Abbildung nicht als Schnitt enthalten
  (ADR-005, NR `wasser-z-schwerkraft-kein-2d-schnitt`). Das Forschungsmodell R02 (CVFD-Kompartimente) ist
  nicht Teil dieses Repos.
- Andere Rahmenformen (Kreis, Hexagon, Masken), offene Systeme (`openSys`), Quellen und Senken, Reiter/Schnee.
- Keine Performance-Zusage. Jeder Schritt kopiert den Zustand und vergleicht die Tabelle, und die
  Spiel-Engine rechnet dazu je Schritt zwei exakte Summen; das ist ein Adapter, kein Hot-Path. Die
  Anbindung an Worker und Spiel (Abschnitt oben) ist ein opt-in-Modus und keine Promotion.
- Das Bild ist keine Messung: Fuellstaende unter `2^-10` werden nicht gezeichnet, unter `0,08` ueberhoeht.
  Belegt sind Zustandsbits und Audit, nicht Pixel.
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
