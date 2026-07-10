# NON-GOALS — golhex-3d (`ENG-06`)

Status: **verbindlich fuer v0.x** · 2026-07-10 · Quelle: cwzl-Analyse G6 (Scope-Schutzmauer), GOH 3D 3 §14/§16

Diese Datei ist die **Scope-Schutzmauer**. Sie schuetzt golhex-3d vor Scope-Creep und vor
regulatorisch/ethisch heiklem Terrain, das nicht zum Zweck (Objekte aus dem Hexfeld berechnen)
gehoert. Alles hier Genannte ist **explizit KEIN Teil von golhex-3d v0.x**.

## 1. Keine Menschen / Medizin / Bildgebung

- **Menschen, Koerper, Anatomie** sind KEIN Ziel-Objekt. golhex-3d berechnet abstrakte/
  physikalische Feld-Objekte, keine Personen.
- **MRT / CT / Ultraschall / medizinische Scans** sind KEINE Eingabe und KEIN Anwendungsfall.
- **Medizinische Diagnose, Segmentierung von Patientendaten, klinische Aussagen** sind
  ausgeschlossen. golhex-3d ist kein Medizinprodukt und macht keine Gesundheits-Claims.
- **Reale 3D-Scans von Personen/Objekten** (Photogrammetrie, Reverse Engineering realer Koerper)
  sind nicht Teil des Zwecks — das Objekt entsteht aus der Feld-Dynamik, nicht aus einem Scan.

Begruendung: Medizin/Personendaten ziehen einen voellig anderen Compliance-, Datenschutz- und
Haftungsrahmen nach sich (u.a. MDR/Gesundheitsdaten). Das steht dem Kern-Zweck (deterministische
Feld-Objekt-Berechnung) fremd gegenueber und wuerde die Schutzmauer durchbrechen. Bei jedem
Compliance/Datenschutz/Recht-Thema gilt zusaetzlich das Vero-Register.

## 2. Kein weiterer 3D-Editor / kein Hand-Modelling

golhex-3d ist **kein** interaktiver Mesh-/CAD-Editor. Objekte werden **berechnet** (Regel + Keim +
N Schritte), nicht per Vertex-Ziehen modelliert. Modellier-Werkzeuge sind Non-Goal.

## 3. Kein Neubau bestehender Engines

Kuramoto, neue CA-Regeln, neue Solver ausserhalb von CA/rval/HQST sind v0.x-Non-Goal.
Neue Dynamik-Engines sind eigene, spaetere Tickets nach explizitem Go (nicht im Grundpfad).

## 4. Keine hierarchische Aperture-7-Verfeinerung

Ein Hexagon laesst sich nicht kanten-treu in 7 Sub-Hexagone teilen (Gosper-Fraktalrand).
Hierarchische Gitter-Verfeinerung (Aperture-3/4, ISEA-Familie) ist v0.x **out of scope**
(Anti-Over-Engineering).

## 5. Kein Fixed-Point-Determinismus-Hack

Q32.32-Fixed-Point via BigInt fuer Determinismus ist Non-Goal (falsifiziert): zu langsam und
unnoetig — IEEE-754 (+,-,*,/,sqrt) ist bereits korrekt gerundet, der WASM-Kern deckt den Rest
(siehe ADR-003).

## 6. Keine echte HCP/FCC-Physik im Grundpfad

Echtes hexagonal/kubisch-dichtestes Kugelpackungs-Gitter (12 Nachbarn, trapezo-rhombisches
Dodekaeder als Zelle) ist v0.x-Non-Goal im Grundpfad — nur als spaeteres Forschungsticket
(ADR-002, ROADMAP #16).

---
*Aenderungen an dieser Mauer sind Marco-Entscheid und werden in OPEN_DECISIONS.md dokumentiert.*
