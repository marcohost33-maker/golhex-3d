# CONCEPT — GolHex 3D (v0.1, reduziert)

`ENG-06 · domain:hex · verwandt: HexGol (2D-Engine), nigin-engine (Solver/Proof)`
Status: **KONZEPT v0.1 (reduzierter Start)** · 2026-07-10 · Autor: Vero
Kanon-Quellen die ich gelesen habe: `golhex v29.tsx` (Engine-Source), HexGol-Repo (`src/lib/`).
**Offen (ehrlich):** die ChatGPT/Gemini-Konzeptdocs *GOH 3D 2/3/4* + *HexGol 3D* (in cwzl) sind `.gdoc`
und ohne Drive-MCP diese Session **nicht im Volltext lesbar** — dieses v0.1 baut auf Marcos Brief +
der echten Engine; die `.gdoc`-Inhalte werden in v0.2 eingearbeitet (siehe §8).

---

## 1. Ziel (Marcos Brief)
> „Berechnen von Objekten — das Hexfeld hilft dir; werden dann immer komplexer; Nutzen von golhex-Engines."

**GolHex 3D** nutzt das **hexagonale Feld** und die bestehenden **golhex-Engines** als *Rechen-Substrat*,
um **3D-Objekte zu berechnen** — beginnend **reduziert/einfach**, dann in Stufen **immer komplexer**.
Nicht ein weiterer 3D-Editor, sondern: das Objekt **entsteht aus der Feld-Dynamik** (CA / Diffusion /
Quanten) statt es von Hand zu modellieren.

## 2. Was golhex heute schon kann (Ist, gelesen aus `golhex v29.tsx`)
Ein **2D-Hexfeld** (axiale Koordinaten q,r; 6-Nachbarschaft; Torus-Wrapping; Gitterstufen S..XXL) mit
mehreren **verifizierten Engines**:
- **Boolesche CA:** 16 Hex-Rulesets (H-Notation B/S) + **INT** (isotrop nicht-totalistisch, Callahan o/m/p —
  bei 2/3 Nachbarn zählt die *Anordnung*). Reiche, lebendige Hex-Dynamik.
- **rval (reellwertig):** 5 kontinuierliche Regeln — **Schneeflocke** (Eiskristall), **Wasser** (Masse
  erhaltend), **Anregung**, **Zahl** (Collatz-artig), **Genotyp**. Basis = Diffusion/Laplace, γ-Dämpfung.
- **HQST (Quanten):** hexagonales **Tight-Binding**, **normerhaltend** via Crank-Nicolson (unitär, Norm≈1,
  arXiv 2108.12614). Komplexe Amplituden auf dem Hexgitter.
- **12-Farb-System** (Hue-Vektoren, Komplementärpaare, Drift) als zusätzlicher Datenkanal.
Alles **deterministisch** + **paritätsgetestet** (Engine = Single Source of Truth).

## 3. Warum das Hexfeld „hilft" (die tragende Idee)
- **Isotropie:** 6 gleich weit entfernte Nachbarn → Wachstum/Diffusion ohne die Achsen-Artefakte des
  Quadratgitters. Objekte werden **runder/natürlicher** (Schneeflocke ist der Beweis).
- **Dichteste Packung in 3D:** gestapelte Hexlagen = **hexagonal-dichteste Kugelpackung (HCP)** → das
  natürlichste 3D-Voxel-Substrat (12 Nachbarn im Raum). Das Hexfeld ist die 2D-Scheibe davon.
- **Fertige, korrekte Physik:** CA (Struktur), rval (Materie/Diffusion/Erhaltung), HQST (Wellen/Quant) sind
  schon da und verifiziert — 3D **erbt** diese Engines statt sie neu zu erfinden.
- **Berechnung statt Modellierung:** ein Objekt = das Ergebnis einer Regel + Startkeim + N Schritten →
  **reproduzierbar, parametrisch, wachsend** (der „immer komplexer"-Pfad).

## 4. Engine → Objekt-Rolle (Wiederverwertung)
| golhex-Engine | Rolle in GolHex 3D |
|---|---|
| Boolesche CA / INT | diskrete **Struktur/Skelett** eines Objekts (belegte Zellen → Voxel) |
| rval Schneeflocke | **Kristall-/Wachstums-Objekte** (dendritisch, isotrop) |
| rval Wasser (erhaltend) | **volumen-/masseerhaltende** Körper (Guss/Fluss-Formen) |
| rval Zahl (Collatz) | **zahlentheoretisch getriebene** Formen (Höhe/Dichte aus Zahlfolge) |
| HQST Quanten | **Wellen-/Orbital-Objekte** (Amplitude/Phase → Fläche/Dichte) |
| 12-Farb-Kanal | **Material/Zonen** am 3D-Objekt (Farbe → Textur/Segment) |

## 5. Komplexitäts-Leiter (reduziert → komplex)
Jede Stufe baut auf der vorigen; **L0–L1 = reduzierter Start** (Repo-Erststand).
- **L0 · Ein Hex-Prisma.** Eine Hexzelle → extrudiertes 6-eckiges Prisma. Beweist Geometrie + Renderer.
- **L1 · 2D-Muster → 3D.** Ein Feldzustand (CA oder rval) → belegte Zellen als Prismen; rval-**Wert = Höhe**
  (Heightfield). *Erstes „Objekt aus dem Feld".*
- **L2 · Gestapelte Lagen (HCP-Voxel).** N Hexlagen übereinander (versetzt) → echtes 3D-Voxel-Volumen;
  Engine läuft pro Lage oder volumetrisch (3D-Nachbarschaft = 6 planar + 2·3 zwischen den Lagen).
- **L3 · rval-Oberfläche.** Diffusions-/Wasser-Feld → glatte **Iso-Fläche** (Marching auf Hexprismen) →
  organische Körper mit erhaltener Masse.
- **L4 · Wachstums-Objekte.** Schneeflocken-/Reaktions-Regel volumetrisch → **3D-Kristalle/Dendriten**,
  Schritt für Schritt komplexer (Zeit = Komplexität).
- **L5 · Quanten-Objekte.** HQST in 3D → **Orbital-/Wellen-Objekte** (Isoflächen von |ψ|², Phase = Farbe),
  normerhaltend.
- **L6 · Komposition/CSG.** Mehrere Feld-Objekte kombinieren (Vereinigung/Schnitt/Differenz) →
  **zusammengesetzte, komplexe Objekte**; parametrisch + reproduzierbar.

## 6. Architektur (reduzierter Start, wächst mit der Leiter)
```
src/hex/       axiale Geometrie + HCP-Stapel (aus HexGol hex-geom.js portiert)
src/engines/   Adapter auf die golhex-Engines (CA/rval/HQST) — KEIN Neubau, Wiederverwendung
src/object/    Feld -> 3D: Prisma-Extrusion (L0/1), Voxel (L2), Iso-Fläche (L3), CSG (L6)
src/render/    Three.js-Viewer (offline, wie Nigin-3D-Viewer: Drag/Zoom/Zurück+Schliessen)
tests/         Determinismus- + Paritäts-Tests (Feldwert == Objekt-Geometrie), Erhaltungs-Checks
```
Reduzierter Erst-Meilenstein: **L0 + L1** offline lauffähig (ein Feldzustand → 3D-Prismen-Objekt,
rval=Höhe), deterministisch, mit Viewer. Danach Stufe für Stufe die Leiter hoch.

## 7. Validierung (was „korrekt gelöst" heisst)
- **Determinismus:** gleicher Seed/Regel/Schrittzahl → bitgleiches Objekt (seeded PRNG, kein `Math.random`).
- **Engine-Parität:** das 3D-Feld muss die 2D-golhex-Engine-Ergebnisse **exakt reproduzieren** (Regression
  gegen die bestehenden `verify_parity`-Tests), bevor 3D obendrauf kommt.
- **Erhaltungssätze mitnehmen:** Wasser-Masse & HQST-Norm bleiben auch in 3D erhalten (messbarer Gate).
- **Reduziert-zuerst-Gate:** L0/L1 müssen sauber stehen (Bild + Test), bevor L2+ gebaut wird (Mockup-Gate,
  Marco = Optik/Richtung).

## 7b. Vision bestätigt aus Bildern (cwzl `Golhex- inputs physik`, gelesen 07-10)
Marcos golhex-3D-Screenshots (IMG_5338/5425/5426/5427) zeigen **exakt diese Richtung** und schärfen sie:
- Das **Hexfeld liegt als Scheibe im 3D-Koordinatensystem** (X/Y/Z-Achsen sichtbar) — nicht mehr flacher Canvas.
- **Hexzellen steigen als 3D-Prismen** aus der Ebene (graue Hex-Prismen am Rand) → bestätigt L0/L1/L2.
- **Kraft-/Fluss-Pfeile** (rote Pfeile einwärts, gelbe Energie-Beams zwischen Zellen) = die Engine-Nachbar-
  Interaktion **im Raum visualisiert** → treibt die Objekt-Bildung (Konvergenz/Divergenz).
- **„M"-Marker** auf der Scheibe = Mess-/Ankerpunkte (Messung ins 3D mitgenommen).
- Math-Fundament (IMG_5338, Wikipedia): **Interval-Exchange-Transformation** (Permutation auf Teilintervallen,
  Σλ=1, **maß-erhaltend**) — passt zur erhaltenden rval-Dynamik und liefert eine formale Objekt-Transformation.
→ v0.1-Leiter bleibt gültig; v0.2 verfeinert L1/L2 als „Hexfeld-Scheibe im 3D-Raum + Prismen-Extrusion + Kraft-Felder".

## 8. Offen / nächste Schritte
1. **`.gdoc`-Konzepte einarbeiten** (GOH 3D 2/3/4, HexGol 3D — ChatGPT/Gemini): via Drive-MCP-Session lesen
   ODER Marco fügt Text/Export bei → v0.2 gleicht dieses v0.1 mit ihrer Vision ab.
2. HexGol-`hex-geom.js`/`sim-engine.js` als Engine-Adapter portieren (Wiederverwendung, kein Neubau).
3. **L0/L1** implementieren (reduzierter Bau) + Viewer + Determinismus-Test.
4. Fleet-Härtung (LICENSE/CI/Dependabot) mit der System-Welle.

## 9. Naming / Linie
Repo `golhex-3d` (Code **ENG-06**). Dokument-Linie: *GolHex 3D* — die cwzl-Docs *GOH 3D 2 (Gemini)*,
*GOH 3D 3 (ChatGPT)*, *GOH 3d 4*, *HexGol 3D* sind die externe Ideen-Quelle (Input), dieses CONCEPT ist der
kanonische Repo-Stand. Wissenskarte-Eintrag in `Vero Meta/MATRIX_REPOS.md`.

*Vero | 2026-07-10 | v0.1 — geerdet an der Engine-Source, `.gdoc`-Vision pending. Kein Selbst-Optik-Urteil.*
