# HANDOFF R19: GolHex 3D Studio-Linie (Zweig vero/studio-r19, lokal, NICHT gepusht)

Stand 2026-12-16. Basis: origin/main 8cce57d8e987f63389b0a49b23e41ace3eb55e29. Code-Kopf vor diesem Handoff-Commit:
563ecc13625892decc9a25f997dee2ebff37b24a. Für den Commit dieser Datei gilt `git log -1`.
Es gab keine Aussenaktion (kein Push, PR, Deploy oder wrangler).
studio/dist/index.html sha256 0ce79e033af501c30880a7ae453ae610a76896a4023021339c449cf1e8f93b1e (aus Original und Transform byte-reproduzierbar, `node tools/build-studio.mjs` → OK).

## B1 Intake (erledigt)
Quelle 007acc2 und `0 Htmls und develop links` (nur gelesen). Alle Hashes wurden aus Scratchpad-Kopien mit sha256sum im eigenen Lauf gebildet.
- 14/14 HTML-Stände (R17, R17.1, R18 … R18.8, R19-RC1) stimmen mit den SHA-256 aus den Handoffs überein. Die Kette steht in `studio/PROVENANCE.json`.
- Die Bundles R18 … R18.4 haben laut Handoff denselben Ist-Hash. R18.5 … R19-RC1 haben keinen Soll-Hash im Handoff.
- Interne Manifeste: 11/11, 12/12, 16/16, 22/22, 33/33, 39/39, 47/47, 48/48, 58/58, 58/58 und R19-RC1 95/95. R18 hat kein Manifest.
- 06_WISSEN R19-RC1 (6 TSV + REVIEW_R19.md) ist byte-identisch zu den Kopien im Bundle.
- **GolHex „R18.9“: nicht vorhanden.** Der einzige Treffer für R18_9 ist NIGIN VegetationLab (2026-12-04), ein anderes Projekt.
- Offene Gates laut ROADMAP.tsv: G01 file://, G02 WebGL2, G03 Khronos und G04 Geräte (alle P0). Dazu P1 G05–G10 und P2 G11–G13.

## B2 lokale Verifikation am Original afd6ca0c… (erledigt)
- Node-Suite + oracle.py (Bundle-Skripte, Scratchpad): 9/9 mit rc=0.
  - Strict: 511+22 = 533; Hash: 144.
  - CA: 32 Profile, 2496 Zustände, 13 Negativfälle; 96 SHA-Sequenzen.
  - Wasser: 26 Checkpoints, 1080+1080, 10 Negativfälle.
  - FVM: 137 Fälle, 15 Negativfälle; Oracle 137/37740; Geometrie: 2400 Strahlen.
- Python-Browser-Suites: 8/8 PASS mit Python-Playwright 1.66 in einer venv im Scratchpad, headless-shell 159 und echter GPU über `--use-angle=d3d11`.
  - Mit SwiftShader: 6/8. test_golhex_r18_2 scheitert an der Export-Gruppe (Timeout 12 s unter SwiftShader bei aktivem WebGL2-Stapel mit 6536 Instanzen). test_r184 ist zeitlich instabil (2 von 6 Läufen rot) → P3, Test-Timing, kein Produktdefekt.
  - Nötige Anpassungen an den Kopien: `/usr/bin/chromium` → Umgebungsvariable; `-X utf8`, weil `read_text()` ohne encoding unter cp1252 bricht (P3-Portabilitätsbefund der Bundle-Skripte).
- **Echtes WebGL2:** `ANGLE (Intel, Intel(R) UHD Graphics (0x00008A56) Direct3D11 vs_5_0 ps_5_0, D3D11)`.
  - test_gpu_device.py über file:// mit Chromium 156 headed: PASS, rc=0 (Framebuffer, Kontextverlust und -wiederherstellung).
  - **P2:** test_gpu_device.py besteht auch auf SwiftShader. Das Gate unterscheidet keine Software-GPU und protokolliert nur den maskierten Wert „WebKit WebGL“. tools/studio-check.mjs `--gpu=hardware` schliesst diese Lücke.
- Firefox: BLOCKED. Installiert ist firefox-1543, Playwright 1.65 braucht 1572 (Protokollfehler); kein Download.
- UI-Grundlinie am Original (studio-check): 9/15 PASS.
  - FAIL: csp (style-src 'unsafe-inline'), Skip-Link fehlt, #scene ohne sichtbaren Fokusring (`#scene{outline:none}` schlägt `canvas:focus-visible`, WCAG 2.4.7), Ziele 40 px, kein Hellmodus, kein Print.
  - Neuer Befund **P2:** Bei 841–1200 px ist die Kopfleiste breiter als der Viewport. Die App wird ~1212 px breit, mit horizontalem Bildlauf und abgeschnittener rechter Seitenleiste.

## B3/B4 Integration + Härtung (erledigt)
- `studio/original/…R19_RC1….html` liegt unverändert vor (Pin afd6ca0c…). `studio/dist/index.html` = R19.1, erzeugt aus `tools/build-studio.mjs` + `studio/src/ui-hardening.css`.
  - Der Transform besteht aus exakten Ersetzungen mit fester Trefferzahl, angehängtem CSS und neu berechneten CSP-Hashes.
  - Den Hash `Etr4eV…` des Original-Skripts reproduziert er als Positivkontrolle.
- Änderungen:
  - CSP ohne unsafe-* (style-src als Hash); 14 style-Attribute → Klassen, 2 davon in Skript-Templates.
  - Skip-Link → #scene; Fokusring für #scene.
  - 44-px-Primäraktionen auf Desktop, Telefon, im Querformat und bei 320 px.
  - Hellmodus für den Bedienrahmen. 3D-Bühne und Labor-Dialoge bleiben bewusst dunkel.
  - forced-colors, Print, Überlauf-Fix für 841–1200 px.
  - Kontoname aus dem About-Text entfernt; Version R19.1 (Kern R19-RC1). Der Titel endet weiter auf R19-RC1, weil der Selbsttest das prüft.
- Der eigene Dialog des Originals (role=dialog, aria-modal, Tab-Falle, Esc, Fokus-Rückgabe) ist geprüft und **unverändert**. confirm/alert/prompt kommen nicht vor.
- Parität am Build 0ce79e03…:
  - Node-Suite 9/9; die Ausgabe ist identisch zum Original (ohne Zeiten und Hashes).
  - Python 8/8 mit echter GPU; Evidenz-JSON identisch zum Original (5 Dateien verglichen).
  - test_gpu_device file:// headed: PASS.

## B5 Tests/CI (weitgehend erledigt)
- `tests/studio-static.test.ts` S1–S5: 5/5 PASS (tsc und node --test).
  - S1 Pin und Provenienz; S2 Reproduzierbarkeit; S3 CSP-Hash.
  - S4: 6 Numerik-Regionen byte-gleich, und das Skript weicht nur um die deklarierten Ersetzungen ab.
  - S5: keine nativen Dialoge, keine Pfade oder Kontonamen.
- `tools/studio-check.mjs` mit 15 Gruppen am Build: 15/15 PASS (SwiftShader).
- npm: build:studio, build:studio:check, verify:studio. ci.yml: Schritt im Job test und im Job browser (CI nicht gelaufen → lokal grün, CI offen).
- Diskriminierung:
  - DK-20261216T130843-b99176dc0bf5: S3/S4/S5 3/3 DISKRIMINIERT.
  - DK-20261216T130917-d27b9f0e1470: F1 fixierter Kopf verdeckt den Fokus und F2 Fokusring diskriminieren. D1 Escape und D2 Fokus-Rückgabe sind **ROT, Art unbestimmt**.
    - Vermutete Ursache (nicht gemessen): Die Positivkontrolle in `buildStudio` wirft bei mutiertem Original, bevor der Browser läuft. Das wäre ein falscher Grund, gleiche Klasse wie „Wächter enthielt X“.

## OFFEN / Nächster Schritt
1. `buildStudio(bytes,{verifyOriginal:false})` für `--from-source` einführen (Hash-Kontrolle und CSP-Altvergleich nur im CLI-Pfad), danach D1/D2 erneut fahren. Spec: Scratchpad `dk/spec_browser_a.json`.
2. DK-Teil B noch nicht gefahren: C1 CSP im Browser, T1 Ziele, K1 Skip-Link, H1 Hellkontrast (`dk/spec_browser_b.json`).
3. Volle Repo-CI-Kette lokal noch nicht gefahren (npm run ci, build:viewer:check, build:game:check, Mutationsprobe, exact_oracle, verify:*, oracle-Job). Davor nicht „grün“ melden.
4. CHANGELOG-Eintrag [Unreleased] „Studio-Linie R19.1“ fehlt noch.
5. Equalita und Cross-Family (007acc2) auf diesen Zweig. Danach Deploy-Entscheid durch Marco.
6. Offen aus 007acc2: G01 auf dem Zielgerät, G03 Khronos-Validator, G04 physische Geräte, G06 verify_original_fixtures gegen einen gepinnten Checkout.

## Nicht wiederholen
- Bundle-Python ohne `-X utf8` unter Windows; SwiftShader-Ergebnisse als GPU-Beleg werten.
- `studio/dist` ohne die Ausnahme in .gitignore anlegen (`dist/` würde es schlucken).
- Für die Hintergrundprüfung des Themes axe-Werte „incomplete“ als PASS lesen. Dunkel: 85 Knoten, nicht messbar (Gradients).

## R19.1 Abschluss 2026-12-16 abends (begonnen 22:18 +01:00)
Weiterhin keine Aussenaktion (kein Push, PR, Deploy, wrangler). Test-Port 5191.

### Block 0 Bestand (22:18)
- `git status --porcelain` leer; HEAD 68e5e0596321404107bd7d91d05a3e24a1235ad6 auf vero/studio-r19.
- `git fetch origin` exit 0; origin/main = 8cce57d8e987f63389b0a49b23e41ace3eb55e29 (= Basis, merge-base identisch).
  `git rev-list --left-right --count HEAD...origin/main` → `6 0` (6 eigene Commits, 0 hinter main).
- `gh pr list -R marcohost33-maker/golhex-3d --state all`: offen nur #56 (playwright 1.65.2) und #55 (setup-node 7.2.0), beide Dependabot vom 2026-12-11; keine Kollision.
- 007acc2/02_ANTWORTEN: jüngste GolHex-Datei 2026-11-30 → keine neue Lieferung heute.
- Ursache D1/D2 aus dem Ledger erhärtet: beide Mutanten starben nach 0,95 s bzw. 1,24 s (Grundlinie 4,1 s / 3,1 s),
  also vor dem Browserstart. Das passt zur Vermutung (Positivkontrolle in `buildStudio` wirft bei mutiertem Original).

### Block 1 D1/D2 Ursache + Fix (22:20–22:31), Commit 1d11f45c2c41c41722a13c0ada67ce9f58cabac6
- Ursache GEMESSEN (nicht mehr vermutet): Skript `probe_d1_cause.mjs` (Scratchpad) ruft `buildStudio` mit den
  D1/D2-Mutanten auf → beide werfen `Error: CSP hash function does not reproduce the original script hash`.
  Das ist kein `ERR_ASSERTION`, daher stufte das DK-Werkzeug korrekt „ROT (Art unbestimmt)“ ein.
- Fix: `buildStudio(bytes, css, { verifyOriginal })`, Vorgabe `true` (CLI-Build und CI unverändert streng).
  Nur `studio-check --from-source` übergibt `false`. Auch dann muss die Original-CSP exakt ihre Form haben; nur
  der Skript-Hash darf abweichen. `node tools/build-studio.mjs` → exit 0, dist weiter 0ce79e03… (byte-gleich).
- Neuer Wächter S6 in `tests/studio-static.test.ts`. Er prüft drei Dinge: Die Vorgabe wirft bei mutiertem Skript.
  `false` baut die CSP mit dem neuen Hash. `false` am unveränderten Original ergibt dist byte-gleich (Positivkontrolle).
  `false` mit veränderter CSP-Form wirft. `npm run build` exit 0; `node --test dist/tests/studio-static.test.js` 6/6 pass, exit 0.
- **DK-20261216T212953-265885ec179b (head 1d11f45, VOLL): D1 und D2 DISKRIMINIERT** (ERR_ASSERTION, `--only=dialog`).
  Todesursache gegengelesen an Mutanten-Seiten aus `write_mutants.mjs` mit `studio-check --html … --only=dialog`.
  D1 stirbt an `after Escape {"open":true,"focus":"closeModal"}`, D2 an `after Escape {"open":false,"focus":""}`.
  Beide Male ist es die Escape-Zusicherung (studio-check.mjs:259 am Kopf 1d11f45; GPU-Zusicherung :360). Grundlinie dist: dialog PASS, exit 0.
- Port-Beleg: Port 5191 war frei. Die über `http://127.0.0.1:5191/` ausgelieferte Seite hat sha256 0ce79e03…
  und ist damit identisch mit studio/dist/index.html (curl während `--only=focus`, exit 0).

### Block 2 GPU-Gate `--gpu=hardware` (22:31–22:36)
- Positivkontrolle: `node tools/studio-check.mjs --only=webgl --gpu=hardware --port=5191` → exit 0, Chromium 159.0.8154.6.
  Renderer `ANGLE (Intel, Intel(R) UHD Graphics (0x00008A56) Direct3D11 vs_5_0 ps_5_0, D3D11)`, software=false.
- Software-Modus (`--gpu=software`): exit 0, Renderer `… SwiftShader Device (Subzero) …`, software=true.
  Dieser Modus protokolliert nur und urteilt nicht. CI nutzt ihn.
- Negativkontrolle: `hwArgs` von Hand auf SwiftShader gesetzt, dann zurückgesetzt (`git status` leer).
  Ergebnis exit 1 mit `hardware GPU requested, got software renderer: ANGLE (Google, Vulkan 1.3.0 (SwiftShader …`, ERR_ASSERTION.
- **DK-20261216T213129-62cd96a531d2 (head 1d11f45, VOLL): G1 DISKRIMINIERT.** Die Grundlinie mit echter GPU war grün.
- Grenze: Die Erkennung läuft über eine Regex auf dem UNMASKED-Renderer. Ein Treiber, der sich nicht als
  SwiftShader, llvmpipe, softpipe, WARP oder „Basic Render“ ausweist, würde durchrutschen. Das ist nicht gemessen.

### Block 3 DK Teil B, S6-DK, lokale CI-Kette, CHANGELOG (22:36–23:05)
- **DK-20261216T213330-eb8540a80453 (head 0256019, VOLL): C1 CSP, T1 Ziele, K1 Skip-Link, H1 Hellkontrast 4/4 DISKRIMINIERT** (ERR_ASSERTION, je `--only=<gruppe>`).
- **DK-20261216T213453-1948f66a802c (head 0256019, VOLL): S6a (Vorgabe kippt) und S6b (CSP-Formprüfung aus) 2/2 DISKRIMINIERT.**
  Lauf mit `node --test --test-name-pattern=^S6 `; die Vorprüfung zeigte tests 1 / pass 1.
- Lokale Nachfahrt von `.github/workflows/ci.yml` am Kopf 0256019aff4d9295dc6229a273c4a93d8eeb237a mit Node v24.17.0
  (CI nutzt Node 22) und Python 3.14.4 (`py -I` statt `python3 -I`). Skripte `ci_test_job.sh` und `ci_browser_job.sh` liegen im Scratchpad.
  - Job test: `npm ls --all` 0; `npm run ci` 0 (node --test 476/476 pass, 0 fail); `build:viewer:check` 0 (a03387f2…).
    `build:game:check` 0 (03ce317e…); `build:studio:check` 0 (0ce79e03…); `water-game-mutation-probe` 0 (61/61 gefangen).
    `exact_oracle.py --check` 0.
  - Job browser: `verify:viewer` 0 (alle Gates, Chromium 159.0.8154.6, SwiftShader). `verify:game` 0. `verify:browser-worker` 0.
    `build-studio && studio-check --port=5191` 0 (15/15 PASS). `git diff --exit-code -- . ':(exclude)*.png'` 0.
    9 Screenshots (*.png) wurden wie vorgesehen neu geschrieben. Sie liegen gesichert unter Scratchpad `ci/png_local/`
    und wurden danach mit `git restore` auf HEAD zurückgesetzt.
  - OFFEN, mit Grund:
    - `npm ci --ignore-scripts` nicht nachgefahren: Es löscht node_modules und lädt über den schwachen Hotspot neu.
      Ersatzbeleg ist `npm ls --all` exit 0.
    - `playwright install --with-deps` gilt nur für Linux; lokal ist Chromium 159 vorhanden.
    - Die Jobs oracle (numpy-venv) und producer (HexGol-Checkout) sind nicht Teil des Auftrags.
    - Ubuntu und Node 22 bleiben bis zum echten CI-Lauf offen.
  - **Merge-Verdikt: LOKAL_GRUEN** (kein Push, keine CI, kein Review am Kopf).
- CHANGELOG [Unreleased]/Added: Eintrag „Studio-Linie R19.1“. `node --test dist/tests/docs-references.test.js` → 4/4, exit 0.

### Block 4 Entscheide (nur aufbereitet, NICHT entschieden) und Aussenaktion (23:05)
Das Repo ist PUBLIC (`gh repo view`), Default-Branch main. Im Repo gibt es kein Deploy-Ziel: kein wrangler,
kein pages.dev, nur der Workflow ci.yml.
- **E1 Deploy-Ziel.**
  - A: kein Hosting, nur die Offline-Datei im Repo (`studio/dist/index.html`).
    Kosten 0. Dagegen: Marco kann nicht am Gerät testen (G04), und file:// auf dem iPhone ist eingeschränkt.
  - B: GitHub Pages des öffentlichen Repos. Kosten: Pages-Einrichtung, das ist eine Sichtbarkeits- und Marco-Sache.
    Dagegen: Die Seite ist sofort öffentlich und indexierbar, und echte CSP-Header gibt es nicht (nur meta).
  - C (Empfehlung): eigenes Cloudflare-Pages-Projekt als noindex-Vorschau, Muster nma-studio.
    Kosten: neues Projekt plus `_headers` (CSP als Header, `X-Robots-Tag: noindex`), das gibt es noch nicht.
    Dagegen: ein weiteres Projekt zu pflegen; Deploy bleibt Marco-Gate.
- **E2 Name.**
  - A (Empfehlung): „R19.1“ wie gebaut, Titel „… R19.1 · Kern R19-RC1“, Version im Bauwerkzeug.
    Dagegen: „.1“ auf einem RC-Kern ist ungewöhnlich.
  - B: „R19“ (final). Dagegen: Der Kern ist laut 007acc2 ein Release-Kandidat; das wäre überclaimt.
  - C: „R19-RC2“. Dagegen: Der Kern selbst ist unverändert RC1. RC2 suggeriert eine neue Kernlieferung, die es nicht gibt.
- **E3 Hellmodus.**
  - A (Empfehlung): nur der Bedienrahmen hell; 3D-Bühne und Labor-Dialoge bleiben dunkel. Ist-Stand, H1 diskriminiert.
    Dagegen: Der Mischzustand wirkt im Hellmodus uneinheitlich.
  - B: auch die Labor-Dialoge hell. Kosten: neuer Umfang, Kontrastmessung der Canvas-Labels, Eingriff nahe Numerik-UI.
    Dagegen: höheres Risiko, und Canvas-Farben stehen im Original-Skript.
  - C: kein Hellmodus. Kosten: Die Gate-Gruppe `themes` müsste fallen.
    Dagegen: Rückschritt bei `prefers-color-scheme`. Das ist zwar kein WCAG-AA-Muss, war aber ein Befund der Grundlinie.

AUSSENAKTION-Vorschläge (NICHT ausgeführt, je einzeln):
1. `AUSSENAKTION: push repo=marcohost33-maker/golhex-3d branch=vero/studio-r19 erwarteter_remote_kopf=<keiner, git ls-remote leer> neuer_kopf=<git -C C:/Users/marco/dev/golhex-3d-r19 rev-parse vero/studio-r19> befehl="git -C C:/Users/marco/dev/golhex-3d-r19 push -u origin vero/studio-r19" gates=<LOKAL_GRUEN, CI-Kette lokal Block 3, DK siehe Block 1-3> owner_gate=nicht_betroffen`
2. `AUSSENAKTION: pr repo=marcohost33-maker/golhex-3d branch=vero/studio-r19 -> main`. Erst nach 1, als Draft, danach Equalita (equalita-produkte) und Codex-Runde. Merge erst hinter der letzten Prüfrunde. owner_gate: offen für E1 (Deploy).

### Block 5 Schlusslauf (23:10, Vordergrund, Skript `final_run.sh` im Scratchpad)
- Kopf 63fb1a0fbef11afba00b676f2b34dfde5e7075ec. Seit dem DK-Kopf 1d11f45 wurden nur CHANGELOG.md und diese Datei geändert (`git diff --stat`).
- `npm run build` 0. `node --test dist/tests/studio-static.test.js` ergibt 6/6, exit 0. `node tools/build-studio.mjs` 0 (0ce79e03…).
- `node tools/studio-check.mjs --gpu=hardware --port=5191` → exit 0, **15/15 PASS auf echter GPU**.
  Renderer: ANGLE Intel UHD D3D11, Chromium 159.0.8154.6.
- Weiter offen (E4, Owner): G01 file:// auf dem Zielgerät, G04 physische Geräte/iPhone. Ebenfalls offen: G03 Khronos-Validator, G06,
  Firefox (BLOCKED, siehe B2), Equalita, Cross-Family, echte CI.
