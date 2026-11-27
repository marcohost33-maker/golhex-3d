# NR · wassermatrix-ist-nicht-golhex-wasser · 2026-11-27

**Annahme:** "Der Auftrag 'naechste Schritte an unserer Wassermatrix' in einer golhex-3d-Sitzung meint das
Wasser in golhex-3d (ROADMAP-#9)."

**Befund (Drive-Recherche vor dem Bau):** "Wassermatrix" ist im Vero-System der Name eines **anderen** Repos:
`wasser-matrix`, Thermodynamik realen Wassers nach IAPWS-95 (Zustands- und Phasen-Gates). In keinem Log und
keinem 007acc2-Dokument steht der Begriff fuer golhex-3d. Dazu gibt es als dritte Linie `nigin-wasserwelt`.
Die Sitzung hing an golhex-3d, der Zweigname enthielt "wassermatrix".

**Root-Cause:** Ein Begriff aus dem Auftrag wurde zunaechst ueber den Arbeitsort (Repo der Sitzung)
gedeutet statt ueber das Namensregister. Der Repo-Code enthaelt das Wort "Wasser", das reichte als
scheinbare Bestaetigung.

**Behandlung:** Nachgefragt, bevor Code entstand. Entscheid Marco 2026-11-27: nur golhex-3d; der
Wasseraspekt als 3D-Zusatz fuer das Hexfeld; Wissen sauber trennen. Umgesetzt als Modus "Wasser
(HexGol-Regel)" mit ausdruecklicher Abgrenzung (`docs/WATER.md`, "Abgrenzung: drei getrennte Wasser-Linien").
Aus `wasser-matrix` wurde nichts uebernommen.

**Wiederverwendbar:** Projektnamen aus einem Auftrag zuerst gegen die Repo-Liste und das Board pruefen.
Gleiche Alltagswoerter ("Wasser") in zwei Repos sind kein gemeinsames Modell: Ein Fuellstand im
Zellautomaten ist keine Stoffgroesse. Begriffe in Bedienoberflaeche und Doku so waehlen, dass sie nicht mit
dem anderen Repo verwechselt werden.
