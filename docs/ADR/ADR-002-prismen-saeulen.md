# ADR-002 — Prismen-Saeulen statt HCP (Gitter fuer L2 Volumen)

Status: **ANGENOMMEN (M0)** · Entscheid **E1** · 2026-07-10 · Quelle: cwzl-Analyse F1/E1, FVM V1
Kontext: CONCEPT v0.1 (§3, L2) beschrieb "versetzt gestapelte Hexlagen = HCP" mit 12 Raum-Nachbarn
(6 planar + 2*3 zwischen Lagen). Das steht im Widerspruch zur verifizierten FVM-Mathematik, die
gerade Prismen-Saeulen mit 8 Nachbarn (6+2) annimmt. Beides gleichzeitig geht nicht.

## Problem

- Bei **echter HCP-Versetzung (ABAB-Stapel)** ist die Voronoi-Zelle **kein Hexprisma mehr**,
  sondern ein **trapezo-rhombisches Dodekaeder** (12 Flaechen). Indexing, Flaechen und Distanzen
  werden komplex; die einfache FVM-Herleitung greift nicht direkt.
- Bei **geraden Prismen-Saeulen (AA-Stapel)** bleibt die Zelle ein Hexprisma, das Indexing ist
  trivial und die FVM-Gewichte sind exakt herleitbar und verifiziert.

## Entscheid (E1): Prismen-Saeulen (AA-Stapelung, 8 Nachbarn 6+2, exakte FVM)

golhex-3d v0.x nutzt **gerade Prismen-Saeulen**: das 2D-Hexfeld (axial q,r) wird 1:1 in
z-Ebenen gestapelt, ohne Versatz. Jede Zelle hat **8 Nachbarn**: 6 lateral (planar) + 2 vertikal.

**Begruendung:**

1. **Einfaches Indexing.** Flacher 1D-Offset-Index `I(q,r,z) = z*W*H + r*W + q`
   (W = Breite, H = Hoehe des Hexfelds) — Struct-of-Arrays, cache-lokal (cwzl G1;
   Cantor-Pairing-Hashing verworfen).
2. **Verifizierte FVM.** Der 3D-Finite-Volumen-Laplace fuer Hexprismen ist numerisch verifiziert
   (Code-Exec, eigener Lauf): `L(x^2+y^2+z^2) = 6.0` exakt, Per-Nachbar-Koeffizienten
   `c_xy = 2/(9 a^2)`, `c_z = 1/h^2`. Details -> `FVM_operator.md`.
3. **Asymptotische Isotropie.** Die gemessene Antwort des produktiven 6+2-FVM-Operators ist
   im Klein-k-Grenzfall in fuehrender Ordnung richtungsunabhaengig. Bei endlicher Aufloesung
   bleiben messbare Richtungs- und Dispersionsfehler; daraus folgt kein Claim exakter
   Rotationsinvarianz oder automatisch „runder/natuerlicher“ Materialdynamik.

## Konsequenz fuer HCP/FCC

Echtes HCP/FCC-Gitter (12 Nachbarn) ist ein **optionales spaeteres Forschungsticket**
(ROADMAP #16, NUR nach explizitem Go), nicht im Grundpfad. CONCEPT §3/L2 wird in v0.2 korrigiert:
"HCP" im Grundpfad streichen bzw. als Spaeter-Option markieren. Der 12-Nachbarn-Claim aus §3
("dichteste Packung") bleibt als Motivation gueltig, ist aber v0.x nicht das implementierte Gitter.

## Alternativen (verworfen fuer v0.x)

- **Echtes HCP (ABAB, 12 Nachbarn):** physikalisch dichteste Packung, aber Zelle != Prisma,
  komplexes Indexing/FVM. -> Forschungsticket, nicht Grundpfad.
- **Kubisches Voxel-Gitter:** verliert die Hex-Isotropie (Achsen-Artefakte) — widerspricht dem
  Kern-Zweck.


## Praezisierung 2026-09-18 — Isotropie ist asymptotisch, nicht exakt bei endlicher Wellenzahl

Die fruehere Kurzformulierung „keine Anisotropie“ war zu stark. Der aktuelle 8-Nachbar-
Hexprismen-Operator ist in der **fuehrenden Klein-k-Ordnung isotrop**, besitzt aber wie
jede lokale Diskretisierung bei endlicher Wellenzahl Richtungs- und Dispersionsfehler.

Dafuer existiert jetzt ein ausfuehrbares Gate in `tests/fvm-isotropy.test.ts`:

- gemessene komplexe Plane-Wave-Antwort des **produktiven** `applyLaplacian()`-Pfads
  inklusive realem (geradem) und imaginaerem (ungeradem) Symbolanteil;
- 512 quasi-uniforme 3D-Richtungen plus exakte Diagnoseachsen;
- dimensionslose Wellenzahl `kappa = |k| * ell_max` mit
  `ell_max = max(sqrt(3)*a, h)`, also der groessten realen Nachbar-Mittelpunktdistanz;
- normierter gerader Anteil `-Re(lambda_h(k)) / |k|^2` gegen den Kontinuums-Laplace;
- bei `kappa=0.1` muss die Richtungsstreuung < `1.5e-3`, der maximale
  Dispersionsfehler < `2e-3` und der ungerade/imaginaere Anteil numerisch null bleiben;
- beim Halbieren der Wellenzahl muss sowohl Richtungsstreuung als auch
  Dispersionsfehler quadratisch abfallen (Verhaeltnis grob 4:1);
- zusaetzlich wird die exakte sechsfache planare Symmetrie des Stencils geprueft.

**Claim-Grenze:** Das Gate belegt die asymptotische Isotropie-/Konvergenzeigenschaft
des **Interior-/Bulk-Stencils** des implementierten diskreten Operators fuer die
explizit getesteten Prismen `a=h=1` und `a=0.7, h=1.3` sowie das Fehlen eines
detektierbaren ungeraden Stencil-Anteils in diesen Sweeps. Die no-flux-Randzellen
verwenden absichtlich einen anderen, fehlende-Nachbarn-behandelnden Operator und
sind durch Nullmodus/Massenerhaltung sowie boundary-inklusive Tests auf
Selbstadjungiertheit und negative Semidefinitheit (stichprobenartig), **nicht** durch dieses
Plane-Wave-Isotropie-Gate geprueft. Das Gate belegt weder exakte Rotationsinvarianz bei endlicher
Aufloesung noch die physikalische Gueltigkeit eines Materialmodells oder beliebige
ungepruefte Aspektverhaeltnisse.

Methodischer Bezug:
- Tang, Wu & Quek, *Computational Materials Science* 233 (2024), 112688,
  DOI: 10.1016/j.commatsci.2023.112688 — quantitative Anisotropieanalyse
  hexagonaler Laplace-Diskretisierungen mittels diskreter Fourier-Analyse.
- Fuer 3D-Hexprismen ist Fourier-basierte Dispersions-/Anisotropieanalyse ebenfalls
  ein etablierter Pruefpfad (FDTD-Literatur); der Test hier verwendet denselben
  Diagnosegedanken, macht aber keine Gleichsetzung der Verfahren.
