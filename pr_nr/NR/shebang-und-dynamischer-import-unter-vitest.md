# NR · shebang-und-dynamischer-import-unter-vitest · 2026-11-19

**Befund:** Der Wasser-Generator (eine Datei fuer HexGol `scripts/` und golhex-3d `contracts/producer/`) lief
mit `node` einwandfrei, liess sich aber in HexGols Vitest-Vertragstest nicht importieren:
`Parse failure: Invalid Character '!'` in Zeile 1.

**Root-Cause:** Vite stellt Modulen, die ein `import()` mit variablem Ziel enthalten, einen Hilfs-Import voran
(`__vite__injectQuery`). Der landete **vor** der `#!/usr/bin/env node`-Zeile, und eine Shebang ist nur als
allererstes Zeichen einer Datei gueltig. Der planare v2-Generator hat ebenfalls eine Shebang, aber nur
statische Importe, deshalb fiel es dort nie auf.

**Wo es uns traf:** Erst beim Lauf mit der Toolchain des Zielrepos. Im Konsumenten-Repo (node:test, kein
Bundler) war der Fehler nicht sichtbar.

**Fix:** Keine Shebang in Skripten, die auch als Modul getestet werden; Aufruf mit `node <datei>`. Der
Engine-Pfad wird mit Pfadfunktionen gebaut.

**Wiederverwendbar:** Ein Patch fuer ein fremdes Repo gilt erst als bereit, wenn **dessen** volle Suite mit
**dessen** Toolchain gelaufen ist. "Laeuft mit node" belegt das nicht.
