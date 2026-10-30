# NR · fvm-neumann-rand-erste-ordnung · 2026-10-07

**Annahme (falsch):** der no-flux-Hexprismen-Operator ist auch am Rand zweiter Ordnung, weil er
im Bulk `O(h^2)` und asymptotisch isotrop ist.

**Falsifikation:** Refinement gegen die geschlossenen Neumann-Eigenwerte des gleichseitigen
Dreiecks (Lame, McCartin 2002) auf der kurzen Diagonale des axialen Rhombus: relative
Eigenwertfehler `-9.24e-2, -4.38e-2, -2.12e-2` bei N = 8/16/32, beobachtete Ordnung ~1.05-1.08.
Der z-Rand bleibt `O(h^2)`.

**Root-Cause:** der Zickzack-Rand hat in der Randschicht einen `O(1)`-Abschneidefehler; es gibt
keine Superkonvergenz, die ihn auf `O(h^2)` hebt. Die Alternativerklaerung "reiner
Geometrie-Versatz / Dilatation" ist widerlegt (`N * relFehler` modenabhaengig, D3-Paar spaltet
in `O(h)` auf).

**Lehre:** Bulk-Ordnung nie auf randdominierte Groessen (Spektrum endlicher Koerper,
Abklingzeiten, Randfluesse) uebertragen. Claim-Grenze in `docs/FVM_neumann_VV.md`; Gate:
`tests/fvm-neumann.test.ts`, Orakel `research/fvm_neumann_oracle.py --check`.
