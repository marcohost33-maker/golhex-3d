# Viewer · L1 Hexsaeulen als ein `THREE.InstancedMesh` (ROADMAP-#4/#6)

Status: **VERIFIZIERT (eigener Lauf 2026-11-10)**, Sicht-Gate offen (**Optik = Marco**) · Autor: Coworkerz

Der Renderer setzt auf den Viewer-Datenvertrag (`docs/L1_FIELD_OBJECT.md`, Abschnitt
Viewer-Datenvertrag) und den Worker-Tick-Loop auf. Es gibt ein festes `InstancedMesh` mit einer
Prismen-Geometrie. Je Tick werden nur Matrizen und Farben ueberschrieben, nichts wird neu gebaut.
Die Dynamik ist die verifizierte FVM-Diffusion (ROADMAP-#8), nicht die golhex-CA/rval-Engine:
`step()` bleibt PLACEHOLDER (ROADMAP-#5, Issue #22).

| Teil | Datei |
|---|---|
| Renderer-Kern ohne DOM (Geometrie, `applyFrame`, Startansicht) | `src/view/instanced-frame.ts` |
| Browser-App (Szene, Worker, Bedienung) | `viewer/app.ts`, `viewer/viewer.css` |
| Referenzszene (browser-tauglich, von Evidenz und Viewer geteilt) | `src/object/reference-scene.ts` |
| Offline-Einzeldatei-Build + Pin | `tools/build-viewer.mjs`, `evidence/view/viewer-build.json` |
| Browser-Gate + Evidenz + Screenshots | `tools/viewer-check.mjs`, `evidence/view/viewer-browser-chromium.json`, `evidence/view/*.png` |
| Node-Gates gegen echtes three@0.186.1 | `tests/viewer-frame.test.ts` |

## Bedienung

Ziehen dreht, das Mausrad zoomt, Rechtsklick-Ziehen verschiebt (OrbitControls, ohne Daempfung: das
Bild haengt nur von der Eingabe ab, nicht vom Frame-Takt). Die Knoepfe:

- **Start/Pause**: ein Tick je Bild, hoechstens eine Anfrage gleichzeitig.
- **Schritt**: genau ein Tick.
- **Ansicht zuruecksetzen**: Startansicht, neu eingepasst auf die aktuelle Fenstergroesse.
- **Zurueck (Tick 0)**: Neustart der Engine im Worker.
- **Schliessen**: beendet den Worker und gibt Geometrie, Material und Renderer frei.

Bauen und oeffnen: `npm run build:viewer`, danach `build/viewer/golhex-3d-viewer.html` per
Doppelklick oeffnen. Die Datei ist eine einzige HTML-Datei, laeuft ohne Server und ohne Netz.

## Entscheidungen (mit Beleg)

1. **Bounding-Sphere je Frame neu.** three berechnet `InstancedMesh.boundingSphere` fuer das
   Frustum-Culling nur, solange sie `null` ist (`three/src/math/Frustum.js`), also einmal. Nach
   neuen Matrizen ist sie veraltet, wachsende Instanzen koennen weggeschnitten werden; die
   three-Doku zu `InstancedMesh` empfiehlt daher `computeBoundingSphere()` nach Matrix-Aenderungen.
   `applyFrame` rechnet sie je Frame neu. Gate mit Negativkontrolle: three allein verfehlt eine
   hochgewachsene Instanz.
2. **Kopieren statt Puffer tauschen.** `applyFrame` schreibt in die vorhandenen Arrays
   (`set`). Die GPU-Puffer behalten ihre Identitaet, es wird nichts neu alloziert. Die verbrauchten
   Frame-Puffer gehen per `recycle` (transferiert) an den Worker zurueck.
3. **Flache Schattierung.** Die Geometrie ist nicht indiziert (60 Vertices, eine Flaechennormale je
   Dreieck). Ihre Ecken sind exakt die Template-Ecken. Kollabierte Instanzen (Hoehe 0) haben die
   Matrix 0 und werden nicht gerastert.
4. **Startansicht geschlossen und eng.** Fuer feste Blickrichtung (Azimut 45 Grad, Elevation 35 Grad)
   ist der kleinste Abstand, bei dem ein Punkt sichtbar bleibt,
   `d >= z + |x| m / tan(hfov/2)` und `d >= z + |y| m / tan(vfov/2)` (Kamerabasis rechts/oben/zurueck,
   `m` = Rand 1.06). Das Maximum ueber alle Punkte ist exakt und braucht keine Suche. Eingepasst wird
   auf die Grundriss-Ecken aller Zellen bei Hoehe 0 und bei der **Anfangs-Maximalhoehe**. Wegen des
   diskreten Maximumprinzips der FVM (ENG06 R28-R36) passt diese eine Ansicht fuer jeden Tick (Gate
   ueber 300 Ticks). *Erste Fassung:* Einpassung auf die achsenparallele Box. Deren Ecken liegen beim
   Parallelogramm-Gitter im leeren Raum, das Feld fuellte nur etwa 45 % der Breite (eigener Befund am
   Screenshot).
5. **Offline-Einzeldatei mit reiner Hash-CSP.** Zwei esbuild-Buendel (gepinnt: esbuild 0.28.2,
   three 0.186.1): der Tick-Worker (IIFE, als Text eingebettet, gestartet ueber eine Blob-URL) und die
   App. Die CSP erlaubt genau diese beiden Inline-Bloecke ueber SHA-256: `default-src 'none'`,
   `script-src 'sha256-…'`, `style-src 'sha256-…'`, `worker-src blob:`, `connect-src 'none'`. Weder
   `'unsafe-inline'` noch `'unsafe-eval'`. Das schliesst **GHEX-17-01** aus dem Cross-Family-Review
   vom 2026-11-06: R17 lieferte noch `style-src 'unsafe-inline'`. Stile setzt der Code nur ueber CSSOM
   (`element.style.x`); laut MDN `style-src-attr` blockiert die CSP das nicht, nur `style=`-Attribute
   und `cssText`. Die three-Lizenz bleibt erhalten (`legalComments: 'eof'`).
6. **R1-Build.** Das HTML ist aus dem Commit bytegleich reproduzierbar. Der SHA-256 ist gepinnt, und
   das CI prueft den Nachbau (`npm run build:viewer:check`).

## Gates

**Node** (`tests/viewer-frame.test.ts`, im CI): Die Geometrie entspricht dem Template mit nach aussen
zeigenden Normalen. Ueber 200 Ticks bleiben Mesh, Geometrie, Material und Array-Objekte dieselben
(keine Neuerzeugung), es gibt genau eine Upload-Markierung je Frame, und die Puffer sind bitgleich zum
Frame. Die Bounding-Sphere folgt dem Frame (mit der Negativkontrolle aus Entscheidung 1). Bei falscher
Laenge, falschem Typ oder NaN/Inf bricht `applyFrame` ab, bevor das Mesh beruehrt wird. Die
Startansicht ist bei Seitenverhaeltnissen 16:9, 1, 9:16 und 0.4 eng und vollstaendig und deckt alle
sichtbaren Ecken der ersten 300 Ticks ab.

**Browser** (`npm run verify:viewer`, Chromium 153 mit SwiftShader-WebGL, headless, nicht im CI):

| Gate | Pruefung | Ergebnis |
|---|---|---|
| G1 | gebautes HTML = Pin | ok |
| G2 | Tick-Loop im Web Worker (Blob-URL unter der CSP, per `file://`) | `worker` |
| G3 | Instanzpuffer des `InstancedMesh` (das, was an WebGL geht) bitgleich zur Node-Evidenz, Ticks 0/1/10/100/1000 | 5/5 |
| G4 | keine Neuerzeugung: Mesh-/Geometrie-ID, 144 Instanzen, eine GPU-Geometrie | ok |
| G5 | Szene gezeichnet (Vordergrund-Anteil, Farbanzahl) | ok |
| G6 | Ziehen und Zoomen aendern das Bild, Zuruecksetzen stellt es **pixelgleich** her | ok |
| G7 | "Zurueck (Tick 0)" = Tick-0-Frame bitgleich | ok |
| G8 | "Schliessen": GPU-Geometrien 0, Canvas entfernt | ok |
| G9 | keine CSP-Verletzung, keine Seiten- oder Konsolenfehler im Lauf | 0 |
| G10 | CSP wirksam: eingeschleustes `<style>`, `<script>` und `fetch` werden blockiert **und** gemeldet | 3/3 |
| N1 | Negativkontrolle: ein gekipptes Matrix-Bit aendert den Frame-Hash | ok |

**Mutationsprobe Browser-Gate 6/6**, jeder Mutant faellt am erwarteten Gate:
`style-src 'unsafe-inline'` (G10), Geometrie je Frame neu (G4), Zuruecksetzen ohne Wirkung (G6),
Farben in `applyFrame` veraendert (G3, G7), Worker nicht verfuegbar (G2), Schliessen gibt die
Geometrie nicht frei (G8). **Node 3/3**: Kugel nicht neu berechnet, Upload-Markierung fehlt,
Endlichkeitspruefung fehlt.

## Claim-Grenzen

- Die Bitgleichheit gilt fuer die Instanzpuffer, die an WebGL uebergeben werden, nicht fuer
  gerasterte Pixel (GPU-abhaengig). Pixel-Hashes werden nur innerhalb eines Laufs verglichen.
- Belegt ist ein Chromium-Build mit SwiftShader. Firefox, Safari und echte GPUs wurden nicht
  geprueft. Cross-Engine-R3 bleibt an ROADMAP-#14 gebunden.
- Die **Optik** (Farben, Licht, Blickwinkel, Lesbarkeit, CVD) ist **Marcos Sicht-Gate**. Die
  Screenshots `evidence/view/viewer-home-tick0.png` und `viewer-tick100.png` liegen dafuer bereit.
- Bedienung mit Touch und Tastatur ist nur ueber OrbitControls-Standards abgedeckt, ein eigener
  Geraetetest fehlt.
