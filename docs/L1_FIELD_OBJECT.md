# L1 · Feld -> Objekt (ROADMAP-#6 Backend, ROADMAP-#7 Zahlenfeld)

Status: **VERIFIZIERT (eigener Lauf 2026-10-30)** · Renderer-frei · Autor: Coworkerz

Erstes "Objekt aus dem Feld" (CONCEPT §5 L1): ein planares Hoehenfeld auf der axialen Hexlage
wird zu **einem** geschlossenen, konsistent orientierten Dreiecksnetz aus Hexsaeulen, dem
Festkoerper `{0 <= z < h(q, r)}`. Als erste Feldquelle dient das Zahlenfeld `v2(3n+1)`.

| Teil | Datei |
|---|---|
| Zahlenfeld (exakt, BigInt) | `src/fields/number-field.ts` |
| Hoehenfeld -> Saeulen-Netz | `src/object/hex-columns.ts` |
| Evidenz (JSON + GLB, Drift-Gate) | `src/object/evidence.ts`, `evidence/object/number-field-12x12.{json,glb}` |
| Gates | `tests/number-field.test.ts`, `tests/hex-columns.test.ts` |

## Zahlenfeld `v2(3n+1)` (ROADMAP-#7)

- `n(I) = start + stride * I` ueber den kanonischen Index `I = z*W*H + r*W + q` (ADR-002);
  Standard `n = 1, 3, 5, ...` (alle Zellen belegt). Hoehe/Farbkanal = `v2(3n+1)`.
- Nur ganzzahlige BigInt-Arithmetik, keine Gleitkommazahl: bitgleich auf jeder Engine (R3).
- **Disjunkte Klassen (Satz):** fuer ungerades n und k >= 1 gilt `v2(3n+1) = k` genau dann,
  wenn `n = r_k (mod 2^(k+1))` mit `r_k = (2^k - 1) * 3^-1 mod 2^(k+1)` (r_1 = 3 mod 4,
  r_2 = 1 mod 8, r_3 = 13 mod 16). Beweis: 3 ist modulo `2^m` invertierbar, also legt
  `3n+1 = 0 (mod 2^k)` n modulo `2^k` fest; von den zwei Hebungen modulo `2^(k+1)` hat genau
  eine `3n+1 = 2^k (mod 2^(k+1))`. Die Klasse von k enthaelt exakt `1/2^k` der ungeraden Zahlen
  (Terras 1976; Lagarias 1985).
- **Gates:** drei unabhaengige Wege stimmen ueberein, (a) wiederholte Division, (b) `n & -n`,
  (c) nur Restklassen-Zugehoerigkeit. Geprueft erschoepfend fuer n < 2^17, fuer 400 ungerade
  ~128-Bit-Zahlen und fuer konstruierte Klassenmitglieder bis k = 300. Ueber eine volle Periode
  modulo `2^15` enthaelt Klasse k exakt `2^(14-k)` Reste.
- Totale Stoppzeit (OEIS A006577) als zweiter Kanal: gegen die schrittweise Definition fuer
  n <= 3000 und gegen bekannte Werte (27 -> 111, 97 -> 118, 871 -> 178, 6171 -> 261,
  77031 -> 350, 837799 -> 524). Ueber `maxSteps` hinaus liefert sie `unresolved`. Das ist ein
  Rechenbudget und keine Aussage zur Collatz-Vermutung.

## Saeulen-Netz (ROADMAP-#6 Backend)

- **Warum 2-Mannigfaltigkeit:** die drei Zellen um eine Hexecke sind paarweise benachbart.
  Auf jeder Hoehe grenzt die senkrechte Eckkante daher an 0 oder 2 Paare aus fester und leerer
  Zelle, und Waende treffen sich immer paarweise. T-Junctions entfallen, weil jede Wand an
  beiden Ecken die Hoehe der dritten Zelle als Zusatzvertex bekommt. Jede Wand wird zwischen
  ihren zwei senkrechten Seiten verzahnt trianguliert, kein Dreieck hat drei kollineare Ecken.
- **Topologie:** der Koerper zieht sich auf seine Grundflaeche zurueck. Je Zusammenhangskomponente
  der belegten Zellen entsteht genau eine Flaeche, ihr Geschlecht ist die Zahl der Loecher der
  Grundflaeche. Der Test zaehlt `V - E + F` der Grundflaeche unabhaengig vom Builder nach und
  vergleicht Komponenten und Geschlecht mit dem Mesh-Gate (Ring aus 6 Zellen = Torus).
- **Determinismus:** Ecken werden kombinatorisch identifiziert (sortiertes Zell-Tripel), nie
  ueber Float-Koordinaten. Positionen nutzen nur `+ - * /` und `sqrt(3)` (ADR-003). ECMA-262 verlangt
  fuer `Math.sqrt` das korrekt gerundete Ergebnis (`sec-math.sqrt`: "Return 𝔽(the square root of
  ℝ(n))"), anders als fuer `Math.exp`/`Math.hypot` ("implementation-approximated");
  `tests/r3-arithmetic.test.ts` prueft das auf der laufenden Engine exakt. Die
  Ausgabereihenfolge ist die Zellindex-Reihenfolge. R1-Anker: `meshHash` des 8x8-Zahlenfelds
  ist im Test gepinnt.
- **Gates (unabhaengig vom Builder):** `inspectMesh` (geschlossen, keine Non-Manifold-Kanten
  oder -Vertices, konsistent orientiert, keine Null-Flaechen), Volumen = `sum h * (3 sqrt3/2) a^2`
  (Divergenzsatz), Komponenten und Geschlecht gegen die Grundflaeche. Fuzz: 120 Felder,
  ganzzahlig und reell, mit Luecken. Float32-Preflight und GLB ueber `checkedBake`.
- **Mutationskontrolle (eigene Probe):** 8/9 Builder-Mutanten fallen strukturell. Getestet
  wurden fehlender T-Junction-Vertex, gedrehte Wand-, Deckel- und Bodendreiecke, fehlender
  Boden, Waende auch bei gleicher Hoehe, falsche dritte Zelle, verschobene Ecke und
  fehlendes Deckeldreieck. Der 9. Mutant aendert nur den Gleichstand-Tiebreak der
  Wand-Triangulierung. Das ergibt eine andere, ebenfalls gueltige Triangulierung, die nur
  der R1-Hash faengt (dafuer ist er da). Zahlenfeld: 6/6.

## Evidenz `evidence/object/number-field-12x12`

12x12-Lage, `n = 1, 3, ..., 287`, Hoehe = `v2(3n+1)`, Kantenlaenge 1. Das Netz hat 144 Saeulen,
1002 Vertices und 2000 Dreiecke. Es ist geschlossen, orientiert, besteht aus einer Komponente
mit Geschlecht 0 und hat das Volumen 745.6478726584016.
Das Klassen-Histogramm 72/36/18/9/... trifft fuer k <= 4 exakt `144/2^k` (9 volle Perioden
modulo 32). Das GLB oeffnet in jedem glTF-Viewer und ist fuer das Sicht-Gate (Marco) gedacht.
Der **Khronos glTF-Validator 2.0.0-dev.3.10** meldet 0 Fehler, 0 Warnungen, 0 Infos und
0 Hints; seit 2026-10-30 laeuft er im CI (`tests/glb-khronos.test.ts`). Neu erzeugen mit `npm run evidence:object`, pruefen mit
`npm run evidence:object:check`; die Testsuite prueft JSON und GLB-Bytes ebenfalls.

## Claim-Grenzen

- Geometrie- und Topologie-Evidenz, **keine** Dynamik: `step()` bleibt PLACEHOLDER, und das
  Zahlenfeld ist eine statische Feldquelle, keine golhex-"Zahl"-Regel. Die rval-Zahl-Paritaet
  gehoert zu ROADMAP-#5.
- Geometrische Selbstdurchdringung wird seit 2026-10-30 exakt geprueft (`src/mesh/self-intersection.ts`):
  Evidenz 0 Paare und 0 koinzidente Vertices, 40 Fuzz-Felder 0; `checkedBake` prueft zusaetzlich die
  exportierten float32-Koordinaten. Ein verschobener Eck-Vertex wird erkannt (Mutationskontrolle).
- Offen fuer ROADMAP-#6: nur noch der Renderer selbst (Three.js-Szene, Kamera, Licht) und sein
  Screenshot-Gate. Optik = Marco (ROADMAP-#4). Datenvertrag und Worker-Tick-Loop: siehe unten.

## Viewer-Datenvertrag + Worker-Tick-Loop (ROADMAP-#6, 2026-11-09)

Status: **VERIFIZIERT (eigener Lauf 2026-11-09)** · renderer-frei · browser-tauglich (keine `node:*`-Importe)

| Teil | Datei |
|---|---|
| Instanz-Vertrag (Template, Matrizen, Farben) | `src/object/instances.ts` |
| Tick-Engine + Nachrichtenprotokoll `golhex-tick-protocol-v1` | `src/worker/tick-engine.ts` |
| Browser-Worker-Einstieg | `src/worker/tick-worker.ts` |
| Evidenz (Frame-/State-Hashes, exaktes Masse-Ledger) | `src/object/instance-evidence.ts`, `evidence/object/instances-number-field-12x12.json` |
| Gates | `tests/instances.test.ts`, `tests/tick-worker.test.ts` (Worker via `tests/support/node-tick-worker.ts`) |

**Vertrag.** Ein einziges `THREE.InstancedMesh` mit fester Instanzzahl `W*H` und **einer** Geometrie
(`prismTemplate()`: Hexprisma, Umkreisradius 1, Hoehe 0..1, 12 Vertices, 20 Dreiecke). Je Tick
aendern sich nur `matrices` (16 float32 je Instanz, spaltenweise wie `Matrix4.elements`, ->
`instanceMatrix.array`) und `colors` (3 float32, linear-sRGB, -> `instanceColor.array`), danach
`needsUpdate = true`; empfohlen `instanceMatrix.setUsage(DynamicDrawUsage)` und nach Hoehenaenderung
`computeBoundingSphere()` (Frustum-Culling). Kein Mesh-Rebuild. Instanz `i` = Zelle `I = r*W + q`
(ADR-002), unabhaengig von den Daten. Matrix `[a 0 0 0 | 0 h 0 0 | 0 0 a 0 | cx 0 cz 1]`: Skalierung
`(a, h, a)`, dann Verschiebung in die Zellmitte, Rahmen +Y oben wie `encodeGlb`
(`(x, y, z)_sim -> (x, z, -y)`). Hoehe 0 -> linearer Teil komplett 0 (kein Rasterisieren, kein
Z-Fighting eines flachen Deckels). Farben: Viridis-Stuetzstellen als Literal in linear-sRGB, feste
Domaene (kein Flackern je Tick), geklemmt; nur `+ - * /` (R3).

**Worker.** Der Worker besitzt den Zustand; der Hauptthread bekommt Frames `{tick, field,
matrices, colors}` als **Transferables** (Zero-Copy, die Puffer wechseln den Besitzer). Verbrauchte
Puffer koennen per `recycle` zurueck, dann schreibt der naechste Frame hinein (keine Allokation im
Dauerbetrieb). Dynamik ist die **verifizierte FVM-Diffusion** (ROADMAP-#8) auf einer Lage, nicht
die golhex-CA/rval-Engine: `step()` bleibt PLACEHOLDER (ROADMAP-#5, Issue #22).
Fail-closed: jede Nachricht wird validiert (Protokoll, Typen, endliche Werte, Laengen, CFL-Praedikat
schon bei `init`, `steps` in `[1, 10'000]`, hoechstens `10^7` Zell-Schritte je `advance`,
float32-Ueberlauf); Fehler -> `error`-Antwort, Zustand unveraendert; ein gescheitertes `init`
verwirft die alte Engine. `advance` ist alles-oder-nichts.

**Gates (unabhaengig vom Builder):**
- Template: geschlossen, orientiert, Volumen `3 sqrt3/2` bis 4 ulp.
- Kreuzpruefung gegen das **unabhaengig gebaute Saeulen-Netz**: in 60 Fuzz-Feldern (ganzzahlig und
  reell, Luecken, Kantenlaengen 0.25..2.25) liegt jede der 12 Ecken jeder Instanz auf einem Vertex des
  Saeulen-Netzes (float32-Toleranz), und die Summe der Instanzvolumina trifft das Divergenzsatz-Volumen
  bis `1e-6` relativ (float32-Matrizen).
- Worker-Thread == Hauptthread **bitgleich** (Feld, Matrizen, Farben) ueber Ticks 0, 1, 10, 100, 1000;
  das `init`-Hoehenfeld ist nach dem Transfer im Sender abgetrennt (`byteLength 0`), also wirklich
  uebertragen.
- R1-Anker: Frame-Hash von Tick 0 gepinnt, Positivkontrolle (ein Farbbit -> anderer Hash).
- Evidenz-Drift: `npm run evidence:instances:check`, Testsuite prueft dieselbe JSON.
- Masse (exaktes binary64-Ledger, ENG06 R38-R40): relative Drift `<= 1.3e-16` nach 1000 Ticks.
  Nicht exakt null, weil der explizite Schritt jede Zelle einzeln rundet: die gespeicherte Summe
  aendert sich in 998 von 1000 Schritten (eigene Probe P4). *Korrektur 2026-11-09:* die erste
  Fassung schrieb die Drift der Konvex-Rundungswache zu; das war falsch, die Wache greift selten.
- **Mutationsprobe 16/16** (eigene Probe): zeilenweise Matrix, fehlende Y-oben-Rotation, Hoehe 0 nicht
  kollabiert, Vorzeichen der Zellmitte, gedrehte Wandwicklung, ungeklemmte Palette, float32-Ueberlauf
  akzeptiert, Aliasing der Anfangshoehen, Frame teilt das Engine-Feld (Transfer wuerde es abtrennen),
  `recycle` ignoriert, veraltete Engine nach gescheitertem `init`, fehlende `steps`-/Arbeits-Schranke,
  fehlende CFL-Vorpruefung, fehlende Protokollpruefung.

### Haertung nach Selbst-Review (2026-11-09)

Hypothesen gegen die eigene erste Fassung, jede per Probe bestaetigt oder verworfen:

| Probe | Befund | Fix | Gate |
|---|---|---|---|
| P1 | Zellmitten bei grosser Kantenlaenge -> float32-Ueberlauf, **still `Infinity`** in den Matrizen | Layout prueft die Ausdehnung `|c| + a` gegen float32 | `tests/instances.test.ts` P1 |
| P2 | `recycle` mit zwei Views **eines** Puffers -> doppelter Transferable beim naechsten Frame; der Tick war schon gezaehlt, der Client sah Fehler und dann Tick 2 (**Tick verloren**) | `recycle` verlangt je Array einen ganzen, eigenen, nicht geteilten `ArrayBuffer`; `advance` committet erst **nach** erfolgreicher Zustellung (`deliver`), `init` setzt die Engine erst nach zugestelltem Tick-0-Frame | P2-Tests mit echtem `MessageChannel`, Zustell-Fehler-Test |
| P3 | Erst pruefen, dann kopieren: bei `SharedArrayBuffer` oder einer Unterklasse mit ueberschriebenem `slice`/Iterator weichen gepruefte und gespeicherte Werte ab (TOCTOU) | erst `new Float64Array(given)` (interne Slots), dann die Kopie pruefen | P3-Test (Unterklasse + geteilter Speicher) |
| P4 | Doku-Aussage zur Massedrift falsch (s. o.) | korrigiert | - |
| - | Antworten nicht zuordenbar, wenn ein Client Anfragen pipelined (`recycle` antwortet nur bei Fehler) | optionale `id` (sichere Ganzzahl >= 0), in jeder Antwort inkl. Fehler gespiegelt | id-Test |

**Gegen den echten Konsumenten geprueft (statt gegen die eigene Doku-Lesart):**
- `tests/three-contract.test.ts` mit **three@0.187.0** (gepinnte devDependency, nur Mathe-/Core-Klassen,
  kein Renderer): jede Matrix ist elementweise `Matrix4.compose(Mitte, Identitaet, (a, h, a))`,
  `setMatrixAt`/`getMatrixAt` sind bitgleich, `itemSize` 16/3, `DynamicDrawUsage` greift,
  `computeBoundingSphere()` umschliesst jede sichtbare Instanzecke, kollabierte Instanzen haben
  Determinante 0 und liegen in ihrer Zellmitte.
- **Echter Browser-Worker:** `tools/browser-worker-check.mjs` (`npm run verify:browser-worker`) liefert
  `dist/` per HTTP aus, startet `tick-worker.js` als Modul-Web-Worker in Headless-Chromium und hasht
  die zurueckgeschickten Frames in Node. **Chromium 153: alle 5 Checkpoints bitgleich** zur
  Node-Evidenz, `init`-Puffer transferiert; Evidenz `evidence/object/browser-worker-chromium.json`.
  Negativkontrolle: eine manipulierte Referenz macht das Gate rot. Nicht im CI (braucht Chromium und
  Playwright), deshalb als Evidenz mit `--check`-Modus.
- Mutationsprobe Haertung **8/8**. Zwei weitere Mutanten (`byteOffset`- und Gleicher-Puffer-Pruefung)
  ueberlebten und erwiesen sich als **aequivalent**: wer den ganzen Puffer besitzt, hat Offset 0, und
  `16n != 3n`. Die redundanten Pruefungen wurden entfernt. Erste Probe weiter 16/16.

**Befund (NR, eigener Lauf):** `lo + 1 * (hi - lo)` ist in binary64 nicht immer `hi`
(`0.0185 -> 0.018500000000000003`); das obere Palettenende wird deshalb exakt zurueckgegeben.

**Claim-Grenzen.** Datenvertrag und Tick-Loop. Der Renderer folgt in `docs/VIEWER.md` (2026-11-10);
das Sicht-Gate bleibt bei Marco. *Nachtrag 2026-11-10 (Issue #39):* ein gescheitert recycelter
(abgetrennter) Puffer blockiert die Engine nicht mehr, Protokollfehler spiegeln die `id`, eine Hoehe
> 0, die in float32 zu 0 rundet, kollabiert wie 0, und das Browser-Gate nutzt `fileURLToPath`, pinnt
Playwright und fuehrt die Negativkontrolle bei jedem Lauf aus.
Bitgleichheit ist fuer V8 belegt (Node Haupt- vs. Worker-Thread, Chromium-Web-Worker);
Cross-Browser-R3 bleibt an ROADMAP-#14 (WASM) gebunden, auch wenn die verwendeten Operationen
(`+ - * /`, `sqrt`, `Math.fround`) in ECMA-262 korrekt gerundet spezifiziert sind.
