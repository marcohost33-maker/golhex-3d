# FVM-Operator — 3D-Laplace fuer Hexprismen-Gitter

Status: **VERIFIZIERT (Code-Exec, eigener Lauf 2026-07-10)** · Quelle: cwzl-Analyse V1 (GOH 3d 4), unabhaengig nachgerechnet
Gilt ab: **L2 (Volumen)**. Gitter: gerade Prismen-Saeulen, 8 Nachbarn (6 lateral + 2 vertikal) — siehe ADR-002.

Dies ist der kanonische Diffusions-/Laplace-Operator fuer golhex-3d. Er ersetzt den aelteren
"kappa-Ausgleichsfaktor" (superseded) — die Finite-Volumen-Form ist physikalisch korrekt und
braucht keine Willkuer-Kalibrierung.

## Geometrie einer Hexprismen-Zelle (Kantenlaenge a, Hoehe h)

```
Zellvolumen           V     = (3*sqrt(3)/2) * a^2 * h
laterale Nachbarn (6)  A_xy = a * h              (Seitenflaeche)
                       d_xy = a * sqrt(3)        (Zentrum-Zentrum-Distanz)
vertikale Nachbarn (2) A_z  = (3*sqrt(3)/2)*a^2  (Deck-/Bodenflaeche = Hexflaeche)
                       d_z  = h
```

## Operator (Finite-Volumen-Diskretisierung)

```
(L u)_i = (1/V) [ sum_{j in 6 lateral} (A_xy / d_xy) (u_j - u_i)
                + sum_{k in 2 vertikal} (A_z / d_z) (u_k - u_i) ]
```

Per-Nachbar-Koeffizienten (bereits durch V geteilt):

```
c_xy = (A_xy / d_xy) / V = 2 / (9 a^2)
c_z  = (A_z  / d_z ) / V = 1 / h^2
```

Das laterale `c_xy = 2/(9 a^2)` stimmt mit dem bekannten Hexgitter-Laplace
`(2/(3 d^2)) * Summe` ueberein (mit d = d_xy = a*sqrt(3)); `c_z = 1/h^2` ist die
Standard-Zentraldifferenz in z.

## Numerische Verifikation (unabhaengiges Orakel, eigener Lauf)

- **Koeffizienten:** `c_xy = 0.2222222222` == `2/(9 a^2)`; `c_z = 1.0` == `1/h^2` (a=h=1).
- **Exakt auf Quadratfunktionen:** `L(x^2 + y^2 + z^2) = 6.000000` (Sollwert 6, analytisch).
- **Isotropie:** Fourier-Symbol/k^2 bei k=0.05 in Richtungen x / y / z / 45-Grad-xz / 30-Grad-xy
  ist richtungsgleich in fuehrender Ordnung (O(k^2), keine Anisotropie) — cwzl V1:
  0.99953 / 0.99953 / 0.99979 / 0.99983 / 0.99953.

Reproduktion: Code-Exec Python (a=h=1, axial->kartesisch, 6+2-Nachbarn), Ergebnis unabhaengig
in diesem Lauf bestaetigt (nicht nur aus der Quelle uebernommen).

## Stabilitaet — als Assert in den Solver (nicht Doku-Fussnote)

Explizite (Forward-Euler-)Diffusion ist nur unter einer Zeitschritt-Schranke stabil:

```
dt <= V / sum_j (A_ij * D_ij / d_ij)
```

Mit den V1-Koeffizienten (Diffusionskonstante D, 6 laterale + 2 vertikale Nachbarn):

```
dt <= 1 / ( (12 / (9 a^2)) * D  +  (2 / h^2) * D )
konkret bei a = h = 1:   dt <= 3 / (10 D)     ( = 0.3 fuer D = 1, verifiziert )
```

**Pflicht:** Diese Schranke steht als **Assert im Solver** (bei Ueberschreitung Fehler, kein
stiller Instabilitaets-Lauf) — nicht als Kommentar in der Doku. Dies deckt das Silent-Failure-Gate
(Negativ-/Grenzwert-Input: zu grosses dt) ab.

## Verwendung

- L2 rval-Diffusion / Wasser (masse-erhaltend) volumetrisch.
- Merge-Gates (ROADMAP #8): Erhaltungs-Test (Masse konstant bis 1e-12), Konvergenz-Test
  (dt, dt/2, dt/4), Symmetrie-Test, Isotropie-Regression (Fourier-Symbol-Check).

## Rand (no-flux) — gemessene Ordnung

Siehe `FVM_neumann_VV.md` (Issue #23):
- Matrix-Orakel: symmetrisch, genau ein Nullmodus, kein positiver Eigenwert.
- Die Stabilitaetsschranke oben haelt beweisbar auf **jedem** no-flux-Teilgebiet, weil
  `rho(-L) <= 9 c_xy + 4 c_z` gilt. Sie ist um 11 % konservativ (bei a = h = 1).
- Das 3D-Spektrum separiert exakt in lateral + vertikal.
- **z-Rand O(h^2), lateraler Zickzack-Rand O(h)**. Die O(h^2)-Aussagen dieses Dokuments gelten
  nur fuer Innenzellen.
