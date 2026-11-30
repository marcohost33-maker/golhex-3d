# Viewer · L1 Hexsaeulen als ein `THREE.InstancedMesh` (ROADMAP-#4/#6)

Status: **VERIFIZIERT (eigener Lauf 2026-11-10, gehaertet nach kritischer Selbstpruefung am selben Tag)**, Sicht-Gate offen (**Optik = Marco**) · Autor: Coworkerz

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
| Node-Gates gegen echtes three@0.187.0 | `tests/viewer-frame.test.ts` |

## Bedienung

Ziehen dreht, das Mausrad zoomt, Rechtsklick-Ziehen verschiebt, mit Fokus auf der Flaeche verschieben
die Pfeiltasten (OrbitControls, ohne Daempfung: das Bild haengt nur von der Eingabe ab, nicht vom
Frame-Takt). Die Flaeche ist per Tab erreichbar und hat eine Rolle `img` mit Beschreibung; ein
hoefliches Live-Region-Element meldet nur diskrete Ereignisse (Schritt, Pause, Zurueck, Fehler,
Kontextverlust, Schliessen), nie jeden Tick. Die Knoepfe:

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
   three 0.187.0): der Tick-Worker (IIFE, als Text eingebettet, gestartet ueber eine Blob-URL) und die
   App. Die CSP erlaubt genau diese beiden Inline-Bloecke ueber SHA-256: `default-src 'none'`,
   `script-src 'sha256-…'`, `style-src 'sha256-…'`, `worker-src blob:`, `connect-src 'none'`. Weder
   `'unsafe-inline'` noch `'unsafe-eval'`. Das schliesst **GHEX-17-01** aus dem Cross-Family-Review
   vom 2026-11-06: R17 lieferte noch `style-src 'unsafe-inline'`. Stile setzt der Code nur ueber CSSOM
   (`element.style.x`); laut MDN `style-src-attr` blockiert die CSP das nicht, nur `style=`-Attribute
   und `cssText`. Die three-Lizenz bleibt erhalten (`legalComments: 'eof'`).
6. **R1-Build.** Das HTML ist aus dem Commit bytegleich reproduzierbar. Der SHA-256 ist gepinnt, und
   das CI prueft den Nachbau (`npm run build:viewer:check`). `.gitattributes` erzwingt LF, damit der
   Stil-Hash auch im Windows-Arbeitsklon gleich bleibt.
7. **Trusted Types** (Haertung 2026-11-10). Die CSP verlangt zusaetzlich
   `require-trusted-types-for 'script'; trusted-types golhex-worker`. Der einzige Script-Sink des
   Viewers ist `new Worker(url)`; laut MDN/WPT ist dessen URL ein `TrustedScriptURL`-Sink. Die
   Richtlinie `golhex-worker` laesst genau einmal genau die eben erzeugte Blob-URL zu. Fremde
   Richtlinien, String-URLs fuer Skripte/Worker und `script.textContent` werden abgewiesen (G10).
   `img-src` wurde entfernt (nicht gebraucht, least privilege).
8. **Jede Anfrage endet** (Haertung). Fehlerantworten und `Schliessen` weisen das wartende Promise
   ab; vorher blieb es bei einer Fehlerantwort fuer immer offen. "Belegt" ergibt sich aus der Zahl
   offener Anfragen, nicht aus einer Flagge, die eine spaete Antwort zuruecksetzen konnte.
9. **Worker-Ladefehler** (Haertung). Ein Worker kann sich erzeugen lassen und trotzdem beim Laden
   scheitern (asynchrones `error`). Vor der ersten Antwort startet der Viewer dann mit demselben
   Handler auf dem Hauptthread neu; die Frames bleiben bitgleich (G12). Vorher fing nur ein
   synchrones `throw` den Fall ab, ein asynchroner Fehler haette den Viewer leer haengen lassen.
10. **Kontextverlust** (Haertung). three verhindert beim Verlust den Default und baut bei der
    Wiederherstellung seine Puffer neu (`initGLContext` legt neue `WebGLAttributes` an, Quelle
    `three/src/renderers/WebGLRenderer.js`). Der Viewer zeichnet aber nur auf Anforderung, ohne
    Neuzeichnen bliebe die Flaeche leer. Er markiert die Instanzpuffer, zeichnet neu und meldet den
    Zustand (G11, inklusive GPU-Readback nach der Wiederherstellung).

## Gates

**Node** (`tests/viewer-frame.test.ts`, im CI): Die Geometrie entspricht dem Template mit nach aussen
zeigenden Normalen. Ueber 200 Ticks bleiben Mesh, Geometrie, Material und Array-Objekte dieselben
(keine Neuerzeugung), es gibt genau eine Upload-Markierung je Frame, und die Puffer sind bitgleich zum
Frame. Die Bounding-Sphere folgt dem Frame (mit der Negativkontrolle aus Entscheidung 1). Bei falscher
Laenge, falschem Typ oder NaN/Inf bricht `applyFrame` ab, bevor das Mesh beruehrt wird. Die
Startansicht ist bei Seitenverhaeltnissen 16:9, 1, 9:16 und 0.4 eng und vollstaendig und deckt alle
sichtbaren Ecken der ersten 300 Ticks ab.

**Browser** (`npm run verify:viewer`, Chromium der gepinnten Playwright-Version mit SwiftShader-WebGL, headless, lokal und im CI-Job `browser`;
Evidenz-Schema `golhex-viewer-browser-gate-v2`):

| Gate | Pruefung | Ergebnis |
|---|---|---|
| G1 | gebautes HTML = Pin | ok |
| G2 | Tick-Loop im Web Worker (Blob-URL unter `worker-src blob:` und Trusted Types, per `file://`) | `worker` |
| G3 | Ticks 0/1/10/100/1000: **CPU-Kopie in three und der von der GPU zurueckgelesene Instanzpuffer** (WebGL2 `getBufferSubData`) bitgleich zur Node-Evidenz | 5/5, Readback 5/5 |
| G4 | keine Neuerzeugung: Mesh-/Geometrie-ID, 144 Instanzen, eine GPU-Geometrie | ok |
| G5 | Szene gezeichnet (Vordergrund-Anteil, Farbanzahl) | ok |
| G6 | Ziehen und Zoomen aendern das Bild (gewartet wird auf die Kamera, nicht auf einen Timer), Zuruecksetzen stellt es **pixelgleich** her | ok |
| G7 | "Zurueck (Tick 0)" = Tick-0-Frame bitgleich, auch im GPU-Readback | ok |
| G8 | "Schliessen": GPU-Geometrien 0, Canvas entfernt, offene Anfrage beendet | ok |
| G9 | keine CSP-/Trusted-Types-Verletzung, keine Seiten- oder Konsolenfehler im Lauf | 0 |
| G10 | CSP wirksam: `<style>`, `<script>`, `fetch`, String-Skript-URL, String-Worker-URL und fremde TT-Richtlinie werden blockiert **und** gemeldet | 6/6, Meldungen `style-src-elem`, `connect-src`, `require-trusted-types-for`, `trusted-types` |
| G11 | WebGL-Kontext verlieren und wiederherstellen: Zustand gemeldet, Bild wieder identisch, GPU-Puffer halten den aktuellen Frame | ok |
| G12 | Worker erzeugt, aber Laden scheitert asynchron (simuliert): Rueckfall auf den Hauptthread, Tick 0 und 10 bitgleich, keine Fehler | ok |
| G13 | Telefon 390 px, Touch, dunkles Farbschema: kein horizontales Scrollen, alle Knoepfe im Bild, Ziel >= 24x24 px (WCAG 2.2 SC 2.5.8), Szene gezeichnet, Hintergrund dunkel | ok |
| G14 | axe-core 4.14.1, Regeln WCAG 2.0/2.1 A+AA: keine schwere oder kritische Verletzung | 0 (auch keine leichte) |
| N1 | Negativkontrolle: ein gekipptes Matrix-Bit aendert den Frame-Hash | ok |

Ein Gate muss scheitern, nicht haengen: Start, Kontext-Ereignisse und Kamera-Wartepunkte haben feste
Zeitgrenzen. *Befund beim Bau von G11:* `restoreContext()` direkt im Lost-Handler (Microtask
derselben Ereignis-Abarbeitung) lehnt Chromium ab ("context restoration not allowed"); die Probe
wartet deshalb eine Task.

**Mutationsprobe Browser-Gate**, jeder Mutant faellt am erwarteten Gate:
- erste Runde 6/6: `style-src 'unsafe-inline'` (G10), Geometrie je Frame neu (G4), Zuruecksetzen
  ohne Wirkung (G6), Farben in `applyFrame` veraendert (G3, G7), Worker nicht verfuegbar (G2),
  Schliessen gibt die Geometrie nicht frei (G8);
- zweite Runde (Haertung): siehe `## Haertung 2026-11-10` unten.

**Node**: Mutationsprobe 3/3 (Kugel nicht neu berechnet, Upload-Markierung fehlt,
Endlichkeitspruefung fehlt).

## Claim-Grenzen

- Die Bitgleichheit gilt fuer die Instanzpuffer (CPU-Kopie und GPU-Readback), nicht fuer gerasterte
  Pixel (GPU-abhaengig). Pixel-Hashes werden nur innerhalb eines Laufs verglichen. *Korrektur:* Die
  erste Fassung behauptete "das, was an WebGL geht", hatte aber nur die CPU-Kopie gemessen (NR
  `viewer-gpu-claim-ohne-readback`).
- axe prueft nur automatisierbare WCAG-Regeln; ein manueller Audit (Screenreader, Tastaturablauf,
  Kontrast der 3D-Szene selbst) fehlt.
- Belegt ist ein Chromium-Build mit SwiftShader. Firefox, Safari und echte GPUs wurden nicht
  geprueft: in dieser Umgebung ist nur Chromium installiert (`/opt/pw-browsers`). Cross-Engine-R3
  bleibt an ROADMAP-#14 gebunden.
- Die **Optik** (Farben, Licht, Blickwinkel, Lesbarkeit, CVD) ist **Marcos Sicht-Gate**. Die
  Screenshots `evidence/view/viewer-home-tick0.png` und `viewer-tick100.png` liegen dafuer bereit.
- Bedienung mit Touch und Tastatur ist nur ueber OrbitControls-Standards abgedeckt, ein eigener
  Geraetetest fehlt.

11. **Vollbild nur auf Nutzeraktion, fuer den ganzen Viewer** (2026-11-10, GPT-6-Adjudikation).
    `requestFullscreen` gilt dem `main`-Element mit Knoepfen, nicht nur der Zeichenflaeche: sonst
    ueberdeckt die Flaeche den Ausstiegsknopf und ein Touch-Nutzer ohne Escape-Taste kommt nicht
    mehr heraus (Mutant M13 zeigt genau das). Die Unterstuetzung wird erkannt, mit
    `webkitRequestFullscreen` als Rueckfall. iPhone-Safari bietet Element-Vollbild nur fuer
    `<video>` (WebKit-Bugtracker, caniuse "partial"), deshalb ist der Knopf dort verborgen statt
    beim Tippen zu scheitern.
12. **Lebenszyklus.** Bei `visibilitychange` -> `hidden` pausiert ein laufender Ablauf; bei
    Rueckkehr laeuft er weiter, aber nur, wenn er vorher lief. So gibt es keine Arbeit, die
    niemand sieht, und keinen Tick-Sprung.
13. **Safe-Area.** `viewport-fit=cover` plus `padding: max(Basis, env(safe-area-inset-*))` und
    `100dvh`: Inhalte liegen nicht unter Notch oder Home-Indikator. Laut MDN und WebKit sind die
    Insets ohne `viewport-fit=cover` immer 0.

**Gates zu 11-13** (Browser-Gate v3, Evidenz-Schema `golhex-viewer-browser-gate-v3`):

| Gate | Pruefung | Ergebnis |
|---|---|---|
| G15 | Vollbild per Knopf: `main` ist Vollbild-Element, alle Knoepfe liegen darin, Flaeche ueber die Breite, Bild gezeichnet; nach dem Verlassen ist das Layout pixelgleich | ok |
| G16 | Lebenszyklus: im Hintergrund pausiert, keine Ticks, bei Rueckkehr fortgesetzt. **Ereignis simuliert**: headless Chromium haelt Hintergrund-Tabs `visible` | ok |
| G18 | Worker-Absturz **nach** der ersten Antwort (Codex-Review #40): Fehler gemeldet, spaetere Anfrage weist sofort ab statt zu haengen, nichts offen, Start/Schritt/Zurueck gesperrt, Ansicht/Schliessen bleiben, Tick erhalten (kein stiller Neustart bei 0) | ok; Mutant ohne Fix: Anfrage haengt, G18 rot |
| G17 | Safe-Area mit echtem CDP-Override `Emulation.setSafeAreaInsetsOverride` (oben 47, unten 34 px, 390-px-Telefon): Polsterung = Insets, erster Knopf unter der Notch, Inhalt endet ueber dem Home-Indikator | ok |

Mutationsprobe 3/3: Vollbild nur der Zeichenflaeche (G15: Knoepfe ausserhalb), keine Pause im
Hintergrund (G16), keine Safe-Area-Polsterung (G17). *Befund beim Bau:* Zwei eigene Pruefungen
waren zu schwach und wurden vor der Probe verschaerft. Die Hoehe eines Knopfs belegt nicht, dass er
im Vollbild liegt (jetzt `fullscreenElement.contains`). Ein `||` fuer scrollende Seiten machte die
Unterkantenpruefung wirkungslos (jetzt ans Seitenende scrollen, dann messen).

## Haertung 2026-11-10 (kritische Selbstpruefung)

Geprueft wurde die erste Fassung gegen Code, Belege und die eigenen Aussagen. Befunde, jeder
geschlossen:

| # | Befund | Art | Fix | Gate |
|---|---|---|---|---|
| H1 | "Puffer an WebGL bitgleich" war nur an der CPU-Kopie gemessen | Behauptung zu stark | GPU-Readback per `getBufferSubData` | G3, G7, G11 |
| H2 | Fehlerantwort liess das wartende Promise fuer immer offen | Fehler | Abweisen bei Fehler und Schliessen | G8 |
| H3 | Asynchroner Worker-Ladefehler: leerer Viewer ohne Rueckfall | Luecke | Rueckfall auf den Hauptthread vor der ersten Antwort | G12 |
| H4 | Nach Kontextverlust blieb die Flaeche leer (Zeichnen nur auf Anforderung) | Luecke | Neuzeichnen bei `webglcontextrestored` | G11 |
| H5 | CSP ohne Trusted Types, `img-src` unnoetig offen | Haertung | TT mit einmaliger Blob-URL-Richtlinie, `img-src` entfernt | G10 |
| H6 | Keine Tastaturbedienung der Flaeche, kein zugaenglicher Name, kein Zustand am Start-Knopf | Barrierefreiheit | `tabIndex`, Rolle `img` + Beschreibung, Pfeiltasten, `aria-pressed`, Live-Region | G14 |
| H7 | Nur ein Viewport und helles Schema geprueft | Testluecke | Telefon/Touch/dunkel | G13 |
| H8 | Zoom-Pruefung wartete 50 ms statt auf das Ereignis; Haenger statt Fehler moeglich | Testrobustheit | Warten auf die Kamera, feste Zeitgrenzen | G6 |
| H10 | (Codex-Review #40, 2026-11-19) Worker-Fehler nach der ersten Antwort liess `port` auf den beendeten Worker zeigen; neue Anfragen blieben fuer immer offen | Fehler | `failPort`: Port als ausgefallen markiert, Anfragen weisen sofort ab, Simulationsknoepfe gesperrt | G18 |
| H9 | Oberflaeche ohne Umlaute, Build-Kennung unsichtbar | Qualitaet | Umlaute in der UI, Kennung im Fuss | - |

**Mutationsprobe der neuen Gates 6/6**, jeder Mutant faellt am erwarteten Gate:
`needsUpdate` fehlt, CPU-Kopie korrekt, GPU veraltet (G3, dazu G5/G6/G7/G11/G13); kein
Neuzeichnen nach Wiederherstellung (G11); kein Rueckfall bei Ladefehler (G12, als Zeitgrenze statt
Haenger); keine TT-Richtlinie (G2, G9, G12, G13); 20-px-Knoepfe (G13); Flaeche ohne Namen
(G14 `role-img-alt`, schwer).

## Spielbare Datei v0.1.0 (2026-11-22)

Neben dem Viewer gibt es eine spielbare Einzeldatei: `npm run build:game` schreibt
`build/game/golhex-3d-v<version>.html` (Version aus `package.json`, sichtbar in Titel, Kopf und Fuss),
gepinnt in `evidence/game/game-build.json`, im CI nachgebaut (`build:game:check`). Der Viewer und sein Pin
bleiben unveraendert. Seit v0.1.1 (Codex-Runde auf #45): Picking ueber den Sichtstrahl, sichtbare Saeulen
vor der Bodenebene (`pickRay`), und Feldstart + Zufallsfuellung als eine atomare `init`-Nachricht
(`tests/game-pick-start.test.ts`). Das Browser-Gate unten war der Lauf an v0.1.0; die Evidenzdatei
`evidence/game/game-browser-chromium.json` beschreibt seit 2026-11-27 den Lauf an v0.2.0 (Abschnitt "Modus Wasser").

| Teil | Datei |
|---|---|
| Spiel-App (Szene, Bedienung, Zeichnen, Tastatur) | `game/app.ts`, `game/game.css` |
| CA-Engine im Worker (Protokoll `golhex-ca-protocol-v1`) | `src/worker/ca-engine.ts` |
| Worker-Router CA + FVM, Hauptthread-Rueckfall | `src/worker/game-handler.ts`, `src/worker/game-worker.ts` |
| Saeulen, Boden, Picking (odd-r, exakte Umkehrung) | `src/view/ca-frame.ts` |
| Paritaetsvektoren v3 + Generator | `contracts/golhex-planar-golden-v3/`, `contracts/producer/generate-planar-golden-v3.mjs` |
| Node-Gates | `tests/ca-engine.test.ts`, `tests/hexgol-planar-v3-parity.test.ts` |
| Browser-Gate, Evidenz, Screenshots | `tools/game-check.mjs`, `evidence/game/` |

**Dynamik.** Modus Spiel: die 16 totalistischen HexGol-Regeln auf HexGols odd-r-Feld (Rand oder Torus),
jeder Tick durch `stepHexGolPlanar()`, nur Zeilen der Paritaetsmatrix. Das ist das **ebene** HexGol-Leben
als 3D-Saeulen, kein dreidimensionaler Automat; `simulation.ts::step()` bleibt PLACEHOLDER (Issue #22).
Modus Diffusion: die FVM-Diffusion dieses Viewers, unveraendert.

**Belege.** Node: fuer alle 32 Zeilen wird der 24x24-Start des v3-Vektors ueber das Worker-Protokoll
geladen und Tick fuer Tick gefahren, nach jedem Tick ist der Zustands-Hash gleich dem des Produzenten
(HexGol `stepLife` @ `631c07d`). Diskriminierung (Werkzeug `diskriminierung.py`, Lauf
`DK-20261122T124134-69ab9fbd4b1a`, 4/4): Spiel ohne Engine, Regelwechsel wirkungslos, Port hart auf
B2/S34, fehlende Alters-Saettigung, jeder Mutant macht die Tests rot. Browser (`node tools/game-check.mjs`,
Chromium + SwiftShader, headless, lokal und im CI-Job `browser`): G1 Pin, G2 Worker, G3 Paritaet im Browser (32 Profile x
65 Zustaende), G4 Klick, G5 Tipp, G6 Malen, G7 Tastatur, G8 Knoepfe/Auswahl, G9 Hoehenmodus, G10
FVM-Modus und zurueck, G11 keine CSP-/Konsolenfehler und CSP wirksam, G12 Szene gezeichnet, G13 Telefon
390 px dunkel, G14 axe ohne schwere Verletzung, G15 reduzierte Bewegung, G16 Version sichtbar, N1
Gegenprobe (B2/S35 gegen den B2/S34-Vektor muss abweichen).

**Grenzen.** Ein Chromium mit SwiftShader; kein Geraetetest (Touch emuliert), kein manueller
Screenreader-Audit, Firefox/Safari ungeprueft. Die Optik ist Marcos Sicht-Gate
(`evidence/game/*.png`). INT-Regeln, Farbmodi und Modifier von HexGol sind nicht dabei (Issue #22
Stufen 3-5). *Befund beim Bau:* Der erste Gate-Lauf verwarf alle Mausklicks (G4 0/5), der zweite nahm
sie an, ohne Codeaenderung dazwischen. Die Ursache ist nicht belegt; Vermutung: die damalige
600-ms-Grenze fuer einen Tipp auf einem belasteten Hauptthread. Seither gilt jedes unbewegte Antippen
(Bewegung > 6 px = Drehen); der Lauf danach war gruen. Ein einzelner gruener Lauf schliesst eine
Flake nicht aus.

## Spielbare Datei v0.2.0: Modus Wasser (2026-11-27)

Dritter Modus neben "Spiel" und "Diffusion": die HexGol-Wasserregel als geschichtetes Volumen
(ROADMAP-#9, Fachdoku und Belege `docs/WATER.md`, Abschnitt "Anbindung an Worker und spielbare Datei").
Derselbe Worker, dieselbe Hash-CSP, dieselbe Einzeldatei (`build/game/golhex-3d-v0.2.0.html`, Pin
`evidence/game/game-build.json`). Die Modi "Spiel" und "Diffusion" sind unveraendert.

| Teil | Datei |
|---|---|
| Wasser-Engine im Worker (Protokoll `golhex-water-protocol-v1`) | `src/worker/water-engine.ts` |
| Ansicht, Picking, Startansicht | `src/view/water-frame.ts` |
| Node-Gates, Mutationsprobe | `tests/water-engine.test.ts`, `tests/water-frame.test.ts`, `tools/water-game-mutation-probe.mjs` |

**Was man sieht.** Das Hexfeld steht aufrecht (die Schwerkraft der Regel wirkt entlang der Reihen), die
Schichten liegen als Tiefe hintereinander, dahinter eine Rueckwand aus Kacheln. Jede Zelle ist von unten
bis zu ihrem Fuellstand gefuellt gezeichnet; Flaeche und Farbe zeigen den Fuellstand. Das ist der
Vorschlag zur in ADR-005 offenen Blickrichtung; der Entscheid und das Sicht-Gate liegen bei Marco.

**Bedienung.** Auswahl "Modus: Wasser" blendet eigene Felder ein: Rand (Becken oder seitlich umlaufender
Torus), Groesse 16/24/32, Schichten 1/4/8, Schichtausgleich 0, 1/16, 1/8, Szene (Tropfen, Dammbruch,
Zufall, Leer). Start/Pause/Schritt/Tempo wie im Spiel. Klick, Tipp oder Eingabetaste fuellt eine Zelle
durch alle Schichten oder leert sie, "Malen" zieht Striche, "Zufall" und "Leeren" wechseln die Szene.
Die Statuszeile zeigt Tick, Wassermenge, Rand, Schichten, Ausgleich, das Mengen-Audit ("n Schritte, k
ausserhalb des Rundungsbudgets") und ob alle Schichten gleich sind. Beim Moduswechsel bleiben
Spielfeld und Wasservolumen erhalten.

**Browser-Gate** (`node tools/game-check.mjs`, jetzt 30 Gates: G1-G16, N1, W1-W12, WN1; Lauf an v0.2.0, Evidenz
`evidence/game/game-browser-chromium.json`, Screenshots `evidence/game/game-water*.png`): W1 Paritaet
im Worker im Browser gegen den kanonischen HexGol-Wasservertrag (2 Zeilen x 13 Checkpoints, Bitmuster,
Hash, Massendiagnose), W2 Schnittparitaet (4 Schichten, Ausgleich 1/8), WN1 Negativkontrollen, W3
Mengen-Audit ueber 300 Schritte, W4 Klick, W5 Malen und Tastatur, W6 Auswahlfelder und Szenen, W7
Moduswechsel (auch Boden, Rueckwand, Legenden, Cursor), W8 gezeichnete Instanzen, W9 Telefon mit Tipp,
W10 Statuszeile und Legende gegen den Engine-Zustand, W11 verspaetete Antworten und Anfragen unterwegs,
W12 keine Wartebedingung im Zeitlimit. W10-W12 stammen aus der unabhaengigen Zweitlesung (`docs/WATER.md`);
die Gegenprobe `tools/game-app-mutation-probe.mjs` (15 Mutanten in `game/app.ts`, je ein Gate-Lauf) fand 15/15.
G13/W9 messen nur die **sichtbaren**
Bedienelemente (die Felder des anderen Modus sind ausgeblendet); G14 (axe) laeuft zusaetzlich im
Wasser-Modus, Desktop und Telefon.

**Grenzen.** Wie oben (ein Chromium mit SwiftShader, Touch emuliert, kein Screenreader-Audit). Ein
Spiel-Zellautomat, keine Stroemungsphysik und keine Stoffdaten (`docs/WATER.md`, "Abgrenzung"). Der
Schichtausgleich ist eine Zutat dieses Repos ohne Vorbild beim Produzenten. Klicks wirken immer durch
die ganze Tiefe; eine einzelne Schicht laesst sich im Spiel nicht gezielt fuellen (ungleiche Schichten
kommen aus den Szenen "Tropfen" und "Zufall"). Von hinten betrachtet verdeckt die Rueckwand das Wasser.
