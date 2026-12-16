# HANDOFF R19 — GolHex 3D Studio-Linie (Zweig vero/studio-r19)

Stand: 2026-12-16. Basis: origin/main 8cce57d8e987f63389b0a49b23e41ace3eb55e29. Keine Aussenaktion (kein Push/PR/Deploy).

## B1 Intake (abgeschlossen)
Quelle: `G:\Meine Ablage\007acc2\` (00_EINGANG Handoffs, 05_REVIEW_BUNDLE ZIPs, 06_WISSEN Register) und
`G:\Meine Ablage\0 Htmls und develop links\` (HTML). Alles nur gelesen, Kopien im Scratchpad gehasht (sha256sum, eigener Lauf).

| Stand | HTML SHA-256 (Handoff = Ist) | Bundle-ZIP SHA-256 (Ist) | internes Manifest |
|---|---|---|---|
| R17 (Basis) | 60df3c1e…b28307 = | (in R18-Bundle) | – |
| R18 | 229669b5…6d6120 = | 7ee630af…2ae5 = Handoff | KEIN Manifest (bekannt) |
| R18.1 | 1f9a95dc…092274 = | 18587ceb…eb3c = Handoff | 11/11 |
| R18.2 | 761fc599…61cf0 = | 868809bb…661c = Handoff | 12/12 |
| R18.3 | 6a135054…f8b8 = | fe4d916b…224 = Handoff | 16/16 |
| R18.4 | c7decb53…2539 = | f54b0760…358 = Handoff | 22/22 |
| R18.5 | eed5fc3d…465f = | a588f1fc…6997a (kein Soll im Handoff) | 33/33 |
| R18.5.1 | 55a743c3…e7a = | 1b9ecba5…26a15d (kein Soll) | 39/39 |
| R18.6 | 8a723180…bc20 = | ec380365…205f (kein Soll) | 47/47 |
| R18.7 | 80748f9d…2766 = | 059389a1…c26a (kein Soll) | 48/48 |
| R18.7.1 | 8aebf914…774b = | 65b749a8…4ffa (kein Soll) | 58/58 |
| R18.8 | b0873a76…c0ab = | 8ce26aae…2d38 (kein Soll) | 58/58 |
| R19-RC1 | afd6ca0c…10a7 = | Review 05a4024a…f93f51, OfflineApp cef3016e…cd93 (kein Soll) | manifest_rc1 95/95 |

- R18-Evidence.json 2dc2e4ec… = Handoff. 06_WISSEN R19-RC1 (6 TSV + REVIEW_R19.md) byte-identisch zu den Bundle-Kopien.
- HTML in OfflineApp-ZIP, ReviewBundle und HTML-Ordner: alle drei afd6ca0c… (identisch).
- **„R18.9“ für GolHex: NICHT gefunden** (00/01/02/05/06 + HTML-Ordner). Der einzige Treffer für R18_9 ist NIGIN VegetationLab
  (2026-12-04), ein anderes Projekt. R19-RC1 ist der direkte Nachfolger von R18.8.
- Integrität ≠ Herkunftsnachweis: Die Bundle-ZIPs ab R18.5 haben keinen Soll-Hash in einem unabhängigen Kanal.

### Offene Gates (ROADMAP.tsv R19-RC1)
P0: G01 file:// BLOCKED · G02 echte WebGL2-Pipeline BLOCKED · G03 Khronos-Validator BLOCKED · G04 Geräteabnahme OPEN.
P1: G05 UTF-8/Mehrfachfehler · G06 CA-Einzelparität gegen gepinnten Checkout · G07 Rand-V&V FVM · G08 Replay-Migration · G09 WCAG/Datenschutz · G10 weitere Profile.
P2: G11 Surface nets/Print · G12 WASM/Forschung · G13 Transfer.

## B2 lokale Verifikation (laufend)
- Node-Suite + oracle.py am Original (Kommando `tools/run_node_suite.sh`, Scratchpad): 9/9 rc=0. Strict 511+22=533, Hash 144,
  CA 32 Profile/2496 Zustände/13 neg., SHA 96 Sequenzen, Wasser 26 Checkpoints/1080/1080/10 neg., FVM 137 Fälle/15 neg.,
  Geometrie 2400 Strahlen (597/1803, maxErr 1.22e-15), Reaudit-Geometrie, Oracle 137/37740.
