# NR · surface-nets-manifold-by-construction · 2026-10-19

**Behauptung (falsch):** Surface Nets mit einem Vertex je Zusammenhangskomponente einer Dual-Zelle
(konsistente Flaechenpaarung, Asymptotic Decider) liefern ein kanten- und vertex-manifoldes Netz.

**Falsifikation:** deterministischer Fuzz (`fuzzCorpus`) → 160/300 Felder mit Non-Manifold-Kanten.
Minimalfall 2×1×2, Feld `[-0.3125, 0.1875, 0.8125, -0.9375]` (Innen-Zellen diagonal durch eine
Schachbrett-Flaeche verbunden).

**Root-Cause 1:** beide Nachbar-Patches beruehren die ambige Flaeche mit zwei Segmenten → zwei
parallele Dual-Kanten P–Q → im Simplizialnetz eine Kante mit 4 Dreiecken.
**Root-Cause 2 (nach Fix 1, noch 125/300):** Fan-Triangulierung ab Ringstart erzeugt die
Diagonale P–Q in allen 4 Ringen der Flaeche neu.

**Lehre:** "manifold by construction" nie ohne unabhaengiges Gate + adversarialen Korpus +
Minimalfall behaupten (ADR-003 hatte genau das verlangt). Regressionstest:
`tests/mesh.test.ts` → "regression: checkerboard face ...".
