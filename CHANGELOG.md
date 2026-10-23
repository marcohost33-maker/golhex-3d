# Changelog

Alle nennenswerten Aenderungen an diesem Projekt werden hier dokumentiert.

Format nach [Keep a Changelog 1.1](https://keepachangelog.com/de/1.1.0/),
Versionierung nach [SemVer](https://semver.org/lang/de/).

## [Unreleased]

### Added

- Scaffold aus `code-factory` Copier-Template (14-Element-Struktur).
- `src/mesh/surface-nets.ts`: Surface Nets auf dem Hexprismen-Dual (ROADMAP-#11) mit Vertex je
  Zusammenhangskomponente, Asymptotic Decider und Bridge-Vertices (ROADMAP-#12), `meshHash`.
- `src/mesh/manifold.ts`: unabhaengiges Mesh-Gate (Rand/Non-Manifold/Orientierung/Vertex-Link/Euler).
- `src/mesh/glb.ts`: glTF-2.0-GLB-Export (+Y-up, float32) (ROADMAP-#13).
- `src/mesh/evidence.ts` + `evidence/mesh/surface-nets-v1.json`: reproduzierbare Evidenz mit Drift-Gate.

<!-- Leere Sektionen weglassen. Verfuegbar: Added, Changed, Deprecated, Removed, Fixed, Security. -->
