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
| 2026-10-19 | PR | surface-nets-falsification-first | Fuzz + Minimalfall vor Claim | Bridge-Vertices + Fan-Apex; 0 Defekte, Negativkontrolle beisst |
