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
getestet. Die no-flux-Randstencils werden separat ueber Nullmodus, Massenerhaltung, diskrete Selbstadjungiertheit und negative Semidefinitheit stichprobenartig geprueft (ein
zufaelliges Vektorpaar mit Toleranz, `tests/fvm.test.ts`);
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

**Umsetzung seit ENG06-Integration (2026-10-26, `tests/fvm-cfl-hardening.test.ts`):**

- Keine Toleranz: `dt <= maxStableTimeStep()` wird strikt verlangt. Die fruehere absolute
  Toleranz `8*EPSILON*max(1, maxDt)` liess bei `maxDt << 1` (Mikrometer-/Nanometer-Gitter) ein
  Vielfaches der Schranke zu.
- Massgeblich ist das **exakte** Praedikat auf den gespeicherten Gewichten
  `w_xy = (dt*D)*c_xy`, `w_z = (dt*D)*c_z`: `6*w_xy + 2*w_z <= 1`, ganzzahlig in Einheiten
  `2^-1074` (BigInt) geprueft. `maxStableTimeStep()` bildet die geschlossene Form skaliert
  (kein Ueberlauf von Summe, Rate oder Kehrwert) und senkt sie um ganze ULPs, bis das
  Praedikat gilt; `diffusionStep()` prueft dasselbe Praedikat selbst.
- Jeder angenommene Schritt erfuellt das lokale diskrete Maximumprinzip (Zelle bleibt in
  `[min, max]` ihrer geschlossenen Eingangs-Nachbarschaft). Die Differenzform bleibt der
  Normalpfad (byte-identisch); nur Zellen, die sie durch Rundung oder Ueberlauf verlaesst,
  werden in konvexer Form neu berechnet und auf die Huelle geklemmt. Diese Klemme ist
  nichtlinear und kann die Gesamtmasse um wenige ULPs verschieben.
- Grenze: die globale 8-Nachbar-Schranke ist hinreichend, nicht scharf (Randzellen haben
  weniger Nachbarn); Gewichte unterhalb `2^-1074` gehen weiterhin verloren.

## Exakte Audits gespeicherter Werte (ENG06 R37-R42)

- **Toleranz ist nicht Erhaltung.** Ein Massentest "bis 1e-12" besteht, obwohl die gespeicherte
  Summe nach einem Paired-Flux-Schritt abweicht (R38-Feld `sin(4.31 i)^2+0.001`, 3x3x3, `dt=0.25`:
  exakte relative Drift `1.0672543138229494e-17`). `src/audit/float64-mass-ledger.ts` entscheidet
  das exakt: jede endliche Double ist ein ganzzahliges Vielfaches von `2^-1074`.
- **Quotient einmal runden.** `relativeDrift` wird aus dem exakten Bruch korrekt gerundet
  (round-half-even, Subnormale, Ueberlauf); `relativeDriftStatus` trennt `underflow` (Drift != 0,
  rundet auf 0) von `exact_zero` und `overflow` (JSON `null`) von `undefined_zero_baseline`.
- **Energie ohne Toleranz.** Fuer gleiche Zellvolumina ist die Ordnung der zentrierten Energie die
  der ganzen Zahl `n*sum(b_i^2) - (sum b_i)^2`. Eine Toleranz-Schwelle liess den masse-erhaltenden
  Mutanten `[.5,.5,0] -> [.5+2^-52, .5-2^-52, 0]` durch (R42).
- **Donor-Kappung sichtbar.** Die Paired-Face-Referenz kappt am CFL-Rand gelegentlich einen
  Fluss auf das Restbudget des Spenders; dann ist der Schritt nicht mehr linear und kann von der
  Kantenreihenfolge abhaengen (R37). `diffusionStepPairedFluxWithDiagnostics()` zaehlt das,
  `rejectDonorCaps: true` lehnt ab.
- **Grenzen.** Die Audits sind O(Zellen) BigInt-Arbeit je Schritt und gehoeren in Tests/Evidenz,
  nicht in den Produktions-Tick. Energie gilt nur fuer gleiche Volumina. Gemessen ist nur, was in
  den Tests steht; keine Aussage ueber Konvergenz oder beliebige Felder.

## Verwendung

- L2 rval-Diffusion / Wasser (masse-erhaltend) volumetrisch.
- Merge-Gates (ROADMAP #8): Erhaltungs-Test (Masse konstant bis 1e-12), Konvergenz-Test
  (dt, dt/2, dt/4), Symmetrie-Test, Isotropie-Regression (Fourier-Symbol-Check).

## Rand (no-flux) — gemessene Ordnung

Siehe `FVM_neumann_VV.md` (Issue #23):
- Matrix-Orakel: symmetrisch, genau ein Nullmodus, kein positiver Eigenwert.
- Die Stabilitaetsschranke oben haelt beweisbar auf **jedem** no-flux-Teilgebiet, weil
  `rho(-L) <= 9 c_xy + 4 c_z` gilt. Sie ist fuer L2-Stabilitaet um 11 % konservativ (bei a = h = 1), fuer das seit #27 exakt
  gepruefte lokale Maximumprinzip `6 w_xy + 2 w_z <= 1` aber scharf.
- Das 3D-Spektrum separiert exakt in lateral + vertikal.
- **z-Rand O(h^2), lateraler Zickzack-Rand O(h)**. Die O(h^2)-Aussagen dieses Dokuments gelten
  nur fuer Innenzellen.
