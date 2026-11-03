# Event-Sourcing + A/B-Replay (ROADMAP-#10)

Status: **VERIFIZIERT (eigener Lauf 2026-11-03)** · Renderer-frei · nur FVM-Diffusion · Autor: Coworkerz

Eine versionierte Command-Liste fuer das konservative FVM-Feld (`src/core/fvm.ts`), ihr
Replay mit Hash je Checkpoint und ein A/B-Vergleich zweier Listen mit Ergebnis-Label. Die
FVM ist die einzige Nicht-PLACEHOLDER-Dynamik im Repo; `step()` (CA) bleibt aussen vor, bis
ROADMAP-#5 steht.

| Teil | Datei |
|---|---|
| Event-Log, kanonische Kodierung, Replay | `src/replay/event-log.ts` |
| A/B-Vergleich, Labels, Differenzfeld | `src/replay/ab-replay.ts` |
| Evidenz (3 Logs + Bericht, Drift-Gate) | `src/replay/evidence.ts`, `evidence/replay/` |
| Gates | `tests/replay.test.ts` |

## Event-Log `golhex-fvm-event-log-v1`

- **Header:** Gitterform, Prismengeometrie, Diffusivitaet, Anfangszustand (`zero` | `constant`).
  Der Header legt die Dynamik fest; A/B verlangt einen gemeinsamen Header.
- **Commands:** `inject {cell, amount}` und `set {cell, value}` sind Forcing,
  `diffuse {dt, steps}` ist Dynamik (`steps` Schritte von `diffusionStep()`, CFL-Gate inklusive).
- **Kanonische Form:** feste Schluesselreihenfolge, jede Gleitkommazahl als IEEE-754-Bitmuster
  (16 Hex-Ziffern). JSON-Zahlen wuerden `-0` zu `0` machen; Bitmuster erhalten `-0`, Subnormale
  und die letzte ULP. `decodeEventLog` akzeptiert nur Text, der byte-gleich zu seiner
  Neukodierung ist. Es normalisiert also nicht still.
- **Fail closed:** unbekannte `kind`, fehlende oder ueberzaehlige Schluessel, Zellindex
  ausserhalb, nicht-ganzzahlige `steps`, nicht-endliche Zahlen, ein Replay-Budget ueber
  5·10^7 Zell-Schritte, `dt` ueber der CFL-Schranke und ueberlaufende Injektionen werfen.
- **Hashes:** `eventLogHash` = SHA-256 der kanonischen Form. Daraus folgt der DoD-Teil
  "identische Event-Liste -> identischer Hash". `fvmStateHash` = SHA-256 ueber Header und
  Feldbytes in **explizitem Little-Endian**, unabhaengig von der Host-Endianness.
  Das Replay legt fuer jedes Event einen Checkpoint an (0 = Anfangszustand).

## Warum die FVM kontraktiv ist (Satz, eigene Herleitung)

Ein akzeptierter expliziter Schritt ist `u' = T u` mit `T_ij = w_ij >= 0` fuer Nachbarn,
`T_ii = 1 - sum_j w_ij`. Das exakte CFL-Praedikat aus `src/core/fvm.ts` garantiert `T_ii >= 0`,
die Zeilensummen sind 1. Wegen `w_ij = w_ji` ist `T` symmetrisch und damit doppelt
stochastisch. Fuer zwei Laeufe a, b gilt

    |(T a - T b)_i| <= sum_j T_ij |a_j - b_j| <= ||a - b||_inf,

also **kann die L∞-Differenz zweier Laeufe ueber einen gemeinsamen Dynamik-Schritt nicht
wachsen** (ebenso die L1-Differenz, wegen der Spaltensummen 1). Das ist das diskrete
Maximumprinzip, angewandt auf die Differenz. Der Test
`contraction premise` prueft die Voraussetzung direkt an der Schrittmatrix: 18 Einheitsvektoren
werden durch `diffusionStep()` geschickt, bei zwei Aspektverhaeltnissen am exakten CFL-Rand.
Alle Eintraege sind >= 0, die Matrix ist symmetrisch bis 2 eps, Zeilen- und Spaltensummen
liegen bis 16 eps bei 1.

**Rundungszuschlag.** In Gleitkomma rechnen beide Laeufe mit denselben gerundeten Gewichten.
Jede Zellaktualisierung hat hoechstens 8 Terme `w (u_j - u_i)` mit `sum w <= 1`. Die
Standard-Fehleranalyse (gamma_n, Higham) gibt je Zelle und Lauf einen Fehler unter ca. 12 eps M,
mit `M = max(||a||_inf, ||b||_inf)`. Der Huellen-Guard von `diffusionStep()` haelt M nicht
steigend. Zugelassen wird je Teilschritt fuer beide Laeufe zusammen `32 eps M + 16·2^-1074`;
der absolute Term deckt den subnormalen Fallback-Pfad (ENG06 R29-A). Die Konstante ist
grosszuegig gewaehlt und nicht scharf bewiesen. Gegatet wird sie in beide Richtungen, siehe
Befunde.

## Ergebnis-Labels (A/B, ereignisweise ausgerichtet)

Die Listen muessen gleich lang sein. Index-Ausrichtung ist die einzige, die keine Zuordnung
erfindet; eine kuerzere Liste wird mit einem expliziten No-op aufgefuellt (z.B. `diffuse` mit
`dt = 0`). Ein Schritt ist **geteilt**, wenn beide Seiten dasselbe Dynamik-Command ausfuehren
(bitgleich, `Object.is`). Nur geteilte Schritte mit Vorher-Differenz > 0 gelten als Evidenz
ueber die Dynamik.

| Label | Bedeutung (Vorrang von oben nach unten) |
|---|---|
| `stochastic` | eine Liste reproduziert sich selbst nicht (>= 2 Replays), oder bitgleicher Eingang + gleiches Command ergab ungleichen Ausgang |
| `unstable` | nicht-endlicher Zustand, oder kumulative Verstaerkung `prod max(1, rho)` ueber dem `growthLimit` (Standard 10^6) |
| `sensitive` | ein geteilter Schritt hob `||a-b||_inf` ueber Vorher-Wert + Rundungszuschlag |
| `identical` | jeder Checkpoint bitgleich (R3) |
| `undetermined` | die Laeufe unterscheiden sich, aber kein geteilter Schritt sah je eine Differenz > 0 |
| `damped` | die Laeufe unterscheiden sich; kein geteilter Schritt verstaerkte die Differenz |

Der Bericht nennt ausserdem: den ersten divergenten und den letzten uebereinstimmenden
Checkpoint (wie Lockstep-Desync-Werkzeuge), je Checkpoint `linf`, `l1`, `argmax`-Zelle,
Schrittklasse und Verhaeltnis `rho`, sowie `contractionHolds`. Fuer kontraktive Dynamik ist das
die Satz-Aussage, gemessen. `differenceField(a, b)` liefert das Differenzfeld fuer die
Ansicht. Die Labels messen **endliche Verstaerkung einer Stoerung in L∞**; keines ist eine
Chaos-Behauptung.

## Evidenz `evidence/replay/` (byte-genaues Drift-Gate)

6x6x4-Gitter, a = h = D = 1, `dt = 0.3` (exakte CFL-Schranke). Log A: Impuls 1, 10 Schritte,
Impuls 0.5, 20 Schritte, Impuls 0.25. B stoert den ersten Impuls um 2^-30, C nur den letzten um
2^-20.

| Vergleich | Label | erster divergenter Checkpoint | max rho | End-`linf` |
|---|---|---|---|---|
| A vs A | `identical` | – | – | 0 |
| A vs B | `damped` | 1 | 0.4725 | 8.64e-12 (Start 9.31e-10) |
| A vs C | `undetermined` | 5 | – | 9.54e-7 |

Massen-Ledger (exakt in 2^-1074, `src/audit/`): Die Diffusionsschritte driften relativ um
9.6e-18 bzw. 1.8e-18. Sie sind also **nicht bit-exakt** erhaltend, liegen aber weit unter dem
R2-Gate 1e-12. Die erste Injektion in eine leere Zelle ist exakt. Injektionen in belegte
Zellen runden (`forcingStoredExactly: false`), das ist so dokumentiert. Neu erzeugen mit
`npm run evidence:replay`, pruefen mit `npm run evidence:replay:check`. Die Testsuite vergleicht
Bericht und Logs Byte fuer Byte, ohne Toleranz.

## Befunde der eigenen Probe

- **Mutationsprobe 9/9 gefangen:** Zuschlag 0, Zuschlag 10^300, nie verstaerkt,
  `isDynamic = false`, Stochastik-Erkennung aus, Big-Endian-Hash, kein Kanonik-Check,
  `sameCommand` ignoriert den Betrag, kein `undetermined`.
- **Der Rundungszuschlag ist noetig (PR):** Zuerst ueberlebte "Zuschlag = 0", weil der
  80-Paar-Fuzz nie eine Rundungsverstaerkung traf. Eine eigene Probe mit 3000 Paaren fand 14 von
  16257 geteilten Schritten, in denen die gemessene Differenz allein durch Rundung wuchs: von
  1 ULP auf 2 ULP bei M ~ 50, Verhaeltnis 2. Ohne Zuschlag waere das falsch `sensitive`. Der
  Fall ist jetzt Regressionstest (`rounding regime`), eingebettet als kanonische Logs.
- **NR: nacktes rho ist auf ULP-Skala bedeutungslos.** Dieser Fall hat `maxAmplification = 2`
  und ist trotzdem korrekt `damped`. Deshalb entscheidet der Zuschlag, nicht das Verhaeltnis.
- **Negativkontrollen:** Die Produktions-FVM ohne CFL-Guard bei `2 dt_max` (negatives
  Zentrumsgewicht) liefert `sensitive` und nach 48 Schritten `unstable`, `contractionHolds = false`.
  Dasselbe Paar ist auf der echten FVM `damped`. Verborgener Zustand ergibt `stochastic`.
  Nicht-endlicher Zustand ergibt `unstable`.

## Claim-Grenzen

- R3 nur **innerhalb eines Backends** (TS auf Node/V8, binary64; ADR-001). Cross-Browser-R3
  bleibt an den WASM-Kern gebunden (ROADMAP-#14).
- Nur explizite no-flux-FVM-Diffusion mit homogener Diffusivitaet. Kein CA, kein rval-Wasser
  (ROADMAP-#9), kein HQST.
- Der Rundungszuschlag ist eine grosszuegige Schranke, kein scharfer Beweis. Er ist in beide
  Richtungen gegatet: Zuschlag 0 faellt am Regressionsfall, ein riesiger Zuschlag faellt an der
  Instabilitaets-Negativkontrolle.
- Offen fuer ROADMAP-#10: die *visuelle* Differenzfeld-Ansicht im Viewer (Optik = Marco). Das
  Backend liefert `differenceField` und `argmax` je Checkpoint.
