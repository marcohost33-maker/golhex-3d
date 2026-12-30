# GolHex 3D

**Zellulaere Automaten und Diffusion auf einem Hexagon-Prismen-Gitter, als 3D-Saeulen im Browser — mit
nachgerechneten Zahlen statt Behauptungen.** (`ENG-06`, Domaene `hex`)

*English summary:* GolHex 3D computes objects on and from a hexagonal prism grid. It ships a playable,
fully offline single-file HTML game (16 totalistic HexGol rules, bit-identical to the HexGol production
engine), a verified 3D finite-volume diffusion operator with exact mass/energy audits, Surface Nets
meshing with a manifold gate, and GLB export. TypeScript, no runtime dependencies, no network access at
runtime. Status: **pre-release**, documentation mostly in German.

**Im Browser oeffnen: https://golhex-3d.pages.dev** (Name, Version und Commit der ausgelieferten Fassung stehen in
[`version.json`](https://golhex-3d.pages.dev/version.json))

![Studio-Oberflaeche GolHex 3D Field 0.4.0, dunkel, Startansicht](evidence/studio/studio-desktop.png)

## GolHex 3D Field 0.4.0 (Studio-Oberflaeche)

Die Studio-Oberflaeche ist eine einzelne HTML-Datei (`studio/dist/index.html`), die ohne Server und ohne Netz laeuft:
mehrschichtige Diffusion auf Hexprismen, Zellautomaten, Missionen, Wasser-, CA- und FVM-Labor, Export als JSON, CSV,
PNG und GLB. Sie ist immer dunkel, auch wenn das System auf hell steht; der Kontrastmodus von Windows (forced colors)
und der Druck haben eigene Regeln. Der Rechenkern ist der unveraenderte Stand R19-RC1 (`studio/original/`,
Herkunft in `studio/PROVENANCE.json`); exportierte Dateien nennen ihn weiterhin als Erzeuger.

Unter der Adresse oben liegt die Studio-Oberflaeche seit dem 2026-12-23 (0.3.0; vorher die spielbare Datei 0.2.0,
naechster Abschnitt); welche Version gerade ausgeliefert ist, sagt `version.json`. Die spielbare Datei behaelt ihre eigene Version aus
`package.json` und laesst sich weiter mit `npm run build:game` bauen.

```sh
npm run build:studio:check   # Studio-Datei bytegleich aus Original + Transform nachbauen
npm run verify:studio        # Browser-Gate in Chromium (tools/studio-check.mjs)
npm run build:pages          # Publish-Ordner build/pages/ fuer Cloudflare Pages; laedt nichts hoch
npm run verify:webapp        # Browser-Gate der installierbaren Fassung (tools/webapp-check.mjs)
```

### Als App installieren (ab 0.4.0)

Die Webfassung laesst sich installieren: in Chrome auf Android und am Rechner ueber das Menue "App installieren", auf dem
iPhone in Safari ueber Teilen und "Zum Home-Bildschirm". Sie startet dann auch ohne Netz. Neue Versionen kommen unter
derselben Adresse: Beim Start mit Netz laedt die App die aktuelle Seite; ohne Netz startet die zuletzt vollstaendig
gespeicherte. Ein eigener neuer Link oder eine Neuinstallation ist nicht noetig.

`index.html` der Webfassung unterscheidet sich von der Studio-Datei nur im CSP-Tag und in einer eingefuegten Zeile
(Manifest, Icons, Anmeldung des Offline-Speichers). Die unveraenderte Einzeldatei liegt daneben als
[`golhex-3d-field.html`](https://golhex-3d.pages.dev/golhex-3d-field.html). Name und Icons stehen in `app/`.

## Was es ist

![Spielansicht: HexGol-Regeln als 3D-Saeulen](evidence/game/game-desktop.png)

- **Spielbare Offline-Einzeldatei** (`npm run build:game`): die 16 totalistischen HexGol-Regeln (B/S,
  Standard H:B2/S34) auf einem Feld 16/24/32, Torus oder Rand, als 3D-Saeulen (Hoehe = Alter oder Zustand).
  Zellen per Klick/Tipp setzen, Malen, Zufall, Start/Pause/Schritt/Tempo, Tastatur, `prefers-reduced-motion`.
  Jeder Tick laeuft im Web Worker; die Paritaet zu HexGol wird im Browser geprueft (32 Profile x 65 Zustaende
  bitgleich). Reine Hash-CSP, `connect-src 'none'`: die Datei laedt nichts nach und sendet nichts.
- **Diffusion (FVM)** auf Prismen-Saeulen (6 seitliche + 2 vertikale Nachbarn): exaktes CFL-/Maximumprinzip-
  Praedikat, exakte binary64-Masse- und Energie-Audits, Isotropie- und Neumann-Rand-V&V gegen ein
  unabhaengiges numpy-Orakel (`docs/FVM_operator.md`, `docs/FVM_neumann_VV.md`).
- **Wasser** als opt-in-Adapter: HexGol-`stepWater` bitgleich nachgebaut, geschichtete 3D-Erweiterung mit
  exaktem Masse-Audit (`docs/WATER.md`). Seit v0.2.0 als Modus "Wasser" in der spielbaren Datei (Worker-Engine,
  aufrechtes Hexfeld mit Schichten als Tiefe, Masse-Audit in jedem Schritt; ADR-005 ACCEPTED seit 2026-12-01). Kein
  Hydrodynamik-Claim; getrennt vom Repo `wasser-matrix` (IAPWS-95), siehe `docs/WATER.md` "Abgrenzung".
- **Geometrie:** Zahlenfeld `v2(3n+1)` und Hoehenfeld -> geschlossenes Saeulen-Netz, Surface Nets auf dem
  Prismen-Dual, kombinatorisches Manifold-Gate, exaktes Selbstschnitt-Gate, GLB-Export mit Khronos-Validator
  (`docs/L1_FIELD_OBJECT.md`, `docs/SURFACE_NETS.md`).
- **Event-Sourcing + A/B-Replay** der FVM mit Hash je Checkpoint und exaktem Kontraktions-Zertifikat
  (`docs/EVENT_REPLAY.md`).

## Schnellstart

Voraussetzung: Node.js >= 22.

```sh
npm ci --ignore-scripts
npm run ci            # Typecheck + alle Tests
npm run build:game    # -> build/game/golhex-3d-v<version>.html, im Browser oeffnen (offline)
npm run build:viewer  # -> build/viewer/golhex-3d-viewer.html (Diffusions-Viewer)
```

Die Builds sind bytegleich reproduzierbar; Pins in `evidence/game/game-build.json` und
`evidence/view/viewer-build.json` (`npm run build:game:check` / `build:viewer:check` vergleicht).

Evidenz neu erzeugen bzw. auf Drift pruefen (je `:check` ohne Schreiben): `npm run evidence:mesh`,
`evidence:object`, `evidence:replay`, `evidence:instances`, `evidence:water`. Browser-Gates (Chromium der
gepinnten Playwright-Version; `GOLHEX_CHROMIUM=/pfad/zu/chrome` setzt ein anderes Chromium):
`npm run verify:game`, `verify:viewer`, `verify:browser-worker`. Druck-Score (Tool3D-Print, lokal):
`npm run export:print`, dann `research/tool3d_print_score.py` (`docs/PRINT_SCORE.md`).

## Status und Grenzen

Stand 2026-12-23, Details in `docs/ROADMAP.md`, offene Faeden in `todo/README.md`.

- **Pre-release.** Kein Tag, kein Release, keine Support-Zusage. Versionen: Studio-Oberflaeche 0.4.0,
  spielbare Datei 0.2.0.
- **M0** abgeschlossen (Charter, Non-Goals, ADR-001..004). **M1:** Paritaetsvertrag HexGol Golden Vector
  v1-v3 (ROADMAP-#5, `docs/HEXGOL_PLANAR_PARITY_V1.md`, `..._V2.md`), Zahlen-/Hoehenfeld (ROADMAP-#6/#7),
  Three.js-Renderer als Offline-Einzeldatei (ROADMAP-#4/#6, `docs/VIEWER.md`). Offen: Sicht-Gate des Viewers.
- Der generische 3D-Schritt `step()` in `src/core/simulation.ts` ist weiterhin ein **PLACEHOLDER**
  (`STEP_RULE = 'PLACEHOLDER-conway-b3s23'`), bis das Paritaets-Gate von ROADMAP-#5 ueber die Profilmatrix
  besteht; das Spiel nutzt bereits die paritaetsgepruefte planare HexGol-Engine. ROADMAP-#5 ist eine
  ROADMAP-Nummer, keine GitHub-Issue-Nummer.
- Gepruefte Umgebung: Chromium (lokal und im CI, SwiftShader). Andere Browser und echte Geraete sind offen.
- **Keine Physik-, Fertigungs- oder Medizin-Aussage.** Scope-Grenzen in `docs/non-goals.md`
  (keine Menschen-, Scan- oder Medizindaten).
- Exportierte GLB-Dateien sind Geometrie-Demonstrationen, keine geprueften Druck- oder Bauteile.

## Wie geprueft wird

Das CI (`.github/workflows/ci.yml`, Actions per SHA gepinnt, `permissions: contents: read`) faehrt vier Jobs:
`test` (Typecheck inkl. Viewer/Spiel, alle Tests, Exact-Orakel `--check`, bytegleicher Viewer-Nachbau),
`producer` (HexGol-Golden-Vectors am gepinnten HexGol-Commit nachgerechnet, Wasser-Mutationsprobe),
`oracle` (numpy-Neumann-Orakel `--check`, `pip --require-hashes`) und `browser` (Viewer-, Spiel-,
Worker- und Studio-Gate in Chromium). Indikatoren mit Schranken: `messungen/README.md`.

## Aufbau

Jeder Ordner ist ein Prozess mit eigener Betriebsfrage (`00_landkarte/README.md`).

| Ordner | Inhalt |
|---|---|
| `src/` | Kern-Code (Gitter, FVM, Engines, Mesh, Objekt, Replay, Viewer-Datenvertrag, Worker) |
| `game/`, `viewer/` | Spiel- und Viewer-Oberflaeche (Offline-Einzeldatei) |
| `studio/` | Studio-Oberflaeche GolHex 3D Field: Original R19-RC1, Zusatz-CSS, gebaute Datei, Herkunft |
| `tests/` | Testsuiten, Golden Vectors, Positiv-/Negativkontrollen |
| `contracts/` | Golden-Vector-Vertraege mit HexGol (Produzent) |
| `evidence/` | maschinell erzeugte Evidenz, Build-Pins, Screenshots |
| `docs/` | Charter, Non-Goals, ADRs, Roadmap, Methoden-Dokumente |
| `research/` | unabhaengige Orakel (Python) |
| `messungen/` | Indikatoren-Register |
| `compliance/` | Datenklassifikation, Threat-Model (Entwurf), Audit |
| `pr_nr/` | Positiv-/Negativ-Resultate (was trug, was nicht) |
| `inventar/`, `todo/`, `archiv/`, `007acc/` | Inventar, offene Faeden, Archiv, Cross-Review-Ablage |
| `tools/` | Build-, Browser-Gate- und Differential-Skripte |

## Doku-Einstieg (`docs/`)

- `CHARTER.md` — Zweck, Engine-Wiederverwendung, Renderer-Trennung, Leiter L0-L6.
- `non-goals.md` — Scope-Schutzmauer.
- `ADR/ADR-001-reproduzierbarkeit.md` — R1/R2/R3 + Provenienz + Gate-Stufung.
- `ADR/ADR-002-prismen-saeulen.md` — Prismen-Saeulen (8 Nachbarn) statt HCP.
- `ADR/ADR-003-sprache-und-bake.md` — TS-only L0-L1 / WASM ab L2; Surface Nets + Manifold-Gate.
- `ADR/ADR-005-wasser-modellwahl.md` — Wasser-Modellwahl und Schnittvertrag (ACCEPTED 2026-12-01).
- `FVM_operator.md`, `FVM_neumann_VV.md` — 3D-FVM-Laplace, Stabilitaet, Neumann-Rand-V&V.
- `SURFACE_NETS.md` — Iso-Flaeche auf dem Prismen-Dual, Manifold-Beweisskizze.
- `L1_FIELD_OBJECT.md` — Zahlenfeld `v2(3n+1)` + Hoehenfeld -> geschlossenes Saeulen-Netz.
- `HEXGOL_PLANAR_PARITY_V1.md`, `HEXGOL_PLANAR_PARITY_V2.md` — Paritaetsvertrag mit HexGol, Profilmatrix.
- `WATER.md` — HexGol-Wasser: planare Paritaet, geschichtete 3D-Erweiterung, Schranken, Worker-/Spiel-Anbindung, Abgrenzung zu `wasser-matrix`.
- `VIEWER.md` — Three.js-Renderer, Offline-Einzeldatei mit Hash-CSP, Browser-Gates, spielbare Datei.
- `EVENT_REPLAY.md` — Event-Log, A/B-Replay, Kontraktions-Zertifikat, Differenzfeld-SVG.
- `PRINT_SCORE.md` — Tool3D-Print-Validator-Score der GLB-Exporte.
- `ROADMAP.md`, `OPEN_DECISIONS.md`, `CONCEPT_golhex-3d_v0.1.md`, `REVIEW_2026-07-11.md`.

## Verwandte Projekte

- **HexGol** (2D-Spiel, Produzent der Golden Vectors): https://github.com/marcohost33-maker/HexGol

## Lizenz

[Apache License 2.0](LICENSE), siehe auch [NOTICE](NOTICE). Eingebundene Drittsoftware im Build
(three.js) steht unter ihrer eigenen Lizenz (MIT); ihr Lizenzvermerk bleibt in den gebauten Dateien
erhalten.

## Sicherheit und Mitwirken

Sicherheitsluecken bitte nicht als oeffentliches Issue melden, sondern nach `SECURITY.md`.
Hinweise zum Mitwirken: `CONTRIBUTING.md`. Zitieren: `CITATION.cff`.
