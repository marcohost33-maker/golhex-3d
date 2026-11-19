# PR · mutationsprobe-zeigt-vektorluecke · 2026-11-19

**Was funktioniert hat:** Die Mutationsprobe des Wasser-Konsumenten (`docs/WATER.md`, `tools/water-mutation-probe.mjs`, 28 Mutanten) wurde je
Mutant **getrennt** gegen zwei Gates ausgewertet: die Unit-Tests (laufen ueberall) und den
Differentialtest gegen den Produzenten (braucht einen HexGol-Checkout, laeuft nur im CI-Job `producer`).

**Befund daraus:** Der Mutant "Trockenschwelle `1e-5` statt `1e-6`" fiel nur im Differentialtest auf. Der
Golden Vector enthaelt keinen Fuellstand zwischen `1e-6` und `1e-5`; ohne Produzenten-Checkout waere der
Fehler durchgegangen. Ein handgerechneter Fall knapp ueber der Schwelle schliesst die Luecke.

**Zweiter Befund (Haertung am selben Tag):** Nach dem Einbau "Zustand vor der Pruefung kopieren" ueberlebte
genau der Mutant, der die Kopie wieder entfernt. Die neuen Tests hatten die Kopie nicht belegt. Ein Test mit
einer Tabelle, deren Lesezugriffe den Puffer des Aufrufers umschreiben, schliesst das. Die Probe prueft
ausserdem zuerst, dass die unveraenderte Kopie gruen ist und jede Mutation genau einmal greift; beides hat
veraltete Stellen sofort gemeldet.

**Warum es wirkt:** Eine Gesamtquote ("26/28 gefunden") verdeckt, **welches** Gate einen Mutanten findet. Die
getrennte Spalte zeigt Abhaengigkeiten von Gates, die nicht ueberall laufen.

**Grenze:** Mutanten sind von Hand gewaehlt, kein vollstaendiger Operator-Satz. Zwei ueberlebende Mutanten
(defensive Ausgabepruefungen) sind erwartet: Sie loesen in keinem Lauf aus.

**Wiederverwendbar:** Mutationsproben je Gate ausweisen. Jeden Mutanten, den nur ein schwer erreichbares
Gate findet, mit einem lokalen Test nachziehen.
