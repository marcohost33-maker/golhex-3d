# FVM no-flux-Rand: Spektrum + Refinement (V&V, Issue #23)

Status: **VERIFIZIERT (eigener Lauf 2026-10-07, Revision b)** · Gilt fuer: `src/core/fvm.ts::applyLaplacian()`
mit homogenem no-flux-Rand (fehlende Nachbarflaechen tragen null Fluss) · Autor: Coworkerz

Ergaenzt `FVM_operator.md`. Dort ist der **Bulk**-Operator belegt (Koeffizienten, Quadratfunktion,
Plane-Wave-Isotropie). Dieses Dokument belegt den **endlichen Rand**. Der Bulk-Fourier-Claim wird
dabei bewusst nicht wiederverwendet: Ein physischer Rand bricht die Rotationssymmetrie.

## Messaufbau

| Teil | Was | Wo |
|---|---|---|
| Unabhaengiges Orakel | Stencil direkt aus den Formeln neu gebaut (kein TS-Transpile), `numpy.linalg.eigh` | `research/fvm_neumann_oracle.py` |
| Evidenz (maschinenlesbar) | Spektren, Ordnungen, Richardson, Fehler pro Randklasse, Provenienz | `evidence/fvm-neumann-v1.json` |
| CI-Gate | rechnet dieselben Groessen ueber den **Produktionsoperator** und vergleicht (R2, ADR-001) | `tests/fvm-neumann.test.ts` |
| Spektral-Hilfen | Matrix-Materialisierung via `applyLaplacian(e_j)`, Jacobi-Eigenwerte, Sektor-Reduktion | `src/validation/fvm-spectral.ts` |

Provenienz des Laufs: CPython 3 + numpy 2.5.3, float64, kein PRNG (Details im JSON).

Reproduktion:
- `python3 -I research/fvm_neumann_oracle.py` schreibt das JSON.
- `python3 -I research/fvm_neumann_oracle.py --check` rechnet neu und meldet Drift (Exit 1).
- `npm run ci` fuehrt das TS-Gate aus.

**Absicherung gegen veraltete Evidenz:**
- Das JSON traegt den SHA-256 des Orakel-Skripts. Das TS-Gate bricht ab, wenn das Skript ohne
  Neuerzeugung geaendert wurde.
- Der CI-Job `oracle` rechnet die Evidenz bei jedem PR unabhaengig nach: setup-python per SHA
  gepinnt, numpy per `--require-hashes`.
- Groessen auf Rundungsrauschen-Niveau (z.B. FD-Residuen) werden gegen eine Schranke geprueft,
  nicht auf Gleichheit. Sonst wuerden libm-/SIMD-Unterschiede zwischen Hosts falschen Drift melden.

## Analytische Referenzen

- **Vertikal:** Der zellzentrierte 1D-no-flux-Operator mit `1/h^2` hat exakt die Eigenwerte
  `-(4/h^2) sin^2(pi m / (2 D))` mit Eigenvektoren `cos(pi m (z+1/2)/D)`.
  Das Kontinuum hat `-(pi m / L_z)^2`.
- **Lateral:** Die axiale `N x N`-Schicht ist ein **60-Grad-Rhombus** der Seite `s = N * d`
  (`d = sqrt(3) a` = Mittelpunktdistanz, flaechentreue Zellzuordnung). Felder, die unter der
  Spiegelung an der kurzen Diagonale `(q,r) -> (N-1-r, N-1-q)` gerade sind, loesen genau das
  **Neumann-Problem des gleichseitigen Dreiecks**. Dafuer gibt es geschlossene Eigenwerte
  (Lame, McCartin 2002): `(m^2 + m n + n^2) * 16 pi^2 / (9 s^2)`.
  - Die (1,1)-Eigenfunktion ist geschlossen als Summe dreier ebener Wellen bekannt.
  - Sie wird **nicht geglaubt, sondern geprueft:** Die Normalableitung auf allen Spiegelkanten
    ist <= 1.4e-10, das Helmholtz-Residuum <= 8.9e-8. Beides ist reines FD-Rauschen.

## Ergebnisse

### Stufe 1 — Matrix-Orakel (kleine Gitter, beide Seitenverhaeltnisse)

| Groesse | 4x3x3, a=h=1 | 3x4x4, a=0.7, h=1.3 |
|---|---|---|
| Symmetriedefekt | 0 (exakt) | 0 (exakt) |
| Max. Zeilensumme | 4.4e-16 | 4.4e-16 |
| Nullitaet (konstanter Modus) | 1 | 1 |
| Groesster Eigenwert | 3.2e-15 (Rauschen, kein positiver) | 2.7e-15 |
| Forward-Euler-Verstaerkung bei `dt_max` | -0.41 (>= -1, stabil) | -0.40 |

Die TS-Eigenwerte (Jacobi auf der materialisierten Produktionsmatrix) stimmen mit numpy auf
`1e-10 * |lambda|_max` ueberein.

**Folgerung:** Die dokumentierte explizite Schranke `dt <= 1/(D(6 c_xy + 2 c_z))` wurde fuer
Innenzellen hergeleitet. Sie ist **auch fuer den randinklusiven Operator ausreichend**, mit Reserve.

### Stufe 2 — Separabilitaet (exakt)

- Das Spektrum des vollen 3D-Operators ist **exakt** die Summe aus lateralem Spektrum und
  vertikalem 1D-Neumann-Spektrum (Kronecker-Struktur). Abweichung <= 6.3e-15, fuer beide
  Seitenverhaeltnisse.
- Vertikale Cosinus-Moden sind an **jeder** Zelle (Rand inklusive) exakte Eigenvektoren des
  Produktionsoperators.
- **Konsequenz fuer Stufe 4 (Seitenverhaeltnis):** `a` und `h` gehen nur additiv getrennt ein.
  Jeder 3D-Eigenwertfehler ist daher die Summe aus lateralem und vertikalem Fehler. Ein
  zusaetzlicher Kopplungseffekt des Seitenverhaeltnisses existiert fuer diesen Operator nicht.

### Stufe 3 — Refinement bei festem physischem Gebiet

**Vertikal (z-Rand):** beobachtete Ordnung 1.978 / 1.994 / 1.999 / 2.000 (D = 4..64).
Das ist **zweite Ordnung**, so wie fuer den Bulk-Operator.

**Lateral (Zickzack-Hexrand des Rhombus), Sektor = Dreieck:**

| N | rel. Fehler lambda_10 | rel. Fehler lambda_11 | RMS-Fehler Eigenfkt. global / innen / Rand |
|---|---|---|---|
| 4 | -1.97e-1 | -3.33e-1 | 0.194 / 0.219 / 0.185 |
| 8 | -9.24e-2 | -1.37e-1 | 0.139 / 0.117 / 0.163 |
| 16 | -4.38e-2 | -5.64e-2 | 0.081 / 0.070 / 0.109 |
| 32 | -2.12e-2 | -2.47e-2 | 0.043 / 0.040 / 0.063 |
| 64 | -1.04e-2 | -1.14e-2 | 0.022 / 0.021 / 0.034 |
| 96 | -6.88e-3 | -7.39e-3 | 0.015 / 0.014 / 0.023 |

- **Beobachtete Ordnung lambda_10:** 1.09 -> 1.08 -> 1.05 -> 1.03 -> 1.02, also **erste Ordnung**.
  Fuer lambda_11 ebenso (1.28 -> 1.07), vorasymptotisch etwas hoeher.
- **Richardson-Extrapolation erster Ordnung** trifft den Lame-Wert. Der Restfehler faellt
  4.8e-3 -> 1.5e-3 -> 4.0e-4 -> 1.4e-4 (Faktor ca. 3.5 pro Halbierung). Daraus folgt: Das Schema
  ist **konsistent** und konvergiert gegen den **richtigen** Grenzwert. Der fuehrende Fehler ist
  `C h` mit einem Rest `O(h^2)`.
- **Eigenfunktion:** Der RMS-Fehler faellt ebenfalls mit Ordnung 1 (0.48 -> 0.98, gegen 1).
  Am Rand ist er ca. 1.5x groesser als innen.
- **Lokaler Abschneidefehler** (Operator auf exakter Eigenfunktion):
  - Innen (Abstand >= 2 zum Rand) ist er `O(h^2)`: 3.9 -> 1.42 -> 0.47 -> 0.12 -> 0.056.
  - In der Randzellen-Schicht bleibt er `O(1)`: 32.5 -> 28.0 -> 26.7 -> 26.4 -> 26.4.
  - Die Randinkonsistenz wird hier also **nicht** zu zweiter Ordnung "superkonvergent" ausgemittelt.
- Die diskreten Eigenwerte liegen unter dem Kontinuum.

**Falsifikationstest: Ist der O(h)-Fehler nur ein Geometrie-Versatz? (Revision 2026-10-07b)**
Die naheliegende Alternativerklaerung lautet: Die Zickzack-Wand wirkt wie eine um `delta * d`
verschobene gerade Wand. Dann waere der Fehler eine reine Aehnlichkeits-Dilatation des Rhombus.
Daraus folgen zwei pruefbare Vorhersagen. Beide sind **verletzt**:

1. Der relative Fehler muesste fuer **alle** Moden gleich sein. Gemessen ist `N * relFehler` bei
   N=96 fuer die ersten neun Dreiecksmoden: -0.66 / -0.25 / -0.71 / -0.60 / -0.38 / -1.04 /
   -0.47 / -0.56 / -0.55. Die Spannweite betraegt 0.78.
2. Das D3-entartete Paar (1,0)/(0,1) muesste entartet bleiben. Es spaltet aber in **O(h)** auf
   (beobachtete Ordnung 0.35 -> 0.98). Ursache: Der diskrete Sektor ist kein D3-symmetrisches
   Dreieck. Zwei Kanten sind Zickzack-Waende, die dritte ist eine Spiegellinie durch die
   Zellzentren.

**Ergebnis (VERIFIZIERT):** Der O(h)-Beitrag ist ein echter, **modenabhaengiger** Randeffekt der
Zickzack-Wand und keine Umdefinition der Gebietsgroesse. Die fruehere Fit-Schaetzung "ca. 0.23
Zellabstaende Versatz" ist damit als Erklaerung **verworfen**.

**Einordnung (STABIL, Literatur):**
- Treppen-/Zickzack-Raender erzeugen bekanntermassen eine lokale **O(1)-Inkonsistenz**. Im
  Wellenfall zeigt sich das als am Rand lokalisierte, abklingende Wellen der Amplitude O(1)
  (Haeggblad & Runborg 2014; Cangellaris & Wright 1991 fuer FDTD).
- Hier: Abschneidefehler O(1) nur in der Randschicht, global O(h). Das passt zu "lokal
  inkonsistent, aber auf eine Zellschicht beschraenkt".

### Stufe 3b — nicht gitterparalleler Rand (Kreis, nur Orakel)

Frage: Konvergiert ein Zickzack-no-flux-Rand, der **keine** Gitterlinie ist, ueberhaupt zum
Neumann-Grenzwert des glatten Gebiets? Fuer Neumann-Probleme ist das nicht selbstverstaendlich.
Neumann-Spektren sind unter Gebietsstoerungen nur bei zusaetzlicher Regularitaet stabil.

- **Aufbau:** Hexzellen mit Zentrum im Einheitskreis (D6-symmetrisch). Referenz ist
  `(j'_{1,1}/R)^2` mit `j'_{1,1} = 1.84118...` (doppelt).
- Die Entartung des Paars bleibt bis auf <= 4.4e-12 erhalten. Das ist exakte D6-Darstellungstheorie
  und dient zugleich als Selbsttest: Ein frueher Explorationslauf mit abgeschnittenem
  Gitterbereich hatte genau diese Entartung gebrochen und wurde so entdeckt.
- **Gegen den nominellen Radius** ist die Konvergenz unregelmaessig: -6.8e-2, -1.7e-2, -5.8e-3,
  -1.7e-3. Die Zellmenge fluktuiert mit der Gitterpunkt-Zaehlung.
- **Gegen den flaechenaequivalenten Radius** `R_A = sqrt(N_Zellen * A_Zelle / pi)` ist die
  Konvergenz monoton: -3.3e-2, -1.4e-2, -8.9e-3, -6.4e-3. Die beobachtete Ordnung ist
  1.21 -> 1.17 -> 1.12, also gegen 1.
- **Folgerung fuer L3 (Surface Nets / echte Koerper):** Zellmasken-Raender konvergieren zum
  **richtigen** Neumann-Grenzwert, aber nur mit O(h). Der Fehler ist gegen die
  flaechen-/volumenaequivalente Geometrie zu messen, nicht gegen die nominelle. Sonst ueberdeckt
  Gitterpunkt-Rauschen die Ordnung.
- Dieser Teil laeuft **nur im Orakel**. Der Produktionsoperator hat noch keine Zellmaske.

### Stabilitaet am Rand — Beweis statt Messung (Revision 2026-10-07b)

**Satz:** Fuer **jedes** no-flux-Teilgebiet S (Box, Maske, beliebige Form) gilt
`rho(-L_S) <= 9 c_xy + 4 c_z`.

**Beweis:**
- `x^T(-L_S)x` ist die Summe von `c_ij (x_i - x_j)^2` ueber die Kanten **innerhalb** S.
- Setzt man x ausserhalb von S mit 0 fort, kommen nur nichtnegative Kantenterme hinzu. Die Form
  ist daher hoechstens die Form des unendlichen Gitters.
- Deren Maximum ist das Maximum des Fourier-Symbols:
  `c_xy * max[6 - 2(cos t1 + cos t2 + cos(t1 - t2))] + c_z * max[2 - 2 cos t3] = 9 c_xy + 4 c_z`.
  Das laterale Maximum 9 liegt am K-Punkt `t1 = -t2 = 2 pi/3`. Der Wert 12 ist unerreichbar,
  weil das Dreiecksgitter der Zellzentren nicht bipartit ist. Numerisch bestaetigt: 9.000.

**Folgerungen:**
- Die dokumentierte Schranke `dt <= 1/(D(6 c_xy + 2 c_z))` entspricht `rho <= 12 c_xy + 4 c_z`.
  Sie ist fuer jedes Teilgebiet **beweisbar stabil**.
- Sie ist aber fuer **L2-Stabilitaet** konservativ: die scharfe Schranke `dt <= 2/(D(9 c_xy + 4 c_z))`
  erlaubt bei a = h = 1 einen um 11.1 % groesseren Schritt.
- **Nicht** konservativ ist sie fuer Positivitaet: seit ENG06 R28-R36 (#27) prueft der Solver
  exakt das lokale Maximumprinzip `6 w_xy + 2 w_z <= 1`, und das ist an Innenzellen scharf.
  Ein `dt` zwischen beiden Schranken (z.B. 0.32 bei a = h = 1) ist L2-stabil, aber das
  Zentrumsgewicht wird negativ (-0.067); `diffusionStep()` lehnt es ab.
- Die K-Punkt-Mode erreicht auf einem 24x24x12-Gitter >= 90 % der scharfen Schranke (CI-Gate).
- Der Solver wird hier **nicht** geaendert. Siehe OPEN_DECISIONS.

## Claim-Grenzen (verbindlich)

- **Bulk:** `O(h^2)` und asymptotisch isotrop (siehe `FVM_operator.md` / PR #20). Gilt nur fuer Innenzellen.
- **z-Rand:** `O(h^2)` (exakt nachgewiesen).
- **Lateraler Zickzack-Rand:** **`O(h)`** fuer Eigenwerte und Eigenfunktionen. Jede randdominierte
  Groesse (Spektrum endlicher Koerper, Abklingzeiten, Randfluesse) ist daher **erste Ordnung**.
  Ein globaler "zweite Ordnung"-Claim fuer endliche Gebiete ist **nicht** zulaessig.
- **Kein "Rand-Isotropie"-Claim.** Es gibt keine Randsymmetriegruppe, die das rechtfertigen wuerde.
- Getestet ist nur das gerade Dreiecks-Sektor-Teilproblem des 60-Grad-Rhombus. Antisymmetrische
  Rhombusmoden haben keine geschlossene Referenz. Sie sind nur strukturell gedeckt (Stufen 1+2).

## Offene Folgepunkte

- Optionale Randkorrektur, um den lateralen Rand auf `O(h^2)` zu heben, z.B. eine geometrisch
  korrigierte Randflaeche/-distanz oder eine Ghost-Zelle mit Spiegelung an der geraden Kante.
  Das ist **nicht** umgesetzt: Es waere eine Operator-Aenderung mit eigenem ADR und Re-Validierung
  aller Gates (Erhaltung, Symmetrie, Stabilitaet).
- Nur nach Go: Sobald L3 (Surface Nets) echte Koerper-Raender liefert, muss die Randordnung fuer
  die dann verwendete Randgeometrie neu gemessen werden. Stufe 3b liefert dafuer die Methode
  (Referenz gegen die flaechen-/volumenaequivalente Geometrie).
- Moegliche Korrekturansaetze fuer O(h^2)-Raender (Forschung, nicht umgesetzt):
  - Embedded-Boundary-/Cut-Cell-FV mit Teilflaechen und Teilvolumen am Rand. Das ist der
    Standardweg in der Literatur fuer Poisson-Probleme in komplexer Geometrie, verlangt aber
    Volumen-/Flaechenbruchteile pro Randzelle.
  - Ein einfacherer, nur fuer gitterparallele Kanten gueltiger Weg ist eine Spiegel-Ghost-Zelle
    an der geraden Kante.

## Quellen

- B. J. McCartin, "Eigenstructure of the equilateral triangle, Part II: The Neumann problem",
  Mathematical Problems in Engineering 8 (2002) 517-539 (Lame-Formeln).
- Cut-Cell-/Embedded-Boundary-FV fuer Poisson in komplexer Geometrie: z.B. "A higher-order
  finite-volume discretization method for Poisson's equation in cut cell geometries"
  (arXiv:1411.4283).
- J. Haeggblad, O. Runborg, "Accuracy of staircase approximations in finite-difference methods
  for wave propagation", Numerische Mathematik (2014), doi:10.1007/s00211-014-0625-1
  (O(1)-Randinkonsistenz von Treppenraendern, lokalisierte Randwellen).
- A. C. Cangellaris, D. B. Wright, "Analysis of the numerical error caused by the stair-stepped
  approximation of a conducting boundary in FDTD simulations", IEEE Trans. Antennas Propag. (1991).
- **Korrektur 2026-10-07b:** Die erste Fassung zitierte hier arXiv:2404.04157 (Bakhvalov &
  Surnachev) als Beleg fuer elliptische Neumann-Superkonvergenz. Das ist **falsch zugeordnet**:
  Die Arbeit behandelt **hyperbolische** Systeme auf unstrukturierten Gittern. Der Verweis ist
  entfernt. Die Aussagen dieses Dokuments stuetzen sich auf eigene Messung und Beweis.
