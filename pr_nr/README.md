# PR/NR-Register · golhex-3d

**Zweck.** Positiv-Results (PR) und Negativ-Results (NR) ernten, damit Wissen nicht fluechtig ist.

- **PR:** was funktioniert hat + warum (wiederverwendbar).
- **NR:** was gescheitert ist + Root-Cause (Wiederholungsfehler vermeiden).

Ablage: `pr_nr/PR/<slug>.md` bzw. `pr_nr/NR/<slug>.md`.

## Register

| Datum | Typ | Slug | Kurz | Root-Cause / Nutzen |
|-------|-----|------|------|---------------------|
| 2026-10-07 | NR | fvm-neumann-rand-erste-ordnung | Lateraler no-flux-Hexrand konvergiert nur O(h) (Eigenwerte + Eigenfunktion), Bulk/z-Rand O(h^2) | Zickzack-Randschicht hat O(1)-Abschneidefehler; keine Superkonvergenz. Nutzen: Claim-Grenze statt stiller O(h^2)-Annahme, `docs/FVM_neumann_VV.md` |
| 2026-10-19 | NR | surface-nets-manifold-by-construction | "Vertex je Komponente ⇒ manifold" falsch | Doppelt beruehrende Patches an Schachbrett-Flaechen + Fan-Diagonale P–Q; Fuzz 160/300 bzw. 125/300 defekt |
| 2026-10-30 | NR | surface-nets-geometric-self-contact | "manifold" hiess nur kombinatorisch: 64/400 Netze beruehrten sich geometrisch | Schnittpunkte bei `t` = 0/1 auf geteilten Gitterecken; erst ein exaktes geometrisches Gate machte es sichtbar. Fix `CROSSING_INSET`, Gate in `checkedBake` |
| 2026-10-30 | NR | stale-branch-file-checkout | `git checkout <alter-dependabot-branch> -- package.json` loeschte die #26-Skripte | Ganze Datei aus einem Monate alten Branch statt nur der einen Zeile; Codex und eigener Re-Read fanden es. Nutzen: Bumps zeilengenau uebernehmen, Diff gegen `main` lesen |
| 2026-10-30 | PR | probe-merge-before-merge | Jeden PR vor dem Merge auf den AKTUELLEN `main` mergen und testen | #30 war allein gruen, auf `main` nach #21 rot (Docs-Test); verhinderte einen roten `main` |
| 2026-11-10 | NR | hexgol-torus-ungerade-zeilen | Produzenten-Torus bei ungerader Zeilenzahl asymmetrisch, Konsument haette ihn als Torus akzeptiert | Paritaet (gleiche Bytes) mit Semantik gleichgesetzt; Fix: Invarianten des behaupteten Objekts pruefen |
| 2026-11-10 | PR | producer-patch-und-ci-nachbau | Golden Vectors ohne fremde Schreibrechte: Generator im unveraenderten Produzenten-Checkout am Pin, Patch + Kopien vendoren, CI rechnet am SHA nach | Jede Zahl aus Produktionscode, Produzenten-PR = Patch anwenden; Grenze: Herkunft eine Stufe unter "gemergt" |
| 2026-11-10 | NR | viewer-gpu-claim-ohne-readback | "Puffer an WebGL bitgleich" war nur an der CPU-Kopie in three gemessen | Aus dem Datenfluss abgeleitet statt am Endpunkt gemessen; Fix: WebGL2-`getBufferSubData`-Readback in G3/G11, Mutant `needsUpdate` fehlt faellt jetzt |
| 2026-11-10 | NR | viewer-box-framing-leerraum | Startansicht "eng auf die Box" fuellte das Bild nur zu ~45 % | Gate mass die Huelle (Box) statt der gerenderten Saeulen; Fix: geschlossene Einpassung auf Grundriss x Max-Hoehe, Gate ueber 300 Ticks |
| 2026-11-10 | PR | hash-csp-live-probes | Reine Hash-CSP plus Live-Proben (style/script/fetch muessen blockiert UND gemeldet werden) | Mutant `'unsafe-inline'` (R17, GHEX-17-01) faellt sofort; Vorhandensein einer CSP ist kein Beleg ihrer Wirkung |
| 2026-11-19 | NR | wasser-z-schwerkraft-kein-2d-schnitt | z-Schwerkraft auf Prismensaeulen kann die 2D-Wasser-Engine nicht als Schnitt enthalten (1 unterer Nachbar statt 2) | DoD "2D-Schnitt = 2D-Engine" vor der Modellwahl nicht gegen die Topologie geprueft. Nutzen: Schnittvertrag zuerst, dann Modell (ADR-005) |
| 2026-11-19 | PR | mutationsprobe-zeigt-vektorluecke | Mutationsprobe ueber Unit-Tests UND Produzenten-Differentialtest getrennt auswerten | Trockenschwelle `1e-5` fiel nur im Differentialtest auf, und eine neue Haertung (Kopie vor Pruefung) war zuerst unbelegt; getrennte Spalten und erwartete Ueberlebende als Liste |
| 2026-11-19 | NR | shebang-und-dynamischer-import-unter-vitest | Generator mit `#!`-Zeile und variablem `import()` liess sich in Vitest nicht laden | Vite stellt Modulen mit variablem dynamischem Import einen Hilfs-Import voran, vor die Shebang-Zeile. Nutzen: Skripte, die auch als Modul getestet werden, ohne Shebang; im Zielrepo mit dessen Toolchain testen |
| 2026-10-19 | PR | surface-nets-falsification-first | Fuzz + Minimalfall vor Claim | Bridge-Vertices + Fan-Apex; 0 Defekte, Negativkontrolle beisst |
| 2026-11-27 | PR | mutationsprobe-vor-evidenz | Mutationsprobe am neuen Wasser-Modus vor Evidenz und Doku-Zahlen: 44/51, sieben Testluecken, danach 52/52 | Gruene Tests und gruenes Browser-Gate belegen nicht, dass falscher Code faellt; Zaehler, die im Normalfall 0 bleiben, als reine Funktion testen |
| 2026-11-27 | NR | fuellstand-als-radius-wirkt-wie-nadeln | Fuellstand als Sechseck-Flaeche ergab im Schichtvolumen ein Feld duenner Staebe | Kodierung an der Formel statt am gesehenen Bild geprueft; Fix: Zelle von unten gefuellt zeichnen |
| 2026-11-27 | NR | wassermatrix-ist-nicht-golhex-wasser | "Wassermatrix" ist das Repo `wasser-matrix` (IAPWS-95), nicht das golhex-3d-Wasser | Begriff ueber den Arbeitsort gedeutet statt ueber das Namensregister; nachgefragt, Abgrenzung dokumentiert |
| 2026-12-21 | NR | detektionskontrolle-aus-zufallsseeds | Zufalls-Detektionskontrolle des HexGol-Differentials fiel ohne Codeaenderung von 7/10 auf 5/10, Gate verlangte nur > 0 | PRNG-Position haengt an der Zahl vorheriger Trajektorien; Fix: konstruktiver Zeuge je Regelpaar, 480/480 bei Tick 1 gepinnt |
| 2026-12-21 | NR | ci-pipe-ohne-pipefail | Drift-Wasserschritt `node ... \| tee` + `grep provenance` waere bei Abweichungen gruen geblieben | Runner-Standard `bash -e` ohne pipefail, Zusammenfassung vor Exit-Code geschrieben; Fix `defaults.run.shell: bash` + Waechtertest |
