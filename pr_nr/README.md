# PR/NR-Register · golhex-3d

**Zweck.** Positiv-Results (PR) und Negativ-Results (NR) ernten, damit Wissen nicht fluechtig ist.

- **PR:** was funktioniert hat + warum (wiederverwendbar).
- **NR:** was gescheitert ist + Root-Cause (Wiederholungsfehler vermeiden).

Ablage: `pr_nr/PR/<slug>.md` bzw. `pr_nr/NR/<slug>.md`.

## Register

| Datum | Typ | Slug | Kurz | Root-Cause / Nutzen |
|-------|-----|------|------|---------------------|
| 2026-10-19 | NR | surface-nets-manifold-by-construction | "Vertex je Komponente ⇒ manifold" falsch | Doppelt beruehrende Patches an Schachbrett-Flaechen + Fan-Diagonale P–Q; Fuzz 160/300 bzw. 125/300 defekt |
| 2026-10-30 | NR | stale-branch-file-checkout | `git checkout <alter-dependabot-branch> -- package.json` loeschte die #26-Skripte | Ganze Datei aus einem Monate alten Branch statt nur der einen Zeile; Codex und eigener Re-Read fanden es. Nutzen: Bumps zeilengenau uebernehmen, Diff gegen `main` lesen |
| 2026-10-30 | PR | probe-merge-before-merge | Jeden PR vor dem Merge auf den AKTUELLEN `main` mergen und testen | #30 war allein gruen, auf `main` nach #21 rot (Docs-Test); verhinderte einen roten `main` |
| 2026-10-19 | PR | surface-nets-falsification-first | Fuzz + Minimalfall vor Claim | Bridge-Vertices + Fan-Apex; 0 Defekte, Negativkontrolle beisst |
