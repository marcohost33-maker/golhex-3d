# Druck-Score · Tool3D-Print-Validator auf den GLB-Exporten (ROADMAP-#13 DoD)

Status: **GEMESSEN (eigener Lauf 2026-11-10)** · Validator = echter Tool3D-Print-Code, gepinnt ·
keine Fertigungsfreigabe · Autor: Coworkerz

ROADMAP-#13 verlangte "Validator-Score dokumentiert". Bisher prueften nur der Khronos-Validator
(Format, im CI) und das eigene Manifold-Gate (`docs/SURFACE_NETS.md`), ein TS-Nachbau, weil der
Tool3D-Code nicht verfuegbar war. Jetzt laufen die **Original-Gates** von
`marcohost33-maker/tool3d-print`.

| Teil | Datei |
|---|---|
| Export der drei Pruef-GLBs (deterministisch) | `tools/export-print-glbs.mjs` |
| Score-Werkzeug | `research/tool3d_print_score.py` |
| Evidenz | `evidence/print/tool3d-print-score.json` |

## Methode

1. **Pin, fail-closed.** Tool3D muss genau Commit `1811a7b48ac5` sein, ohne lokale Aenderungen.
   Sonst bricht das Werkzeug mit Exit 2 ab (beides geprueft). Abhaengigkeiten sind Tool3Ds eigene
   hash-gepinnte `pylock.ci.toml` (trimesh 4.12.2, numpy 2.5.2, scipy 1.18.1, rtree 1.4.1).
2. **Rahmen und Massstab deklariert.** glTF ist +Y oben, Tool3D druckt entlang +Z, also wird
   `(x, y, z) -> (x, -z, y)` gedreht und das Teil aufs Bett gesetzt (min z = 0). Die nominelle
   glTF-Einheit ist der Meter; woertlich genommen waeren die Teile meterhoch. Der Druckmassstab ist
   deshalb ein **Owner-Parameter**: Vorgabe 5 mm je Modelleinheit (Hexkante 5 mm), festgehalten in
   der Evidenz und per `--mm-per-unit` aenderbar.
3. **Gates wie Tool3D sie zusammensetzt.**
   - `mesh_ok` = `mesh_check.evaluate_mesh`: wasserdicht, Kanten- und Vertex-Manifold,
     Windungssinn, Volumen, Selbstschnitt-Kern.
   - `printability_ok` = Wandstaerke, Ueberhang, Hohlraum, Spalt, Bett, Bruecke, zusammengesetzt
     genau wie in `validator/_release_export_core.py` (gepinnter Commit): `NOT_RUN` bei
     vorhandenem Netz zaehlt als FAIL, und ein nicht deklarierter Maschinen-Bauraum ist der
     einzige beratende Bett-Term. Die Rangordnung kommt aus Tool3Ds eigenem `_worst`.
   - Die Freigabe ergibt sich aus Tool3Ds `release_verdict.evaluate_release_gates` (strikt) ueber
     die volle Gate-Tabelle. Was hier nicht gemessen wird (Schema, CAD, 3MF, Manifest, Replay,
     Slicer, Mensch), bleibt `NOT_RUN`.
4. **Alle vier Profile** aus `profiles/threshold_profiles.json`: FDM-PLA 0.4 mm, SLA-Harz,
   SLS-Nylon, MJF-Nylon.

## Ergebnis (5 mm je Einheit)

| Teil | Groesse (mm) | `mesh_ok` | FDM | SLA | SLS | MJF |
|---|---|---|---|---|---|---|
| L1-Saeulenobjekt (Zahlenfeld 12x12) | 151.6 x 92.5 x 40.0 | PASS | PASS | PASS | PASS | PASS |
| Surface Nets, Kugel (golden quadric) | 33.2 x 33.1 x 32.9 | PASS | FAIL: Ueberhang, Punkt-Bettkontakt | FAIL: Ueberhang | PASS | PASS |
| Surface Nets, Torus (Geschlecht 1) | 81.0 x 81.2 x 20.8 | PASS | FAIL: Ueberhang (+ Kipp-Warnung) | FAIL: Ueberhang | PASS | PASS |

Spalten FDM bis MJF = `printability_ok` je Profil. Ueberall zusaetzlich `PRINT.BUILD_VOLUME.NOT_RUN`
(Profile ohne Maschinen-Bauraum; laut Tool3D beratend).

Lesart: Alle drei Netze sind fuer Tool3D **druckgerechte geschlossene Koerper**. Das
Saeulenobjekt ist ohne Stuetzen in allen vier Verfahren druckbar (senkrechte Waende, flache
Deckel, volle Grundflaeche). Kugel und Torus brauchen bei FDM und SLA Stuetzen; bei
Pulverbettverfahren (SLS/MJF) nicht. Das ist physikalisch erwartet, kein Netzfehler.
**Tool3Ds strikte Freigabe ist ueberall FAIL**, weil sieben Gates `NOT_RUN` sind. Das ist korrekt:
ein Score fuer die Durchsicht, keine Fertigungsfreigabe.

## Negativkontrollen (laufen bei jedem Aufruf, sonst Exit 1)

| Mutation | erwartet | gemessen |
|---|---|---|
| eine Dreiecksflaeche entfernt | `mesh_ok` FAIL | FAIL: `MESH.NOT_WATERTIGHT`, `MESH.OPEN_BOUNDARY_EDGE` |
| Windungssinn umgedreht | `mesh_ok` FAIL | FAIL: `MESH.EMPTY_OR_ZERO_VOLUME` |
| Massstab als Meter gelesen (0.001 mm/Einheit) | `bed_fit` FAIL | FAIL: `MESH.SCALE_IMPLAUSIBLE` |

Zusaetzlich geprueft: falscher Checkout (anderes Repo) -> Exit 2; veraenderter Arbeitsbaum -> Exit 2.

## Reproduzieren

```bash
npm run build && npm run export:print                       # build/print/*.glb
python3.12 -m venv .venv-t3d && .venv-t3d/bin/pip install --require-hashes --only-binary=:all: \
  -r <(aus ../tool3d-print/pylock.ci.toml erzeugte Anforderungen mit Hashes)
.venv-t3d/bin/python -I research/tool3d_print_score.py --tool3d ../tool3d-print          # --check
.venv-t3d/bin/python -I research/tool3d_print_score.py --tool3d ../tool3d-print --write  # neu schreiben
```

Nicht im CI: Tool3D ist ein privates Fremd-Repo. Die Evidenz wird lokal mit `--check` nachgerechnet,
wie die Browser-Gates.

## Claim-Grenzen

- Gemessen am GLB **wie exportiert**, im deklarierten Massstab und in der deklarierten Lage. Andere
  Massstaebe oder Orientierungen koennen andere Ueberhang- und Wandbefunde ergeben (Tool3D hat dafuer
  `orientation_optimize.py`, hier nicht angewandt).
- Allgemeine Tool3D-Profile ohne Maschinen-Bauraum, ohne Slicer-Replay, ohne Druckversuch.
- Keine Aussage ueber Masshaltigkeit nach dem Druck; das Netz ist eine Visualisierung des Feldes,
  kein CAD-Bauteil (`cad_ok` NOT_RUN).
- Die Release-Entscheidung bleibt Tool3D-Prozess plus Mensch (Owner).
