# NR · hexgol-torus-ungerade-zeilen · 2026-11-10

**Befund (gemessen am Produzenten, HexGol `buildNeighbors(R, C, "box").torus`, Blob `631c07d`):** Der
odd-r-Box-Torus ist nur fuer **gerade Zeilenzahl >= 4 und >= 3 Spalten** ein Torus. Bei ungerader
Zeilenzahl >= 3 wechselt die odd-r-Paritaet am Zeilenumbruch, die Nachbarrelation wird asymmetrisch
(5x6: 12 Einweg-Kanten). Bei 1-2 Zeilen oder Spalten treten Selbst- bzw. Doppel-Nachbarn auf.

**Wo es uns traf:** Der golhex-3d-Konsument pruefte nur "Tabelle = Produzententabelle". Die Paritaet
haette also auch fuer 5x6 gegolten, und das Profil haette dort einen Torus behauptet, der keiner ist.
Gefunden in der kritischen Selbstpruefung, nicht durch einen Test.

**Root-Cause:** Paritaet (gleiche Bytes) wurde mit Semantik (ist das ein Torus?) gleichgesetzt. Eine
Paritaetspruefung uebernimmt auch die Eigenheiten des Produzenten.

**Fix:** `assertWellFormedHexGolTorus` (Groessenregel + strukturelle Invarianten). Der Produzent bleibt
unveraendert; seine App-Voreinstellungen haben alle gerade Zeilen, der Fall ist latent. Vorbehalt im
Produzenten-README (Patch).

**Wiederverwendbar:** Neben der Paritaet die **Invarianten des behaupteten Objekts** pruefen
(Symmetrie, keine Selbst-/Doppel-Nachbarn, Erhaltung ...). Gleiche Bytes belegen Uebereinstimmung,
nicht Korrektheit.
