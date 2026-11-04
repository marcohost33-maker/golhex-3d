# Event-Sourcing + A/B-Replay (ROADMAP-#10)

Status: **VERIFIZIERT (eigener Lauf 2026-11-03, Review-Runde 2)** · nur FVM-Diffusion · Autor: Coworkerz

Eine versionierte Command-Liste fuer das konservative FVM-Feld (`src/core/fvm.ts`), ihr
Replay mit Hash je Checkpoint, ein A/B-Vergleich zweier Listen mit Ergebnis-Label und einem
**exakten Kontraktions-Zertifikat**, dazu eine Differenzfeld-Ansicht (SVG). Die FVM ist die
einzige Nicht-PLACEHOLDER-Dynamik im Repo; `step()` (CA) bleibt aussen vor, bis ROADMAP-#5
steht.

| Teil | Datei |
|---|---|
| Event-Log, kanonische Kodierung, Replay | `src/replay/event-log.ts` |
| A/B-Vergleich, Labels, Differenzfeld | `src/replay/ab-replay.ts` |
| Exaktes Zertifikat (dyadische Arithmetik) | `src/replay/fvm-certificate.ts` |
| Differenzfeld-Ansicht (SVG, renderer-frei) | `src/view/difference-svg.ts` |
| Evidenz (3 Logs, SVG, Bericht, Drift-Gate) | `src/replay/evidence.ts`, `evidence/replay/` |
| Gates | `tests/replay.test.ts` |

## Event-Log `golhex-fvm-event-log-v1`

- **Header:** Gitterform, Prismengeometrie, Diffusivitaet und Anfangszustand (`zero` |
  `constant`). Der Header legt die Dynamik fest; A/B verlangt einen gemeinsamen Header.
- **Commands:** `inject {cell, amount}` und `set {cell, value}` sind Forcing.
  `diffuse {dt, steps}` ist Dynamik (`steps` Schritte von `diffusionStep()`, CFL-Gate inklusive).
- **Kanonische Form:** feste Schluesselreihenfolge, jede Gleitkommazahl als IEEE-754-Bitmuster
  (16 Hex-Ziffern). `-0`, Subnormale und die letzte ULP bleiben so erhalten. `decodeEventLog`
  akzeptiert nur Text, der byte-gleich zu seiner Neukodierung ist (keine stille Normalisierung).
- **Fail closed:** Abgelehnt werden:
  - unbekannte `kind` sowie fehlende oder ueberzaehlige Schluessel;
  - Zellindex ausserhalb, nicht-ganzzahlige `steps`, nicht-endliche Zahlen;
  - mehr als 2^20 Zellen (ein Feld wird angelegt, bevor ein Event laeuft), mehr als 10^5 Events
    und Logtext ueber 16 Mi Zeichen;
  - mehr als 10^7 Zellbesuche **Gesamtarbeit** je Replay: Jeder Checkpoint (initial und je Event)
    kopiert und hasht das ganze Feld, jeder Diffusions-Teilschritt besucht jede Zelle (gemessen
    ~1·10^6 Zell-Schritte/s, also ~10 s je Replay);
  - `dt` ueber der CFL-Schranke und ueberlaufende Injektionen.
- **Hashes:** `eventLogHash` ist SHA-256 der kanonischen Form; damit gilt "identische Event-Liste
  -> identischer Hash". `fvmStateHash` ist SHA-256 ueber Header und Feldbytes in **explizitem
  Little-Endian**, unabhaengig von der Host-Endianness. Je Event entsteht ein Checkpoint
  (0 = Anfangszustand).

## Satz: die FVM ist kontraktiv

Fuer zugelassene Parameter liefert `explicitStencilWeights()` die *gespeicherten*
Kantengewichte. Fuer sie gilt `6 w_xy + 2 w_z <= 1` exakt; es ist dasselbe CFL-Praedikat wie in
`diffusionStep()`. Der Referenzoperator

    (T_w u)_i = u_i + sum_{j in N(i)} w_ij (u_j - u_i)

hat nichtnegative Eintraege, Zeilensummen 1 und ist symmetrisch, also doppelt stochastisch.
Daraus folgt `||T_w x||_inf <= ||x||_inf` (auch in L1): Ueber einen Dynamik-Schritt kann die
Differenz zweier Laeufe nicht wachsen. Das ist das diskrete Maximumprinzip, angewandt auf die
Differenz. Der Test `contraction premise` prueft die Voraussetzung an der Schrittmatrix (18
Einheitsvektoren am exakten CFL-Rand, zwei Aspektverhaeltnisse).

## Exaktes a-posteriori-Zertifikat (Review-Runde 2)

**Problem der ersten Fassung:** Ein globaler, heuristischer Zuschlag `32 eps M` entschied, ob
Wachstum noch "Rundung" ist. Er war nur empirisch gestuetzt. Ausserdem sieht eine reine
Wachstumspruefung einen *falschen, aber daempfenden* Operator nicht, z.B. halbe Diffusion
(Negativkontrolle unten).

**Loesung:** Fuer jeden berechneten Teilschritt `u -> v` wird die Abweichung `e = v - T_w u`
**exakt** ausgewertet. Jedes endliche Double ist `m · 2^k`, also ist `T_w u` eine exakte
dyadische Zahl. Fuer zwei Laeufe gilt dann exakt

    v_A - v_B = T_w (u_A - u_B) + (e_A - e_B)   =>   ||v_A - v_B|| <= ||u_A - u_B|| + ||e_A - e_B||.

Ein Schritt ist **zertifiziert**, wenn jede Zelle im Rundungsbudget liegt:

    |e_i| <= B_i = 32 u M_i + (16 + 8 s) · 2^-1074,   u = 2^-53,   s = fl(dt·D),
    M_i = max |u_j| ueber die geschlossene Nachbarschaft.

Dann ist der berechnete Schritt nachweislich `T_w` bis auf Rundung. Das Wachstum ist durch den
exakten Schlupf `sum ||e_A - e_B||` belegt erklaert, nicht bloss toleriert. Liegt ein Schritt
ausserhalb des Budgets, ist das **keine Rundung, sondern ein anderer Operator**: Das Label ist
`sensitive`, `contractionHolds = false`. Ein exakter Selbsttest prueft zusaetzlich die
Ungleichung oben; schlaegt er fehl, wirft das Zertifikat, weil es selbst fehlerhaft waere.

**Budget-Herleitung.** Grundlage ist die unbedingte Inner-Produkt-Schranke
`|fl(x·y) - x·y| <= n u |x|·|y|` (Jeannerod & Rump 2013). Pro Zelle gibt es `n <= 8` Nachbarn.
Die drei Codepfade von `diffusionStep()`:

- **Differenzform** `u_i + s·sum c_j (u_j - u_i)` mit `s = fl(dt D)`, Referenzgewicht
  `w_j = fl(s c_j)`. Die Summe kostet `(n+1) u`, das Produkt mit `s` und der Unterschied
  `s c_j` gegen `w_j` je `u`, beides bezogen auf `sum s c_j |u_j - u_i| <= 2 M_i / (1-u)`. Die
  Schlussaddition kostet `u |·| <= u M_i`, weil `T_w u` in der Huelle liegt. Zusammen
  `≈ (2(n+3) + 1) u M_i = 23 u M_i`.
- **Konvexform + Huellen-Clamp:** Der Fehler der gewichteten Summe ist `<= (n+3) u · 2 M_i`. Der
  Clamp projiziert auf ein Intervall, das den exakten Wert enthaelt; er ist nicht expansiv.
- **Per-Link-Fallback** (`dt·D` unter- oder uebergelaufen): Die Teilsummen sind Praefixe einer
  Konvexkombination, also `<= M_i`. Das ergibt `<= n u M_i + 2u · 2 M_i = 12 u M_i`.
- **Unterlauf:** Summen und Differenzen mit subnormalem Ergebnis sind exakt (gradueller
  Unterlauf). Absolut verlieren koennen nur Produkte, je `<= 2^-1075`.
  - Konvexform und Per-Link-Pfad: unskaliert, gedeckt durch `16 · 2^-1074`.
  - **Differenzform:** Die `<= 8` Produkte `c (u_j - u_i)` werden danach mit `s = dt·D`
    multipliziert. Dieser Fehler waechst also mit `s` und ist durch `8 s · 2^-1074` gedeckt
    (doppelte Reserve). Gefunden hat das das Codex-Review auf PR #36: Bei Geometrie 1e150 ist
    `s ≈ 3·10^299`, und die erste Fassung meldete den Produktionsloeser faelschlich als
    `sensitive`.

Das Budget `32 u M_i` deckt den schlechtesten Pfad (≈23 u M_i, Differenzform) mit Reserve. Die Herleitung ist
von Hand gefuehrt, nicht maschinell bewiesen. Sie ist aber exakt gegatet: Ein Budget von `1 u M`
faellt an echten Daten, ein riesiges Budget faellt an der Zahn-Probe `64 u M`.

**Arithmetik und Leistung.** Die erste Fassung rechnete global in Einheiten `2^-2148`, also mit
Ganzzahlen von ~2100 Bit. Ein CPU-Profil zeigte 3,9 s von ~5,5 s in dieser BigInt-Arithmetik.
Die jetzige Fassung rechnet **zellweise dyadisch**: Basis ist der kleinste Exponent der gelesenen
Werte, dadurch bleiben die Zahlen bei ~53 + Spannweite Bits. Pro Zelle sind es zwei
Multiplikationen, weil das Gewicht je Flaechentyp konstant ist. Bit fuer Bit gegen die
globale Fassung gegatet: 40 Zufallsfaelle, ueber 500 Zellen, Skalen 1e-20 bis 1e20.

### Benchmark (Node 22, dieser Container, 2026-11-03)

| Fall | Replay | A/B zertifiziert | A/B v1 (heuristisch, 6 Laeufe) |
|---|---|---|---|
| 6x6x4, 200 Schritte | ~100 ms | ~370 ms | ~200 ms |
| 16x16x8, 40 Schritte | ~70 ms | ~600 ms (vorher 1,9 s) | ~510 ms |
| 32x32x8, 10 Schritte | ~60 ms | ~400 ms | ~560 ms |

Selbst-Replays wiederverwenden jetzt den Hauptlauf (4 statt 6 Laeufe). Der Produktionsloeser
dominiert den Rest des Profils (`laplacianOrNull`, `neighbors`). Er bleibt unveraendert, weil
seine Bytes gepinnt sind.

**Gemessene Rundungskonstante** (3000 Zufallspaare, 16 257 zertifizierte Schritte): max
`|e_i| = 1,41 u M_i`, Budgetquote max 0,044. Das sind 22-fache Reserve, im Einklang mit
Higham & Mary: Der typische Fehler liegt weit unter der Worst-Case-Schranke. Ein Gate haelt die
Konstante `<= 4 u M` ueber Skalen von subnormal bis 1e300.

## Ergebnis-Labels (A/B, ereignisweise ausgerichtet)

Die Listen muessen gleich lang sein. Index-Ausrichtung ist die einzige, die keine Zuordnung
erfindet; eine kuerzere Liste wird mit einem expliziten No-op aufgefuellt, z.B. `diffuse` mit
`dt = 0`. Ein Schritt ist **geteilt**, wenn beide Seiten dasselbe Dynamik-Command bitgleich
(`Object.is`) ausfuehren. Nur geteilte Schritte mit Vorher-Differenz > 0 gelten als Evidenz.

| Label | Bedeutung (Vorrang von oben nach unten) |
|---|---|
| `stochastic` | eine Liste reproduziert sich nicht (>= 2 Laeufe), oder bitgleicher Eingang + gleiches Command ergab ungleichen Ausgang |
| `unstable` | nicht-endlicher Zustand, oder kumulative Verstaerkung `prod max(1, rho)` ueber `growthLimit` (Standard 10^6) |
| `sensitive` | ein geteilter Schritt ist nicht zertifizierbar (FVM: Abweichung von `T_w` ausserhalb des Budgets) bzw. heuristisch: Wachstum ueber dem Zuschlag |
| `identical` | jeder Checkpoint bitgleich (R3) |
| `undetermined` | die Laeufe unterscheiden sich, aber kein geteilter Schritt sah je eine Differenz > 0 |
| `damped` | die Laeufe unterscheiden sich; jeder beobachtete geteilte Schritt ist zertifiziert bzw. nicht verstaerkt |

Der Bericht enthaelt:

- `decision` (`certified` | `heuristic` | `none`);
- den ersten divergenten und den letzten uebereinstimmenden Checkpoint;
- je Checkpoint `linf`, `l1`, die `argmax`-Zelle, die Schrittklasse, `rho` und das Zertifikat
  (`reason`, `certifiedSlack`, `maxBudgetRatio`);
- `contractionHolds`.

Die Labels messen endliche Verstaerkung einer Stoerung in L∞; **keines ist eine
Chaos-Behauptung**. `decision: 'heuristic'` bleibt als Fallback fuer Dynamiken ohne Zertifikat
erhalten. Seine dokumentierte Luecke: Er sieht einen daempfenden Fehloperator nicht.

**Reichweite des Selbst-Replays:** Die Laeufe finden im selben Prozess statt.
Nichtdeterminismus ueber Prozesse, Maschinen oder Engine-Versionen faengt erst der Vergleich
der committeten Checkpoint-Hashes mit der Neuerzeugung im CI (`evidence/replay/`, byte-genau).

## Differenzfeld-Ansicht (`src/view/difference-svg.ts`)

Deterministisches SVG mit je einem Hexpanel pro z-Ebene (pointy-top, wie `axialToCartesian`).

- **Farbskala:** ColorBrewer **RdBu** (divergierend, ohne rot-gruen-Achse) mit **symmetrischen
  Grenzen** `±max|d|`. Datengetriebene min/max-Grenzen wuerden den neutralen Ton von 0 wegschieben.
  Positiv ist rot, negativ blau, exakt 0 neutral.
- **Markierung:** Die `argmax`-Zelle ist schwarz umrandet. Jede Zelle traegt einen Tooltip mit
  Index, Koordinaten und Wert.
- **Evidenz:** `evidence/replay/diff-a-vs-b.svg`. Sie wurde gerendert und gesichtet; dabei
  gefundener Layoutfehler (Ebenen-Label verdeckt) ist behoben.
- **Optik bleibt Marco** (Screenshot-Gate). Ein CVD-Simulationstest steht noch aus.

## Evidenz `evidence/replay/` (byte-genaues Drift-Gate)

Gitter 6x6x4, a = h = D = 1, `dt = 0.3` (exakte CFL-Schranke). Log A: Impuls 1, 10 Schritte,
Impuls 0.5, 20 Schritte, Impuls 0.25. B stoert den ersten Impuls um 2^-30, C nur den letzten um
2^-20.

| Vergleich | Label | Entscheidung | erster divergenter Checkpoint | max rho | End-`linf` |
|---|---|---|---|---|---|
| A vs A | `identical` | none | – | – | 0 |
| A vs B | `damped` | certified (Budgetquote 0,040) | 1 | 0.4725 | 8.64e-12 (Start 9.31e-10) |
| A vs C | `undetermined` | none | 5 | – | 9.54e-7 |

**Massen-Ledger** (exakt in 2^-1074):

- Die Diffusionsschritte driften relativ um 9.6e-18 bzw. 1.8e-18. Sie sind **nicht bit-exakt**
  erhaltend, liegen aber unter dem R2-Gate 1e-12.
- Injektionen in belegte Zellen runden.

## Befunde

**Runde 1**

- **PR:** Der Rundungszuschlag ist noetig. In 14 von 16 257 Schritten wuchs die gemessene
  Differenz allein durch Rundung (1 -> 2 ULP, rho = 2).
- **NR:** Das nackte rho ist auf ULP-Skala bedeutungslos.

**Runde 2 (Self-Review)**

1. **Heuristik statt Beweis -> exaktes Zertifikat.** Die 14 Wachstumsfaelle sind jetzt
   *bewiesen* Rundung. Ein daempfender Fehloperator (halbe Diffusion) wird jetzt erkannt; die
   Heuristik meldet ihn faelschlich als `damped`, siehe Test.
2. **Leistung:**
   - Selbst-Replays rechneten doppelt; jetzt 4 statt 6 Laeufe.
   - Das globale BigInt-Gitter war 2,7x langsamer als die dyadische Fassung.
   - Die Hypothese "dreifache Konversion" war falsch (Profil); die Messung entschied.
3. **Haertung:** Grenzen fuer Zellen, Events und Textlaenge. Das Budget wurde nach Messung auf
   10^7 Zell-Schritte gesenkt (v1: 5·10^7 ≈ 50 s je Replay).
4. **Differenzfeld-Ansicht** ergaenzt (DoD ROADMAP-#10). Beim Rendern fiel ein Layoutfehler auf
   und wurde behoben.
5. **Mutationsprobe 17/17 gefangen** (nach Runde 3: 19/19), in drei Gruppen:
   - Budget und Zertifikat (11): zu eng, zu weit, Fidelity ignoriert, keine Konsistenzpruefung,
     vertikaler Term fehlt, Basis ignoriert `v_i`, Absolutterm immer wahr bzw. fehlend, nie
     zertifizieren, kein Selbst-Replay, keine Gleich-Eingang-Pruefung;
   - aus Runde 1 (5): Big-Endian-Hash, kein Kanonik-Check, `sameCommand` ignoriert Betrag, kein
     `undetermined`, Heuristik nie verstaerkt;
   - Haertung (1): ohne Zellgrenze.

   Zwei Mutanten ueberlebten zunaechst und erhielten eigene Tests: die
   Gleich-Eingang-Pruefung (Mutant mit Abhaengigkeit von der Command-Identitaet) und der
   heuristische Pfad.

**Runde 3 (Codex-Review auf PR #36, beide Befunde reproduziert und behoben)**

1. **P2 Budget:** Skalierter Zwischen-Unterlauf fehlte in der Herleitung (siehe oben). Neu ist der
   Term `8 s · 2^-1074`. Regressionstest mit dem Codex-Beispiel, dazu ein Fuzz ueber Geometrien
   1e100 bis 1e150. Die Zaehne bleiben: Der 2xCFL-Mutant faellt auch in diesem Regime.
2. **P2 Arbeitsbudget:** Forcing-Events waren nicht budgetiert. 10^5 `set` auf 2^20 Zellen sind
   etwa 10^11 Zellbesuche. Das Budget zaehlt jetzt Checkpoint-Kopie und Hash je Event.
3. Beide Regressionstests schlagen am alten Verhalten fehl (Gegenprobe), Mutationsprobe 19/19.

**NR (Lehre):** Eine von Hand gefuehrte Fehlerschranke uebersieht leicht einen Pfad, in dem ein
absoluter Fehler nachtraeglich skaliert wird. Genau dafuer ist der unabhaengige Review da.
Fuer eine maschinell gepruefte Herleitung (todo P3) steigt damit die Prioritaet.

## Claim-Grenzen

- R3 gilt nur **innerhalb eines Backends** (TS auf Node/V8, binary64; ADR-001). Cross-Browser-R3
  bleibt an den WASM-Kern gebunden (ROADMAP-#14).
- Abgedeckt ist nur die explizite no-flux-FVM-Diffusion mit homogener Diffusivitaet. Nicht
  abgedeckt sind CA, rval-Wasser (ROADMAP-#9) und HQST.
- Das Zertifikat ist exakt, aber die **Budget-Herleitung ist von Hand gefuehrt** und nicht
  maschinell bewiesen (z.B. FloVer/Coq). Gegatet ist sie in beide Richtungen.
- Das Zertifikat entscheidet "T_w bis auf Rundung". Es beweist **keine** Konvergenz zur PDE. Das
  ist die Aufgabe von `docs/FVM_operator.md` und `docs/FVM_neumann_VV.md`.
