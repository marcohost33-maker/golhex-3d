# 00_landkarte — golhex-3d (`ENG-06`)

- **Code:** ENG-06
- **Domain:** hex
- **Zweck:** GolHex 3D: Objekte auf/aus dem Hexfeld im 3D-Raum berechnen (reduziert L0 -> komplex L6) mit WIEDERVERWENDUNG der golhex-Engines (CA/rval/HQST aus golhex v29 / HexGol); Renderer strikt getrennt vom deterministischen Zustands-Kern.
- **Stand:** M1 in Arbeit (deterministischer 3D-Hex-Kern + Golden-Hash-Tests + CI auf `main`; `step()` = Placeholder bis Paritaets-Gate ROADMAP-#5).
- **Matrix:** Eintrag `ENG-06` in `MATRIX_REPOS.md` (Vero-SoT)
- **Verwandt:** HexGol (2D-Engine), golhex v29 (Engine-Source), nigin-engine (Solver/Proof), Tool3D-Print (Manifold-Validierung); siehe Matrix-Spalte `verwandt`.

## Pointer (docs/)
- Charter: `docs/CHARTER.md` · Non-Goals: `docs/non-goals.md`
- ADRs: `docs/ADR/ADR-001..003` (Reproduzierbarkeit / Prismen-Säulen / Sprache+Bake)
- Physik: `docs/FVM_operator.md` (verifizierter 3D-FVM-Laplace)
- Plan: `docs/ROADMAP.md` (M0-M4) · Entscheide: `docs/OPEN_DECISIONS.md`

## Betriebs-Fragen (je Prozess-Ordner zu beantworten)
Wie arbeitet man damit · wie effizient/robust/präzise/kostengünstig · wie verbessern ·
wie Ziele erreichen · wie auditieren · wie messen · was ist beste Qualität · wie lernen ·
was braucht es (Konzepte/Methoden/Ressourcen/Techniken/Wissen/Instrumente).
