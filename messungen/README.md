# Messungen · golhex-3d

Betriebsfrage dieses Ordners: **Woran messen wir, ob golhex-3d haelt, was es zusagt, und merken wir es,
wenn eine Zahl kippt?** Antwort: ein Indikatoren-Register ueber die committete Evidenz, das bei jedem
CI-Lauf nachgerechnet wird. Stand 2026-11-27.

## Wie es funktioniert

- `indikatoren.json` (Schema `golhex-messungen-indikatoren-v1`) nennt je Indikator die Quelle in
  `evidence/`, die Messung (JSON-Pointer nach RFC 6901 oder eine kleine Operation wie `length`,
  `absdiff`, `countFail`), die Schranke (`soll`), den Schnappschuss-Wert (`wert`), die
  Einheit, das ROADMAP-Ticket und die Claim-Grenze.
- `tests/messungen.test.ts` (Teil von `npm run ci`) rechnet jeden Wert aus der Quelle neu,
  vergleicht ihn **exakt** mit dem Schnappschuss, prueft die Schranke und verlangt, dass **jede**
  Evidenz-JSON mindestens einen Indikator speist (Ausnahme: die rohen Replay-Logs, deren Hashes
  `evidence/replay/fvm-ab-v1.json` traegt). Diese Tabelle muss genau die Register-IDs in
  Register-Reihenfolge listen.
- Die Evidenz selbst wird von ihren eigenen Gates erzeugt und geprueft (`npm run evidence:*:check`,
  CI-Jobs `test`, `browser`, `oracle`, `producer`). Das Register misst, es erzeugt nichts.

## Indikatoren

| ID | Frage | Indikator | Wert | Soll | Einheit | Quelle | Ticket |
|---|---|---|---|---|---|---|---|
| `fvm.neumann.lateral-order` | Konvergenz | FVM Neumann-Rand lateral: beobachtete Ordnung Lambda_11 (feinste Stufe) | 1.071 | in [0.8, 1.3] | 1 | `evidence/fvm-neumann-v1.json` | ROADMAP-#8 |
| `fvm.neumann.vertical-order` | Konvergenz | FVM Neumann-Rand z: beobachtete Ordnung (feinste Stufe) | 2.000 | in [1.8, 2.2] | 1 | `evidence/fvm-neumann-v1.json` | ROADMAP-#8 |
| `fvm.spectral.symbol-max` | Stabilitaet | max. lateraler Fourier-Symbolwert / c_xy (bewiesene Schranke 9) | 9 | <= 9 | 1 | `evidence/fvm-neumann-v1.json` | ROADMAP-#8 |
| `mesh.sphere.vertex-order` | Konvergenz | Surface Nets Kugel: Ordnung max. Vertex-Abstand (2 -> 4) | 1.954 | >= 1.800 | 1 | `evidence/mesh/surface-nets-v1.json` | ROADMAP-#11 |
| `mesh.sphere.area-order` | Konvergenz | Surface Nets Kugel: Ordnung Flaechenfehler (2 -> 4) | 2.054 | >= 1.800 | 1 | `evidence/mesh/surface-nets-v1.json` | ROADMAP-#11 |
| `mesh.sphere.area-rel-error-fine` | Genauigkeit | Surface Nets Kugel: relativer Flaechenfehler feinste Stufe | 0.003527 | <= 0.005000 | 1 | `evidence/mesh/surface-nets-v1.json` | ROADMAP-#11 |
| `mesh.fuzz.defects` | Robustheit | Surface Nets Fuzz: Netze mit Topologie-Defekt (per-component) | 0 | = 0 | Netze | `evidence/mesh/surface-nets-v1.json` | ROADMAP-#12 |
| `mesh.fuzz.negative-control` | Messfaehigkeit | Surface Nets Fuzz: Defekte der Negativkontrolle per-cell (Schranke wie tests/mesh.test.ts: > 50) | 245 | >= 51 | Netze | `evidence/mesh/surface-nets-v1.json` | ROADMAP-#12 |
| `mesh.fuzz.self-intersections` | Robustheit | Surface Nets Fuzz: Netze mit exaktem Selbstschnitt | 0 | = 0 | Netze | `evidence/mesh/surface-nets-v1.json` | ROADMAP-#12 |
| `object.l1.closed-manifold` | Geometrie | L1-Saeulenobjekt geschlossen und mannigfaltig | true | = true | bool | `evidence/object/number-field-12x12.json` | ROADMAP-#6 |
| `object.l1.genus` | Geometrie | L1-Saeulenobjekt: Geschlecht | 0 | = 0 | 1 | `evidence/object/number-field-12x12.json` | ROADMAP-#6 |
| `object.instances.volume-crosscheck` | Konsistenz | Instanz-Volumen Tick 0 minus Saeulennetz-Volumen (Betrag) | 1.933e-12 | <= 1.000e-9 | Einheit^3 | `evidence/object/instances-number-field-12x12.json` | ROADMAP-#6 |
| `water.audit.outside-budget` | Erhaltung | Wasser: Schritte ausserhalb des float32-Rundungsbudgets | 0 | = 0 | Schritte | `evidence/water/water-audit-v1.json` | ROADMAP-#9 |
| `water.audit.steps` | Abdeckung | Wasser: auditierte Schritte | 10800 | >= 10000 | Schritte | `evidence/water/water-audit-v1.json` | ROADMAP-#9 |
| `water.audit.worst-drift-ppm` | Erhaltung | Wasser: groesste Drift in ppm des Budgets | 333333 | <= 1000000 | ppm | `evidence/water/water-audit-v1.json` | ROADMAP-#9 |
| `replay.ab.damped-ratio` | Replay | A/B-Replay a-vs-b: max. Verhaeltnis zum Rundungsbudget (zertifiziert) | 0.04022 | <= 1 | 1 | `evidence/replay/fvm-ab-v1.json` | ROADMAP-#10 |
| `replay.ab.identical-linf` | Determinismus | A/B-Replay a-vs-a: Endabweichung L-unendlich | 0 | = 0 | 1 | `evidence/replay/fvm-ab-v1.json` | ROADMAP-#10 |
| `game.parity.mismatches` | Paritaet | Spiel im Browser: Profile mit Abweichung zu HexGol | 0 | = 0 | Profile | `evidence/game/game-browser-chromium.json` | ROADMAP-#5 |
| `game.parity.profiles` | Abdeckung | Spiel im Browser: gepruefte Regelprofile | 32 | >= 32 | Profile | `evidence/game/game-browser-chromium.json` | ROADMAP-#5 |
| `game.a11y.serious` | Zugaenglichkeit | Spiel: axe-Verstoesse ernst/kritisch (Desktop + Telefon) | 0 | = 0 | Verstoesse | `evidence/game/game-browser-chromium.json` | ROADMAP-#4 |
| `viewer.a11y.serious` | Zugaenglichkeit | Viewer: axe-Verstoesse ernst/kritisch | 0 | = 0 | Verstoesse | `evidence/view/viewer-browser-chromium.json` | ROADMAP-#4 |
| `worker.browser.bit-identical` | Paritaet | Browser-Worker bitgleich zur Node-Evidenz | true | = true | bool | `evidence/object/browser-worker-chromium.json` | ROADMAP-#6 |
| `print.negative-controls` | Messfaehigkeit | Tool3D-Print: Negativkontrollen, die FAIL melden (muessen alle) | 3 | = 3 | Kontrollen | `evidence/print/tool3d-print-score.json` | ROADMAP-#13 |
| `exact.oracle.vectors` | Abdeckung | Exakt-Orakel: Anzahl Vektoren | 200 | >= 200 | Vektoren | `evidence/fvm-exact/exact-oracle-vectors.json` | ROADMAP-#8 |
| `build.viewer.bytes` | Budget | Viewer-Einzeldatei: Groesse (Budget 1 MiB) | 602549 | <= 1048576 | Bytes | `evidence/view/viewer-build.json` | ROADMAP-#4 |
| `build.game.bytes` | Budget | Spiel-Einzeldatei: Groesse (Budget 1 MiB) | 672732 | <= 1048576 | Bytes | `evidence/game/game-build.json` | ROADMAP-#4 |

## Kalibrierung und Pflege

- Aendert sich eine Evidenz bewusst (neuer Lauf, neue Version), schlaegt der Schnappschuss-Vergleich
  fehl. Dann den Wert in `indikatoren.json` **und** in dieser Tabelle nachziehen und die Aenderung im
  PR begruenden. Eine Schranke wird nie still gelockert; eine Lockerung braucht eine Begruendung im PR.
- Neue Evidenz-Datei: mindestens einen Indikator ergaenzen, sonst meldet der Abdeckungstest sie.
- Schranken sind Indikator-Schwellen, **kein Urteil**: kein PASS/Freigabe, Promotion = Marco
  (Querschnitt in `docs/ROADMAP.md`). Was ein Wert *nicht* belegt, steht in `claimGrenze` und in der
  Claim-Grenze der jeweiligen Evidenz.

## Grenzen

- Gemessen wird nur, was als Evidenz committet ist. Optik (Sicht-Gate), Geraete-, Firefox/Safari- und
  Screenreader-Pruefungen sind nicht automatisiert und deshalb hier nicht vertreten (`todo/README.md`).
- Die Schwellen sind aus den dokumentierten Claims abgeleitet (z.B. lateraler Rand O(h) in
  `docs/FVM_neumann_VV.md`, Budget in `docs/WATER.md`), nicht statistisch kalibriert.
