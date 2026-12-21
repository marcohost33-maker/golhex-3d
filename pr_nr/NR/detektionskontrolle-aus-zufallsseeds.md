# NR · detektionskontrolle-aus-zufallsseeds · 2026-12-21

**Annahme:** "Eine Detektionskontrolle mit 10 Zufallsseeds (Konsument B2/S35 gegen Produzent B2/S34) belegt, dass
der Differentialtest eine falsche Regelzuordnung findet; `caught > 0` reicht als Gate."

**Befund:** Bei Einfuehrung (2 Matrixzeilen) fing die Kontrolle 7/10, seit v3 (32 Zeilen) 5/10, ohne Aenderung an
Konsument oder Produzent. Der gemeinsame PRNG (mulberry32, Seed 20261110) wird vorher von allen
Trajektorien verbraucht; die Kontrolle sah dadurch andere Startzustaende. Die Haelfte der Seeds trennte die zwei
Regeln nicht (S4 gegen S5 wird nur sichtbar, wenn eine lebende Zelle genau 4 bzw. 5 lebende Nachbarn hat). Das
Gate `caught === 0` haette auch 1/10 akzeptiert. Die Doku nannte weiter 7/10 (Doku-Drift).

**Root-Cause:** Detektionsstaerke zufaellig gemessen statt konstruiert; Gate auf "nicht null" statt auf eine
gepinnte Quote; Messwert in der Doku nicht an die Ausgabe gebunden.

**Fix:** Konstruktiver Zeuge je geordnetem Regelpaar (480 Paare): Innenzelle mit genau k lebenden Nachbarn, k
aus der symmetrischen Differenz von B bzw. S, Zelle tot bzw. lebend. Totalistik macht den Folgezustand dieser
Zelle unabhaengig vom Rest, also muss Tick 1 abweichen. Gate: 480/480 und Paarzahl genau 480. Mutant "k+1
Nachbarn" faellt. Zufallskontrolle nur noch als Information.

**Wiederverwendbar:** Eine Detektionskontrolle konstruiert den Unterschied, den sie finden soll (Zeuge aus
der Definition der Abweichung), und pinnt die volle Quote. Zufaellige Positivkontrollen haengen an
unbeteiligtem Code (PRNG-Position) und duerfen hoechstens informieren. Verwandt: Wasser-Differential pinnt
bereits 10/10 (`tools/hexgol-water-differential.mjs`).
