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
| 2026-10-19 | PR | surface-nets-falsification-first | Fuzz + Minimalfall vor Claim | Bridge-Vertices + Fan-Apex; 0 Defekte, Negativkontrolle beisst |
