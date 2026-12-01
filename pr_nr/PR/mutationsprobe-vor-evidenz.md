# PR · mutationsprobe-vor-evidenz · 2026-11-27

**Was funktioniert hat:** Fuer den neuen Wasser-Modus (Engine im Worker, Ansicht) lief die Mutationsprobe
(`tools/water-game-mutation-probe.mjs`) **bevor** Evidenz geschrieben und Doku-Zahlen genannt wurden. Zu dem
Zeitpunkt waren alle 28 neuen Tests gruen und das Browser-Gate W1-W9 ebenfalls.

**Befund:** Der erste Lauf fand 44 von 51 Mutanten. Die sieben Ueberlebenden waren echte Luecken:

| Mutant | Warum die gruenen Tests ihn nicht sahen | Schliessender Test |
|---|---|---|
| Audit auf falschem Gitter (`rows * layers, cols, 1`) | Es gab nie eine Budgetverletzung, also fiel ein falsches Budget nicht auf | Audit-Summe gegen `waterMassAudit` auf genau dem Gitter des Laufs, Schritt fuer Schritt |
| Budgetverletzungen nicht gezaehlt | Verletzungen kommen in echten Laeufen nicht vor | Zaehlung als reine Funktion `addWaterAudit`, Test mit kuenstlichem Audit |
| Diagnosen des ersten statt des letzten Schritts | Mehrschritt-`advance` wurde nur auf den Zustand geprueft | Stapel von 5 Schritten gegen Einzelschritte samt Diagnosen |
| Randwechsel behaelt die alte Tabelle | Nach dem Wechsel wurde nie ein Schritt gefahren | Schritt nach dem Wechsel gegen den Adapter mit Torus-Tabelle |
| Fehlgeschlagenes `init` behaelt die alte Engine | Fehler-`init` lief nur vor dem ersten gueltigen | gueltig, ungueltig, dann `advance` muss scheitern |
| Picking nimmt jedes Prisma vor der Rueckwand | Nur von vorn geprueft | Strahl von hinten: die Rueckwand-Zelle gewinnt |
| Nicht gezeichnete Instanz falsch geparkt | Nur gezeichnete Instanzen geprueft | Position der geparkten Instanz geprueft |

Nach den Ergaenzungen: 52/52.

**Warum es wirkt:** Gruene Tests und ein gruenes Browser-Gate sagen, dass der richtige Code besteht. Sie sagen
nicht, dass falscher Code faellt. Zaehler, die im Normalfall 0 bleiben (hier: Budgetverletzungen), sind nur
pruefbar, wenn die Zaehlung von der Messung getrennt ist.

**Grenze:** Mutanten von Hand gewaehlt, kein vollstaendiger Operator-Satz. `game/app.ts` (DOM, three.js) ist
nicht in der Probe; dort belegt das Browser-Gate.

**Wiederverwendbar:** Mutationsprobe vor dem Schreiben der Evidenz. Defensive Zaehler als reine Funktion
auslagern und mit kuenstlichen Eingaben testen.

**Nachtrag (Zweitlesung am selben Tag):** Die Probe deckte `game/app.ts` nicht ab, und genau dort fand ein
unabhaengiger zweiter Leser die naechste Luecke: 12 Mutanten der Bedienoberflaeche liessen das Browser-Gate
gruen (Statuszeile, Legenden, Sichtbarkeit, verspaetete Antworten). Behandlung in `docs/WATER.md`
("Unabhaengige Zweitlesung"): Gates W10-W12, Logik aus der Oberflaeche in testbare Funktionen gezogen,
eigene Probe `tools/game-app-mutation-probe.mjs`. Lehre: Was die eigene Probe ausklammert, zuerst einem
zweiten Leser geben.
