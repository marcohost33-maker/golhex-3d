# CHARTER — golhex-3d (`ENG-06`)

`domain: hex · verwandt: HexGol (2D-Engine), golhex v29 (Engine-Source), nigin-engine (Solver/Proof), Tool3D-Print (Manifold-Validierung)`
Status: **M0 Fundament** · 2026-07-10 · Basis: CONCEPT v0.1 + cwzl-Analyse 2026-07-10 (advisory, Claude Cross-Check)

---

## 1. Zweck (was golhex-3d ist)

golhex-3d **berechnet Objekte auf und aus dem Hexfeld im 3D-Raum** — reduziert startend
(ein Prisma), dann in Stufen komplexer bis zu zusammengesetzten, dynamisch gewachsenen
Koerpern. Das Objekt **entsteht aus der Feld-Dynamik** (zellulaerer Automat / Diffusion /
Quanten), es wird nicht von Hand modelliert.

Tragende Idee: das hexagonale Feld ist das **Rechen-Substrat**. Sechs gleich weit entfernte
Nachbarn geben Isotropie (Wachstum/Diffusion ohne Achsen-Artefakte des Quadratgitters);
die bestehenden, verifizierten golhex-Engines liefern die Physik.

## 2. Kern-Prinzip: Wiederverwendung, kein Neubau

golhex-3d **erbt** die verifizierten Engines aus **golhex v29 / HexGol** und baut 3D darauf,
statt Physik neu zu erfinden:

| Engine (Ist, verifiziert 2D) | Rolle in golhex-3d |
|---|---|
| Boolesche CA / INT (isotrop, Callahan) | diskrete Struktur/Skelett (belegte Zellen -> Voxel) |
| rval Schneeflocke | Kristall-/Wachstums-Objekte (dendritisch, isotrop) |
| rval Wasser (masse-erhaltend) | volumen-/masseerhaltende Koerper |
| rval Zahl (Collatz-artig) | zahlentheoretisch getriebene Formen (Hoehe/Dichte aus Zahlfolge) |
| HQST (Quanten, Crank-Nicolson, norm-erhaltend) | Wellen-/Orbital-Objekte (|psi|^2 -> Flaeche/Dichte) |
| 12-Farb-Kanal | Material/Zonen am 3D-Objekt |

Der Zugriff erfolgt ueber **Engine-Adapter** (`src/engines/`), die die golhex-v29-Logik
adaptieren — nicht kopieren-und-abaendern. Bevor 3D obendrauf kommt, muss der Adapter die
2D-Engine-Ergebnisse **bitgleich reproduzieren** (Golden-Vector-Paritaet, siehe ROADMAP-#5).

## 3. Architektur-Grundgesetz: Renderer strikt getrennt vom Zustands-Kern

- **Zustands-Kern** (`src/hex/`, `src/engines/`, `src/object/`): deterministisch, seed-getrieben,
  headless testbar. Er ist die einzige Wahrheit ueber den Zustand.
- **Renderer** (`src/render/`, Three.js offline): liest den Zustand, schreibt ihn nie.
  Optik ist Marco-Entscheid (Screenshot-Gate), nie Codie-Selbsturteil.

Diese Trennung ist die Voraussetzung fuer Reproduzierbarkeit (ADR-001), Determinismus-Hashing
und die Paritaets-Regression. Kein Render-Zustand fliesst in den Sim-Zustand zurueck.

## 4. Komplexitaets-Leiter L0 -> L6

Jede Stufe baut auf der vorigen; **L0-L1 = reduzierter Start** (erster Repo-Bau).

| Stufe | Inhalt | Engine/Verfahren |
|---|---|---|
| **L0** | ein Hex-Prisma extrudiert | Geometrie + Renderer (Beweis der Pipeline) |
| **L1** | 2D-Feldzustand -> 3D-Prismen; rval-Wert = Hoehe (Heightfield) | CA / rval, InstancedMesh |
| **L2** | Volumen: gerade Prismen-Saeulen (AA-Stapel, 8 Nachbarn 6+2), 3D-FVM | rval-Diffusion/Wasser volumetrisch |
| **L3** | Iso-Flaeche + Bake -> glatte, wasserdichte Koerper | Surface Nets + Manifold-Gate |
| **L4** | Wachstums-Objekte (Zeit = Komplexitaet) | Schneeflocken-/Reaktions-Regel volumetrisch |
| **L5** | Quanten-Objekte (Isoflaechen von |psi|^2, Phase = Farbe), norm-erhaltend | HQST-3D (Crank-Nicolson) |
| **L6** | Komposition/CSG mehrerer Feld-Objekte | parametrisch, reproduzierbar |

Gitter-Entscheid fuer L2: **Prismen-Saeulen** (nicht HCP) — siehe ADR-002. Der FVM-Operator
dafuer ist numerisch verifiziert — siehe `FVM_operator.md`.

## 5. Validierung (was "korrekt geloest" heisst)

- **Determinismus:** gleicher Seed/Regel/Schrittzahl -> bitgleicher Geometrie-Hash (seeded PRNG,
  kein `Math.random`). Stufung der Reproduzierbarkeit R1/R2/R3 -> ADR-001.
- **Engine-Paritaet:** das 3D-Feld reproduziert die 2D-golhex-Engine bitgleich (Golden Vectors),
  bevor 3D daraufkommt.
- **Erhaltungssaetze als Test-Orakel:** Wasser-Masse und HQST-Norm bleiben auch in 3D erhalten
  (messbares Merge-Gate).
- **Reduziert-zuerst-Gate:** L0/L1 stehen sauber (Bild + Test), bevor L2+ gebaut wird.

## 6. Bounded Authority / Governance

Codie baut und liefert Belege; **Equalita** ratifiziert (P0/P1 cross-family), **Data** loggt,
**Marco** entscheidet Promotion/Release und Optik. Kein Merge ohne Tests + Determinismus-Hash +
Erhaltungs-Gate + Paritaets-Regression (Querschnitt, siehe ROADMAP). Kein Self-Cert.

*golhex-3d | Charter M0 | Kern deterministisch, Renderer getrennt, Engines wiederverwendet.*
