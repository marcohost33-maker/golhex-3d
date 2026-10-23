# PR · surface-nets-falsification-first · 2026-10-19

**Was funktioniert hat:** erst Gate + Fuzz + Minimalfall-Suche, dann Claim.
1. Unabhaengiges Gate (`inspectMesh`) kennt den Extraktor nicht.
2. Deterministischer adversarialer Korpus (kontinuierlich, Ties auf iso, binaer ±1, anisotrop).
3. Minimalfall-Suche (kleinstes defektes Gitter) → Root-Cause in Minuten statt Stunden.
4. Negativkontrolle (klassische per-cell Surface Nets) muss auf demselben Korpus anschlagen —
   beweist, dass der Test die Defektklasse ueberhaupt sehen kann.

**Ergebnis:** Bridge-Vertices + Fan-Apex-Regel → 0 Defekte (20 000 Minimal-, 6 000 Gross-,
400 CI-Faelle); per-cell 245/400 defekt. Wiederverwendbar fuer jedes "by construction"-Claim
(Repair-Gates, Mesh-Pipelines, Tool3D-Print).
