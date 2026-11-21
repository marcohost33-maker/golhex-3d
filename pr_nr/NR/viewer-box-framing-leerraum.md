# NR · viewer-box-framing-leerraum · 2026-11-10

**Annahme:** "Kamera auf die Bounding-Box einpassen = Feld fuellt das Bild."

**Befund (eigener Screenshot):** Das axiale 12x12-Gitter ist ein Parallelogramm. Unter 45 Grad
Azimut liegen die Ecken seiner achsenparallelen Box im leeren Raum. Die Einpassung war auf die Box
eng, das Feld fuellte aber nur etwa 45 % der Bildbreite. Die erste Fassung (Bounding-Sphere) war
noch lockerer. Der Node-Test "Box-Ecken im Frustum, Einpassung eng" war gruen und hat das Problem
nicht gezeigt: Er pruefte die Box, nicht den Inhalt.

**Root-Cause:** Das Gate mass die Ersatzgroesse (Box), nicht die eigentliche Groesse (sichtbare
Saeulen-Ecken).

**Fix:** Geschlossene Einpassung auf die Grundriss-Ecken aller Zellen bei Hoehe 0 und bei der
Anfangs-Maximalhoehe (`framePoints`, `homeView`). Ein Gate prueft dazu jede sichtbare Instanzecke der
ersten 300 Ticks gegen die Ansicht (Maximumprinzip).

**Wiederverwendbar:** Ein Sicht-Gate gehoert auf die gerenderten Objekte, nicht auf ihre Huelle.
Screenshots frueh selbst ansehen, bevor ein Test "eng" behauptet.
