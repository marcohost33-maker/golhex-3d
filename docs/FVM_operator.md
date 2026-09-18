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

## Numerische Verifikation

- **Koeffizienten:** `c_xy = 0.2222222222` == `2/(9 a^2)`; `c_z = 1.0` == `1/h^2` (a=h=1).
- **Exakt auf Quadratfunktionen:** `L(x^2 + y^2 + z^2) = 6.000000` (Sollwert 6, analytisch).
- **Planare Symmetrie:** der laterale Anteil besitzt die erwartete D6-Symmetrie.
- **Isotropie-Claim:** Der Operator ist im Klein-`k`-Grenzfall in fuehrender Ordnung isotrop,
  aber **nicht exakt rotationsinvariant bei endlicher Gitterweite/Wellenzahl**. Die diskrete
  Dispersion und Richtungsstreuung sind endlich und muessen gemessen werden.

Das ausfuehrbare Gate `tests/fvm-isotropy.test.ts` analysiert deshalb nicht mehr einen separat
hart codierten Idealstencil, sondern erzeugt reale Plane-Wave-Felder auf der Produktionsgeometrie
und misst deren Antwort mit `applyLaplacian()` an einer **Interior-/Bulk-Zelle**. Damit werden
Geometrie, Nachbar-Iterator, Indexierung und Produktionskoeffizienten des Bulk-Stencils gemeinsam
getestet. Die no-flux-Randstencils werden separat ueber Nullmodus, Massenerhaltung, diskrete Selbstadjungiertheit und negative Semidefinitheit validiert;
aus dem Plane-Wave-Gate wird fuer sie kein Isotropie-Claim abgeleitet. Der Sweep umfasst 512
quasi-uniforme 3D-Richtungen plus Diagnoseachsen und prueft sowohl `a=h=1` als auch eine
nicht-einheitliche/aspektbehaftete Geometrie `a=0.7, h=1.3`.

Die dimensionslose Wellenzahl wird mit der groessten realen Mittelpunktdistanz
`ell_max = max(sqrt(3) * a, h)` normiert. Dabei ist `a` die Hex-Seitenlaenge;
die laterale Mittelpunktdistanz ist `sqrt(3) * a`, nicht `a`. So werden
verschiedene Prismen-Aspektverhaeltnisse bei vergleichbarer diskreter Aufloesung
bewertet.

Das Gate prueft:
- kleine, aber messbare finite-`k`-Richtungsstreuung;
- den **ungeraden** Symbolanteil ueber eine zusaetzliche Sinus-Probe. Fuer einen
  zentralsymmetrischen Laplace-Stencil muss der imaginaere Anteil der komplexen
  Plane-Wave-Antwort numerisch null bleiben. Damit wird auch ein asymmetrischer
  +delta/-delta-Nachbarschaftsfehler sichtbar, den eine reine Cosinus-Probe am
  Nullphasen-Zentrum nicht erkennen wuerde;
- kleinen Fehler gegen das Kontinuums-Symbol `-|k|^2`;
- quadratischen Fehlerabfall beim Halbieren der dimensionslosen Wellenzahl
  (erwartet `O(k^2)` fuer den fuehrenden Diskretisierungsfehler);
- D6-Gleichheit fuer um 60 Grad gedrehte planare Wellen.

**Claim-Grenze:** Diese Tests validieren die asymptotische Diskretisierungseigenschaft des
implementierten **6+2-Interior-/Bulk-Operators** fuer die explizit getesteten Geometrien.
Sie belegen weder Bulk-Eigenschaften der no-flux-Randstencils, noch exakte
3D-Rotationsinvarianz bei endlicher Aufloesung, noch die physikalische Gueltigkeit eines
konkreten Materialmodells.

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
