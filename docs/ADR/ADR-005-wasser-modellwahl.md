# ADR-005 — Wasser: Modellwahl und Schnittvertrag (ROADMAP-#9)

- **Status:** ACCEPTED (Marco 2026-12-01, Klick "Ready, Codex, dann mergen; ADR-005 wird ACCEPTED", Vero-Log E1201b-06; umgesetzt mit PR #46 -> 9d90ee45). Promotion ueber opt-in hinaus bleibt Marco-Entscheid.
- **Datum:** 2026-11-19
- **Geltung:** `src/engines/hexgol-water.ts`, `docs/WATER.md`
- **Belegt nicht:** physikalische Richtigkeit, eine Einheit, eine Kalibrierung

## Kontext

ROADMAP-#9 verlangt: "Masse-erhaltende Regel auf dem 3D-Gitter. DoD: 2D-Schnitt reproduziert die 2D-Engine
(Paritaet), 3D-Masse erhalten." Die R03-Nachpruefung der externen R02-Wasserarbeit (007acc2, 2026-11-15 und
2026-11-19) verlangt vor jeder Freigabe eine ausdrueckliche Modellwahl und nennt drei offene P0-Punkte:
Lauf im echten Repo, direkte Produzenten-Vektoren statt gespiegeltem Quelltext, benanntes Physikmodell.

Die 2D-Engine (HexGol `stepWater`) ist eine **Seitenansicht**: Die Zeilen des Hexgitters sind die Hoehe,
jede Zelle hat **zwei** untere Nachbarn, zwischen denen der Abfluss nach freiem Platz geteilt wird.

## Optionen

| | Modell | Schnitt = 2D-Engine? | Stand |
|---|---|---|---|
| **A** | **Geschichtetes HexGol-Wasser.** Blaetter der 2D-Regel hintereinander, Schwerkraft im Blatt, dazu ein paariger Ausgleich zwischen Nachbarschichten. | **Ja, bitgleich** (belegt) | umgesetzt |
| B | z-Schwerkraft auf den Prismensaeulen (Kopf `H = h(g z + theta)`, Flaechenfluesse, Budget-Limiter; R02 "CVFD-Kompartiment"). | **Nein** unter der Abbildung Zeile = z, siehe unten | Forschung, nicht im Repo |
| C | FVM-Diffusion (ROADMAP-#8). | Nein, kein Wasser (keine Schwerkraft, keine Kapazitaet) | vorhanden, anderes Ticket |
| D | Flachwasser- oder Darcy-Modell mit Einheiten und Validierungsdaten. | Nein | nicht begonnen |

### Warum B die 2D-Engine nicht als Schnitt enthaelt

Im Prismengitter mit Schwerkraft entlang der Stapelachse `z` hat jede Zelle genau **einen** unteren Nachbarn
(`z - 1`). Bildet man die Zeilen der 2D-Engine auf `z` ab, muesste dieser eine Nachbar zwei ersetzen.
Gegenbeispiel: In der 2D-Engine gibt eine volle Zelle ueber zwei leeren unteren Nachbarn in einem Schritt je
`0.25` an **zwei verschiedene** Zellen ab. Mit einem unteren Nachbarn gibt es diese zwei Empfaenger nicht.
Die Aussage gilt fuer diese Abbildung. Sie ist kein Beweis, dass keine andere Einbettung existiert.
Folge: B kann das DoD von ROADMAP-#9 so nicht erfuellen und waere als `NOT_EQUIVALENT` zu fuehren.

## Entscheid (vorgeschlagen)

**Option A** erfuellt das DoD woertlich und pruefbar und wird als opt-in-Adapter gefuehrt.

1. Die planare Regel wird nicht veraendert. Sie ist durch Produzenten-Vektoren und einen
   Differentialtest gegen den Produktionscode gegatet, nicht durch einen gespiegelten Quelltext.
2. Der Schichtausgleich ist die einzige Zutat ohne Vorbild beim Produzenten. Sein Koeffizient `c` liegt in
   `[0, 1/8]`; `c = 0` ergibt unabhaengige 2D-Laeufe.
3. Masse wird als "erhalten bis auf ein hergeleitetes float32-Rundungsbudget" behauptet und exakt gemessen,
   nicht als bitgenau erhalten.
4. Keine Promotion: Die Profile tragen `support: 'opt-in-adapter'`, `step()` bleibt PLACEHOLDER (Test).

## Uebernommen aus der R02/R03-Linie

| Befund | Umsetzung hier |
|---|---|
| NR-GH3D-R03-01 gesperrte Transfers unsichtbar | Diagnose `capacityBlocked`, getrennt von `restingOnFloor` |
| NR-GH3D-R03-03 / GH-R03-04 Quelltext-Spiegelung ist keine Paritaet | Produzenten-Vektoren und Differentialtest gegen HexGol @ `cc49444` im CI |
| GH-R03-05 float32-Schritt nicht bitgenau massenerhaltend | exaktes Audit gegen Budget; Wortlaut "bis auf Rundung" |
| GH-R03-07 Testzahlen nicht summieren | `docs/WATER.md` fuehrt Gates getrennt, ohne Gesamtprozent |
| GH-R03-08 keine Physikzertifizierung | Claim-Grenzen in `docs/WATER.md` |

**Nicht uebernommen:** der R02/R03-Patch selbst. Die Buendel liegen als ZIP in Drive
(`007acc2/05_REVIEW_BUNDLE`), ihre Bytes waren in der Bausitzung nicht in den Checkout uebertragbar, und R03
stuft das Modell als `RESEARCH_ONLY` ein. Option B bleibt ein Forschungszweig mit eigenem Vertrag. Die
Archiv- und Viewer-Pruefwerkzeuge aus R03 sind ein eigenes Thema und hier nicht bewertet.

## Konsequenzen

- ROADMAP-#9 ist fuer Option A am DoD gemessen erfuellt; die Ratifizierung des Modells steht aus.
- Wer Wasser entlang der Saeulenachse will (Objekt "fuellt sich von unten"), braucht Option B oder D mit
  eigenem ADR, eigenem Vertrag und dem Status `NOT_EQUIVALENT` zur 2D-Engine.
- Die Blickrichtung im Viewer ist offen: Bei Option A steht das Hexfeld senkrecht.
  **Vorschlag umgesetzt 2026-11-27** (spielbare Datei v0.2.0, Modus "Wasser", `docs/WATER.md`): aufrechtes
  Hexfeld, Reihe 0 oben, Schichten als Tiefe, Zellen von unten gefuellt gezeichnet. Der Modus ist opt-in
  und aendert den Status dieses ADR nicht; Ratifizierung der Modellwahl und Sicht-Gate bleiben bei Marco.
- Abgrenzung: Option A ist ein Spiel-Zellautomat. Die Thermodynamik realen Wassers liegt im getrennten
  Repo `wasser-matrix` (IAPWS-95) und wird hier weder verwendet noch behauptet (`docs/WATER.md`, "Abgrenzung").
