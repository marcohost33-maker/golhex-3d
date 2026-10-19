# Surface Nets auf dem Hexprismen-Dual — Methode, Beweisskizze, Evidenz

Status: **IMPLEMENTED_ON_BRANCH** (ROADMAP-#11/#12/#13, Issue #2 "Surface-Nets-/Mesh-Export-Fixture")
· 2026-10-19 · Code: `src/mesh/` · Tests: `tests/mesh.test.ts` · Evidenz: `evidence/mesh/surface-nets-v1.json`
Umsetzung von ADR-003 E3 (Surface Nets + Vertex-Clamping + Manifold-Gate + Vertex-Splitting).

## 1. Gitter und Dual-Zellen

- **Samples** = Prismen-Zellzentren (FVM-zellzentriert, `(q, r, z)` → `axialToCartesian(q, r, a)`, `z·h`).
- Drei paarweise benachbarte Saeulen bilden ein Dreieck des planaren Dual-Gitters
  (Dreiecksgitter, Dual zum Hexgitter). Pro `(q, r)` zwei Dreiecke:
  `U = (q,r)(q+1,r)(q,r+1)`, `D = (q+1,r)(q+1,r+1)(q,r+1)`.
- **Dual-Zelle** = Dreiecksprisma ueber einer Schicht `z..z+1`: 6 Ecken, 9 Kanten,
  2 Dreiecks- + 3 Rechteck-Flaechen. Jede Gitterkante ist eine der **8 Nachbar-Achsen**
  (6 lateral + 2 vertikal) — Interpolation nur entlang dieser Achsen (ROADMAP-#11).
- Um eine Vorzeichen-wechselnde **laterale** Kante liegen 4 Dual-Zellen (→ Viereck),
  um eine **vertikale** 6 (→ Sechseck). Eine einzelne Innen-Zelle ergibt also das
  geschlossene Dual eines Hexprismas: 6 Vierecke + 2 Sechsecke, `V=12, E=18, F=8, χ=2`.
- **Virtuelles Padding:** eine Schicht `outsideValue ≥ iso` rundum → jede Flaeche ist geschlossen.

## 2. Orientierung (exakt, ohne Winkel)

`axialToCartesian` ist linear mit positiver Determinante (`√3·a · 1.5·a > 0`). Damit bleibt die
zyklische Reihenfolge von Richtungen erhalten: die Ringe um eine Kante werden mit **exakten
Integer-Kreuzprodukten in Axialkoordinaten** sortiert (Dreiecks-Schwerpunkte ×3 sind ganzzahlig).
Vertikal: CCW von +z gesehen. Lateral `a→b`: links-oben, rechts-oben, rechts-unten, links-unten
("links" = `d` um +90° um z gedreht), rechte-Hand-Normale = `a→b`. Ist `a` aussen, wird der Ring
umgedreht → Normale zeigt immer von innen (`< iso`) nach aussen.

## 3. Manifold-Konstruktion — und wie die erste Fassung falsifiziert wurde

**Fassung 1 (Vertex pro Zusammenhangskomponente).** Pro Dual-Flaeche werden die geschnittenen
Kanten gepaart (Dreieck: 0/2 Schnitte; Rechteck: 0/2/4). Mehrdeutige Rechtecke (4 Schnitte,
Schachbrett) entscheidet der **Asymptotic Decider** (Nielson & Hamann 1991): bilinearer
Sattelwert `< iso` ⇔ `g_in·g_in' > g_out·g_out'` (mit `g = f − iso`; divisionsfrei, kommutativ,
fuer beide Nachbarzellen bitgleich). Jede Schnittkante liegt auf genau 2 Flaechen der konvexen
Zelle → jede Komponente ist ein Zyklus → ein Vertex je Komponente.

> Behauptung damals: "→ kanten- und vertex-manifold". **Falsifiziert** durch den Fuzz-Korpus:
> 160/300 Zufallsfelder mit Non-Manifold-Kanten. Minimal-Gegenbeispiel (2×1×2):
> `[-0.3125, 0.1875, 0.8125, -0.9375]`.

**Root-Cause:** Verbindet der Decider die Innen-Diagonale einer Schachbrett-Flaeche, beruehrt der
Patch *beider* Nachbarzellen die Flaeche mit **zwei** Segmenten. Im reinen Dual-Netz werden das zwei
parallele Kanten P–Q — als Simplizialnetz eine Kante mit 4 Dreiecken. (Bekannte Defektklasse: in
Dual Marching Cubes die Faelle 17/20 mit gemeinsamer ambiger Flaeche.)

**Fix A — Bridge-Vertices.** Fuer genau diese Flaechen (beide Seiten haben je *einen* Vertex fuer
beide Segmente) bekommt jedes Segment einen eigenen Vertex (Mittelpunkt der zwei Schnittpunkte,
liegt auf der Flaeche), eingefuegt zwischen P und Q in den Ringen der 4 Flaechenkanten.

> Nach Fix A: noch 125/300 defekt. **Zweiter Root-Cause:** die Fan-Triangulierung ab Ringstart
> erzeugte die Diagonale P–Q in allen 4 Ringen neu.

**Fix B — Fan-Apex = Bridge-Vertex.** Ein Bridge-Vertex liegt in genau 2 Ringen; seine Diagonalen
fuehren nur zu Patches aus Zellen, die beide Kanten enthalten — das sind nur P und Q, also
Ring-Nachbarn. Ohne Bridge gilt: Diagonalen verbinden Zellen, die *genau* die Ringachse teilen,
und sind damit global eindeutig.

**Ergebnis:** 0 Defekte in 20 000 Minimalfaellen, 6 000 groesseren Feldern (69 277 ambige
Flaechen, 14 012 gebrueckt) und im CI-Korpus (400 Faelle). Negativkontrolle `vertexMode:'per-cell'`
(klassische Surface Nets) ist auf demselben Korpus in 245/400 Faellen non-manifold — das
Splitting ist tragend, nicht dekorativ.

**Vertex-Clamping** gilt per Konstruktion: Patch-Vertex = konvexe Kombination von Punkten auf
den Zellkanten (liegt im konvexen Prisma), Bridge-Vertex = Mittelpunkt auf der Flaeche.

## 4. Unabhaengiges Gate (`inspectMesh`)

Kennt den Extraktor nicht; prueft aus der rohen Dreiecksliste: Index-Bereich, degenerierte und
doppelte Dreiecke, Rand-Kanten (=1), Non-Manifold-Kanten (≥3), Orientierungs-Konsistenz
(jede 2er-Kante genau einmal je Richtung), Vertex-Link = ein Zyklus/Pfad, Komponenten,
Euler-Charakteristik je Komponente, Genus, Flaeche, Divergenz-Volumen.
Mutationskontrollen (Loch, Flip, Duplikat, Index, Degeneriert, Bow-Tie) schlagen alle an.

## 5. Messungen (eigener Lauf, `evidence/mesh/surface-nets-v1.json`)

Kugel R=4.5, feste Domaene, Verfeinerung a,h → a/2,h/2 → a/4,h/4 (a=1, h=1.5):

| Groesse | Ordnung 1→2 | Ordnung 2→4 |
|---|---|---|
| max. Vertex-Abstand | 2.11 | 1.95 |
| RMS Vertex-Abstand | 1.97 | 1.99 |
| rel. Volumenfehler | 1.94 | 2.01 |
| rel. Flaechenfehler | 1.94 | 2.05 |

Topologie: Kugel χ=2, Torus χ=0 (Genus 1), zwei Kugeln `[2, 2]`, alle geschlossen + orientiert.
GLB-Export: Khronos glTF-Validator 2.0.0-dev.3.10 → 0 Errors / 0 Warnings / 0 Infos / 0 Hints
(Golden-Fixture + 10 Fuzz-Netze; lokal ausgefuehrt, nicht im CI).

## 6. Claim-Grenzen (ehrlich)

- Topologie wird **kombinatorisch** geprueft; **geometrische Selbstdurchdringung wird nicht geprueft.**
- Vertex-Abstand ist **einseitig und vertex-gesampelt** (untere Schranke der Hausdorff-Distanz).
- Samples **exakt gleich `iso`** erzeugen zusammenfallende Schnittpunkte → Null-Flaechen-Dreiecke
  (Topologie bleibt manifold; Gate meldet `zeroAreaTriangles`). Fuer Druck-Export `iso` minimal versetzen.
- `meshHash` der Golden-Quadrik ist **R3 innerhalb node-ts** (nur `+ − × ÷ √`); SDF-/Metrikwerte
  nutzen `Math.hypot`/`Math.log` → **R2** (Evidenz-Vergleich mit rel. Toleranz 1e-9).
- GLB speichert Positionen als float32 (glTF-Pflicht); `(x,y,z) → (x,z,−y)` fuer +Y-up, Rotation mit det +1.
- ADR-003 sah die Wiederverwendung der Tool3D-Print-v1.5.1-Checks vor. Das Gate hier ist ein
  **eigenstaendiger** TS-Nachbau (Tool3D-Print-Code im Repo nicht verfuegbar); die Gegenpruefung
  gegen den Tool3D-Print-Validator (ROADMAP-#13 DoD "Score dokumentiert") bleibt **offen**.

## Quellen

- Gibson 1998, *Constrained Elastic Surface Nets* (MERL TR-98-01) — Surface Nets.
- Nielson & Hamann 1991, *The Asymptotic Decider*, Proc. IEEE Visualization '91 — Flaechen-Ambiguitaet.
- Nielson 2004, *Dual Marching Cubes*, Proc. IEEE Visualization — mehrere Dual-Vertices je Zelle.
- Schaefer, Ju & Warren 2007, *Manifold Dual Contouring*, IEEE TVCG 13(3) — Vertex-Splitting fuer Manifoldness.
- Khronos glTF 2.0 Specification (2.0.1) — GLB-Container, Accessor `min`/`max`, Alignment.
