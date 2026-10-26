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

### Changed

- **Verhaltensbruch:** `applyLaplacian()` und `fvmCoefficients()` werfen bei nicht darstellbaren
  Zwischenwerten (NaN/Infinity, Ueberlauf der Koeffizientensumme) einen Fehler, statt NaN/Infinity
  still zurueckzugeben. Aufrufer, die NaN-Ergebnisse selbst gefiltert haben, muessen den Fehler fangen.

### Fixed

- `src/core/fvm.ts` (Cross-Family ENG06 R28..R36, 007acc2): CFL-Pruefung ohne absolute
  Epsilon-Toleranz (bei `a=h=1e-9` wurde ~3333x die Schranke angenommen, Zentrum -3332);
  `maxStableTimeStep()` ueberlauf-/unterlauffest skaliert und an ein exaktes Praedikat der
  gespeicherten Gewichte gebunden (vorher in 187/401 Stichproben exakte Summe > 1);
  lokales diskretes Maximumprinzip je Schritt (Rundungs-Klemme nur ausserhalb der Huelle);
  kein stilles NaN/Infinity und kein Einfrieren bei `dt*D`-Unterlauf. Normale Eingaben
  bleiben byte-identisch. `applyLaplacian()` und `fvmCoefficients()` werfen jetzt bei nicht
  darstellbaren Zwischenwerten statt NaN/Infinity zu liefern.

<!-- Leere Sektionen weglassen. Verfuegbar: Added, Changed, Deprecated, Removed, Fixed, Security. -->
