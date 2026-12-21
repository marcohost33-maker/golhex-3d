# NR · ci-pipe-ohne-pipefail · 2026-12-21

**Annahme:** "Ein `run:`-Schritt in GitHub Actions faellt, wenn ein Befehl darin faellt."

**Befund:** Ohne `shell:` laeuft ein Schritt auf Linux als `bash -e {0}`, **ohne** `pipefail` (actions/runner
ADR 0277; Doku-Widerspruch github/docs#23853). Der Schritt "Water differential consumer vs drift producer"
im Job `producer-drift` (seit #58) war `node tools/hexgol-water-differential.mjs ... | tee water.json` und
danach `grep -q '"provenance":"reproduced-after-engine-change"'`. Das Differential schreibt seine
Zusammenfassung samt `provenance` **vor** `process.exitCode = 1`; der Schritt waere also bei jeder Abweichung
gruen geblieben. Gegenprobe in der Shell: `bash -e` laeuft weiter (exit 0), `bash -eo pipefail` faellt (exit 1).
Der v3-Schritt daneben war nur zufaellig sicher (die Provenienzzeile erscheint nur ohne Drift). Bisher ist
nichts durchgerutscht: alle Laeufe des Schritts hatten 0 Abweichungen (eigene Laeufe 2026-12-21 gegen
`c22e44b`).

**Root-Cause:** Shell-Semantik des Runners angenommen statt nachgelesen; eine nachgelagerte Inhaltspruefung
(`grep`) hat eine Eigenschaft geprueft, die auch im Fehlerfall gilt. Gleiche Familie wie 007acc2 NR R7-15
("Erfolgreicher Gesamtlauf kann Pflichtjobs ueberspringen").

**Fix:** `defaults.run.shell: bash` in jeder Workflow-Datei (=> `-eo pipefail` fuer jeden Schritt).
Waechter `tests/ci-shell.test.ts`: verlangt die Voreinstellung in jeder Workflow-Datei und meldet jede Pipe
ohne pipefail; Negativkontrolle mit dem alten Drift-Schritt im Test.

**Wiederverwendbar:** In jedem Repo mit `| tee`, `| grep`, `| jq` in Workflows: `defaults.run.shell: bash`
setzen. Eine Inhaltspruefung nach einer Pipe muss etwas pruefen, das nur im Erfolgsfall gilt.
