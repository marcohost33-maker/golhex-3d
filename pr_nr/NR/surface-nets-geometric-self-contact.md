# NR · surface-nets-geometric-self-contact · 2026-10-30

**Annahme (unvollstaendig):** "0 Defekte" des Manifold-Gates bedeutet eine einbettbare Flaeche.
Das Gate war rein **kombinatorisch**; die Doku sagte das ehrlich, aber niemand hatte gemessen.

**Messung:** Ein exaktes geometrisches Gate (`src/mesh/self-intersection.ts`, BigInt auf den
gespeicherten Doubles) fand 64/400 Per-Component-Fuzz-Netze und die feinste Stufe der
Kugel-Verfeinerung (52 Dreieckspaare) mit Selbstberuehrung, alle an koinzidenten Vertices
(verschiedene Indizes, identische Koordinaten). `checkedBake` hatte genau diese Netze bereits mit
`FLOAT32_COLLISION` abgelehnt (79/786 in beiden Modi), also war der Export fail-closed.

**Falsifizierte Hypothese:** "Samples exakt auf `iso`" allein erklaert es nicht. Diese Samples nach
aussen zu schieben liess 63/64 Kontakte bestehen.

**Root-Cause:** Ist der Schnittparameter `t` gleich 0 oder 1 (auch nach Rundung), sitzt der
Schnittpunkt auf der Gitterecke. Die teilen bis zu sechs Dual-Zellen, deren Mittelwert-Vertices
fallen zusammen. Clamping auf die geschlossene Zelle verhindert Selbstschnitte nur
"non-manifoldness aside" (CGAL Isosurfacing_3).

**Fix:** `t` wird auf `[2^-12, 1 - 2^-12]` begrenzt. Dann ist jeder Vertex eine echte Konvexkombination
von Kanten-Innenpunkten und liegt in der offenen Zelle. Ergebnis 0/400, 0 Null-Flaechen-Dreiecke,
Golden-Hash und Konvergenzordnungen unveraendert. Die Mutation `CROSSING_INSET = 0` faellt in zwei
Tests.

**Lehre:** Kombinatorische und geometrische Gueltigkeit sind getrennte Claims; jede braucht ihr eigenes
Gate. Ein vorhandener Fail-closed-Exportcheck kann einen Defekt verdecken, statt ihn zu benennen.
