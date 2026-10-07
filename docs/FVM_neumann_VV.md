# FVM no-flux-Rand: Spektrum + Refinement (V&V, Issue #23)

Status: **VERIFIZIERT (eigener Lauf 2026-10-07)** · Gilt fuer: `src/core/fvm.ts::applyLaplacian()`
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

Reproduktion: `python3 -I research/fvm_neumann_oracle.py` (schreibt das JSON), danach `npm run ci`.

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
    ist <= 1.4e-10, das Helmholtz-Residuum <= 8.8e-8. Beides ist reines FD-Rauschen.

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
  vertikalem 1D-Neumann-Spektrum (Kronecker-Struktur). Abweichung <= 6e-15, fuer beide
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
- Die diskreten Eigenwerte liegen unter dem Kontinuum. Das passt zu einem effektiv um ca.
  0.23 Zellabstaende groesseren Gebiet. Diese Zahl ist eine **Schaetzung** aus dem Fit, keine
  Messgroesse.

**Ursache (Einordnung, STABIL):** Der no-flux-Rand liegt auf den Zickzack-Kanten der Hexzellen,
nicht auf der geraden Rhombuskante. Die Randschicht ist deshalb nur `O(1)`-konsistent. Gemessen ist
global erste Ordnung. Fuer zellzentrierte FV-Schemata ist bekannt, dass die globale Ordnung
zwischen `p` und `p+1` liegt, wenn der lokale Fehler die Ordnung `p` hat (Supra-/Superkonvergenz).
Hier wird empirisch die untere Grenze erreicht.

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
  die dann verwendete Randgeometrie neu gemessen werden.

## Quellen

- B. J. McCartin, "Eigenstructure of the equilateral triangle, Part II: The Neumann problem",
  Mathematical Problems in Engineering 8 (2002) 517-539 (Lame-Formeln).
- Supra-/Superkonvergenz zellzentrierter FV-Schemata: Konvergenzrate zwischen `p` und `p+1` bei
  Abschneidefehler-Ordnung `p` (arXiv:2404.04157). Klassisch: Manteuffel & White (1986).
