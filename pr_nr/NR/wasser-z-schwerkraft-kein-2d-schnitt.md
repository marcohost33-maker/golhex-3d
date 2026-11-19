# NR · wasser-z-schwerkraft-kein-2d-schnitt · 2026-11-19

**Befund:** ROADMAP-#9 verlangt "2D-Schnitt reproduziert die 2D-Engine". Die naheliegende 3D-Regel fuer
das Prismengitter, Wasser faellt entlang der Stapelachse `z`, kann das unter der Abbildung
"2D-Zeile = z" nicht leisten: Dort hat jede Zelle **einen** unteren Nachbarn, in der 2D-Engine
(HexGol `stepWater`, Seitenansicht im odd-r-Gitter) **zwei**, zwischen denen der Abfluss nach freiem Platz
geteilt wird. Gegenbeispiel: eine volle Zelle ueber zwei leeren gibt in 2D je `0.25` an zwei verschiedene
Zellen ab.

**Wo es uns traf:** Die externe R02-Arbeit (007acc2) baute ein z-Schwerkraft-Kompartimentmodell und verglich
es mit einer von Hand gespiegelten 2D-Funktion. Die R03-Nachpruefung stufte das als `NOT_EQUIVALENT` und
`RELEASE_HOLD` ein. Das DoD war nie gegen die Topologie geprueft worden.

**Root-Cause:** Die Modellwahl kam vor dem Schnittvertrag. "3D-Wasser" wurde mit "Schwerkraft entlang der
Saeule" gleichgesetzt, ohne zu fragen, welche 3D-Regel die 2D-Engine ueberhaupt als Schnitt haben kann.

**Fix:** ADR-005. Geschichtetes HexGol-Wasser (Schwerkraft im Blatt, Schichtausgleich dazwischen) hat die
2D-Engine bitgleich als Schnitt (`docs/WATER.md`). Das z-Schwerkraft-Modell bleibt Forschung mit eigenem
Vertrag.

**Grenze:** Die Aussage gilt fuer die genannte Abbildung, nicht fuer jede denkbare Einbettung.

**Wiederverwendbar:** Bei "N-D-Erweiterung reproduziert die (N-1)-D-Referenz" zuerst den Schnittvertrag
festlegen (Abbildung, Nachbarschaft, Randbedingung) und pruefen, ob er erfuellbar ist. Erst dann das Modell.
