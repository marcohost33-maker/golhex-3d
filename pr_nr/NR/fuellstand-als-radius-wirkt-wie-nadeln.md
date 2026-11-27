# NR · fuellstand-als-radius-wirkt-wie-nadeln · 2026-11-27

**Annahme:** "Fuellstand als Sechseck-Flaeche (Radius ~ sqrt(w)) ist die ehrlichste Darstellung: die Flaeche
ist proportional zur Menge."

**Befund (eigener Screenshot, vor jeder Evidenz):** Im aufrechten Blatt mit Schichten als Tiefe hat jede Zelle
eine feste Prismentiefe. Ein kleines Sechseck mit dieser Tiefe ist ein duenner, langer Stab. Nach einem
Dammbruch tragen sehr viele Zellen wenig Wasser; das Bild bestand aus einem Feld von Nadeln, in dem weder
ein Wasserspiegel noch die Richtung der Schwerkraft zu lesen war. Die Node-Tests der Geometrie waren gruen:
Sie pruefen, dass die Flaeche stimmt, nicht, ob man das Bild lesen kann.

**Root-Cause:** Die Kodierung war fuer eine Ansicht von vorn gedacht (Flaeche), gezeigt wird aber ein
Koerper von der Seite. Kleine Werte bekamen dadurch eine auffaellige Form statt wenig Gewicht.

**Fix:** Zelle **von unten gefuellt** zeichnen: Breite bleibt, Hoehe = Fuellstand, unterste Ecke fest
(`waterLevel`, `levelCentre` in `src/view/water-frame.ts`). Die Flaeche bleibt proportional zu `w`, wenig
Wasser ist ein duenner Film am Zellboden, und der Spiegel ist als Kante sichtbar. Das Picking testet das
gestauchte Prisma exakt (affine Abbildung auf das regulaere Sechseck).

**Wiederverwendbar:** Eine Kodierung an dem Bild pruefen, das der Nutzer sieht (Blickrichtung, Tiefe), nicht
an der Formel. Screenshot ansehen, bevor Gates und Evidenz fuer die Darstellung geschrieben werden.
