# golhex-3d · `ENG-06` · domain:`hex`

3D-Hexfeld-Kern in TypeScript: deterministische Prismen-Geometrie, ein verifizierter
3D-FVM-Diffusionsoperator und ein Regel-/Claim-Validator — als Fundament dafuer, aus einem
2D-Hexfeld schrittweise 3D-Objekte zu berechnen.

> **Reifegrad: Fundament (M0 abgeschlossen, M1 in Arbeit). Pre-Release, kein Tag,
> keine stabile API.** Die Zeitentwicklung `step()` ist ausdruecklich ein **PLACEHOLDER**
> (`STEP_RULE = 'PLACEHOLDER-conway-b3s23'`, `src/core/simulation.ts:73`) und **nicht** die
> kanonische golhex-Dynamik. Bis das Paritaets-Gate gegen die golhex-Referenz besteht
> (Ticket **ROADMAP-#5** in `docs/ROADMAP.md` — eine ROADMAP-Nummer, **keine**
> GitHub-Issue-Nummer), ist die Ausgabe von `step()` Geruest, keine Physik.

## Was drin ist

| Bereich | Datei | Inhalt |
|---|---|---|
| Hex-Geometrie | `src/hex/grid.ts` | axiale Koordinaten, `hexRound` (fail-closed bei nicht-finiter Eingabe), 6er-Nachbarschaft, Rand-Trunkierung |
| Feld/Determinismus | `src/core/simulation.ts` | kanonische Zustands-Kodierung + `stateHash`, Platzhalter-Regel |
| FVM | `src/core/fvm.ts` | 3D-Laplace auf geraden Prismen-Saeulen (6 laterale + 2 vertikale Nachbarn), Stabilitaets-Assert |
| Regel-Validierung | `src/validation/rules.ts`, `bounded-oracle.ts` | Claim-Typisierung (ADR-004), `PROVEN` nur mit Beweis-Scope, beschraenkt-erschoepfendes Orakel |

Die Tests sind das eigentliche Argument: Golden-Hash-Pins gegen Kodierungs-Drift,
metamorphe Eigenschaften (Translations-Equivarianz, planare D6-Rotation,
Kausal-Radius 1) mit **Vorbedingungs-Guards**, und ein beschraenkt-erschoepfendes
Orakel ueber alle binaeren Traces bis k=4.

## Was das ausdruecklich NICHT ist

- **Kein golhex-Engine-Port.** `src/engines/` existiert nicht (0 getrackte Dateien);
  `src/core/simulation.ts:64` sagt es woertlich: *"It is NOT the golhex-v29 engine port."*
  CA-, rval- und HQST-Engines sind in `docs/CHARTER.md` **geplant**, nicht implementiert.
- **Kein Renderer, kein Viewer, kein Mesh-Export.** Kein Three.js, kein WASM, kein Bake.
- **Keine Physik-Aussage.** Der FVM-Operator ist gegen analytische Orakel getestet
  (Erhaltung, Nullraum, Stabilitaets-Schranke); daraus folgt keine Aussage ueber ein
  simuliertes System.
- **Ausserhalb des Scope (`docs/non-goals.md`): keine Menschen, kein MRT/Scan,
  keine Medizin.**
- **Keine Lizenz erteilt.** Es liegt **keine `LICENSE`-Datei** im Repo (es gab nie eine,
  `git log --diff-filter=A` ist leer), `package.json` traegt `"private": true` und
  `.copier-answers.yml:4` fuehrt `license_spdx: PROPRIETARY`. Ohne Lizenzdatei gilt
  "all rights reserved" — Nutzung, Fork und Weitergabe sind **nicht** gestattet, bis
  eine Lizenz bewusst gesetzt ist (offener Entscheid, `docs/REVIEW_2026-07-11.md` F10).
- **Die `compliance/`-Dokumente sind unausgefuelltes Geruest** (11 `<hier ausfuellen>`-
  Platzhalter in 5 Dateien). Sie sind kein Nachweis, dass die beschriebenen Kontrollen
  existieren.

## Starten

```bash
npm ci --ignore-scripts   # Node >= 22
npm run check             # tsc --noEmit
npm test                  # clean + build + node --test
npm run ci                # beides, so wie die CI es faehrt
```

Lauf 2026-08-26 lokal (Node v24.17.0, npm 11.13.0): **36/36 Tests bestanden, exit 0.**
Die CI (`.github/workflows/ci.yml`) faehrt dieselbe Kette auf Node 22.

## Ordner = Prozess

Jeder Ordner ist ein Prozess mit eigener Betriebsfrage (wie arbeiten / messen /
auditieren / verbessern). Siehe `00_landkarte/README.md`. Mehrere Ordner sind bewusst
noch leer (`.gitkeep`) — sie markieren den Platz, nicht erledigte Arbeit.

| Ordner | Prozess |
|---|---|
| 00_landkarte/ | Code, Zweck, Verwandte, Rueckverweis |
| docs/ | Charter, Konzept, Non-Goals, ADR, Roadmap, offene Entscheide |
| contracts/ | Schemas, Kompat-Matrix (leer) |
| src/ | Kern-Code |
| evidence/ | Ledger, Provenienz, Freshness (leer) |
| tests/ | Testsuiten, Golden Vectors |
| messungen/ | Metriken, Kalibrierung (leer) |
| research/ | Recherche, Wissenstransfer (leer) |
| compliance/ | Datenschutz/Recht, Threat-Model, Audit (Geruest) |
| pr_nr/ | Positiv-/Negativ-Results |
| inventar/ | Inhaltsverzeichnis, Datei-Inventar |
| 007acc/ | Cross-Family-Kommunikation (leer) |
| todo/ | offene Faeden (datiert + Owner) |
| .github/ | CI, Dependabot, CODEOWNERS |

## Doku-Einstieg (`docs/`)

- `CHARTER.md` — Zweck, geplante Engine-Wiederverwendung, Renderer-Trennung, Leiter L0-L6.
- `non-goals.md` — Scope-Schutzmauer.
- `ADR/ADR-001-reproduzierbarkeit.md` — R1/R2/R3 + Provenienz + Gate-Stufung.
- `ADR/ADR-002-prismen-saeulen.md` — Prismen-Saeulen (8 Nachbarn) statt HCP.
- `ADR/ADR-003-sprache-und-bake.md` — TS-only L0-L1 / WASM ab L2; Surface Nets.
- `ADR/ADR-004-rule-validation-semantics.md` — Claim-Typen, `PROVEN`-Bedingungen.
- `FVM_operator.md` — 3D-FVM-Laplace + Stabilitaets-Assert.
- `ROADMAP.md` — Milestones M0-M4, Ticket-Nummerierung `ROADMAP-#n`.
- `OPEN_DECISIONS.md` — offene Entscheide.
- `CONCEPT_golhex-3d_v0.1.md` — Konzept-Basis.
- `REVIEW_2026-07-11.md` — Repo-Audit (Befunde F1-F14).

## Stand der Nebenlinien

Die Fleet-Haertung aus PR #6 (State-Hashing + CI-Supply-Chain) und PR #7
(FVM-Diffusionskernel) ist **gemergt**. Offen sind die GitHub-Issues #2 (M1-Umsetzung)
und #12 (Manifold-Gate).

## Verwandte Arbeit

Die kanonische golhex-Engine (`golhex-v29`/`v31`) und die Wissenskarte des
Engine-Systems liegen **ausserhalb dieses Repos in nicht-oeffentlichen Ablagen**;
von aussen sind sie nicht erreichbar. Verweise darauf in `docs/` sind interne Zeiger.

---
*Coworker Research / Coworkerz*
