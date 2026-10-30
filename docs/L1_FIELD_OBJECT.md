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
- Offen fuer ROADMAP-#6: Three.js-`InstancedMesh`-Viewer mit Matrix-Update je Tick und Web
  Worker. Optik = Marco (Screenshot-Gate, ROADMAP-#4).
