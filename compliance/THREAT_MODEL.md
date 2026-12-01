# Threat-Model · golhex-3d · `ENG-06`

> **Entwurf 2026-11-19 (Coworkerz), nicht ratifiziert.** Beschreibt nur, was im Repo nachlesbar ist
> (Belege je Zeile). Ersetzt keine Sicherheitsanalyse; Einstufung und Abnahme = Marco.

## Was das Repo ist

Eine Rechenbibliothek (TypeScript, Node >= 22) mit Tests, Evidenz-Werkzeugen und einem Offline-Viewer als
Einzeldatei. Keine Laufzeit-Abhaengigkeiten (`package.json` hat nur `devDependencies`), kein Server, kein
Konto, keine Telemetrie im Laufzeitpfad.

## Trust-Boundaries

| Grenze | Was sie trennt | Schutz heute | Beleg |
|---|---|---|---|
| Aufrufer -> Adapter (`src/engines/`) | fremde Zustaende und Nachbartabellen | fail-closed Validierung; Wasser: Kopie vor der Pruefung, Kern rechnet auf der intern nachgebauten Tabelle | `docs/WATER.md` ("Aufrufer"), `tests/hexgol-water.test.ts` |
| Hauptthread <-> Web Worker | Tick-Protokoll `golhex-tick-protocol-v1` | Validierung, Anfrage-IDs, Recycle-Besitz | `docs/L1_FIELD_OBJECT.md`, `tests/tick-worker.test.ts` |
| Viewer-HTML -> Browser | Offline-Einzeldatei | reine Hash-CSP (`default-src 'none'`, `connect-src 'none'`), Trusted Types, Live-Proben | `docs/VIEWER.md` |
| Repo -> vendorte Vertraege | Produzenten-Vektoren (JSON) | sha256 je Datei im Test gepinnt, Generator im CI nachgerechnet | `contracts/`, CI-Job `producer` |
| CI -> fremder Code | HexGol-Checkout am gepinnten Commit; **Node-Code daraus wird ausgefuehrt** (Engine, Generatoren); zweiter Checkout am Kopf von HexGol #227 fuer den Wasser-Vertrag | Pin per Commit-SHA, Engine-Blob-Pruefung, `permissions: contents: read`, `persist-credentials: false`, Actions per SHA gepinnt | `.github/workflows/ci.yml` |
| CI -> Paketquellen | npm, PyPI | `npm ci --ignore-scripts` mit Lockfile; `pip --require-hashes --only-binary` | `.github/workflows/ci.yml`, `research/requirements.txt` |

## Untrusted Inputs

- Zustaende, Tabellen und Optionen an den Adaptern und am Tick-Protokoll (siehe oben).
- Der HexGol-Checkout im CI: gleicher Owner, aber anderes Repo. Ein kompromittierter Pin wuerde im
  CI-Job `producer` Code mit Lesezugriff auf dieses Repo ausfuehren. Der Pin ist ein Commit-SHA, kein Branch.
- Vendorter Wasser-Vertrag (`contracts/golhex-planar-water-golden-v1/`): Bytes per Pin-Datei (sha256,
  Git-Blob) im Test gepinnt, im CI gegen HexGol #227 per `diff -r` und Generator `--check` nachgeprueft.
- Dependabot-PRs (Toolchain, Actions): Review vor Merge, `--ignore-scripts`.

## Assets & Credentials

- **Keine Secrets im Repo** und keine im CI verwendet (Workflow nutzt nur das Standard-Token mit Leserecht).
- Kein Release-Signing, keine Build-Attestierung, keine signierte Herkunft der Evidenz: **offen**
  (sha256 belegt Integritaet, nicht Herkunft).
- Erzeugnisse: Viewer-HTML (bytegleich reproduzierbar, Pin in `evidence/view/viewer-build.json`), GLB-Exporte.

## Bekannte Luecken

- Keine formale Analyse (STRIDE o.ae.), kein Pen-Test.
- Viewer nur in Chromium geprueft; echte Geraete und andere Browser offen (`todo/README.md`).
- `SECURITY.md` nennt GitHubs Private Vulnerability Reporting als Meldeweg; der Weg traegt nur, wenn
  die Funktion in den Repo-Einstellungen eingeschaltet ist (vor einer Veroeffentlichung pruefen).
- Supply-Chain der devDependencies wird nur ueber Lockfile und Dependabot gefuehrt.

## Schutzklassen (5-Tier)

Vorschlag: **T1 (intern)**, Details und Begruendung in `DATA_CLASSIFICATION.md`. Entscheid = Marco.
