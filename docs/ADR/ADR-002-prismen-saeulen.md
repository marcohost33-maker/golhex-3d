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
3. **Isotropie.** Fourier-Symbol/k^2 in Richtungen x/y/z/45-Grad-xz/30-Grad-xy ist richtungsgleich
   in fuehrender Ordnung (O(k^2), keine Anisotropie) — die runde/natuerliche Objekt-Bildung bleibt.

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
