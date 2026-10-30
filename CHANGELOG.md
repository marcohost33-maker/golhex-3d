# Changelog

Alle nennenswerten Aenderungen an diesem Projekt werden hier dokumentiert.

Format nach [Keep a Changelog 1.1](https://keepachangelog.com/de/1.1.0/),
Versionierung nach [SemVer](https://semver.org/lang/de/).

## [Unreleased]

### Added

- FVM no-flux-Rand V&V (Issue #23): unabhaengiges numpy-Orakel `research/fvm_neumann_oracle.py`,
  Evidenz `evidence/fvm-neumann-v1.json`, Spektral-Hilfen `src/validation/fvm-spectral.ts`,
  CI-Gate `tests/fvm-neumann.test.ts`, Befund `docs/FVM_neumann_VV.md` (lateraler Rand O(h)).
- Revision b: Falsifikation der Dilatations-Erklaerung, Kreis-Maskenrand (Orakel), Beweis
  `rho(-L) <= 9 c_xy + 4 c_z`, Stale-Evidence-Hash, `--check`-Modus, CI-Job `oracle`
  (setup-python per SHA gepinnt, numpy per Hash), Dependabot `pip`.
- Scaffold aus `code-factory` Copier-Template (14-Element-Struktur).
- `src/mesh/surface-nets.ts`: Surface Nets auf dem Hexprismen-Dual (ROADMAP-#11) mit Vertex je
  Zusammenhangskomponente, Asymptotic Decider und Bridge-Vertices (ROADMAP-#12), `meshHash`.
- `src/mesh/manifold.ts`: unabhaengiges Mesh-Gate (Rand/Non-Manifold/Orientierung/Vertex-Link/Euler).
- `src/mesh/glb.ts`: glTF-2.0-GLB-Export (+Y-up, float32) (ROADMAP-#13).
- `src/mesh/evidence.ts` + `evidence/mesh/surface-nets-v1.json`: reproduzierbare Evidenz mit Drift-Gate.
- `diffusionStepPairedFluxWithDiagnostics()` (Cross-Family ENG06 R37): zaehlt Donor-Kappungen der
  Paired-Face-Referenz (`cappedFaces`, `largestRelativeCap`); `rejectDonorCaps` lehnt statt zu kappen.
  Die Kappung war der einzige stille nichtlineare Zweig (eigene Probe: 9/20'000 Faelle am CFL-Rand).
- `src/audit/` (ENG06 R38-R42): exakte Masse und zentrierte Energie gespeicherter binary64-Felder
  in Einheiten von 2^-1074, korrekt gerundeter Drift-Quotient mit explizitem Status
  (overflow/underflow/zero baseline), exaktes Toleranz-Gate, Langzeit-Trajektorien-Audit.
  Orakel: `evidence/fvm-exact/exact_oracle.py` (Python `Fraction`). Nur Test-/Evidenzpfad.

### Changed

- **Verhaltensbruch:** `applyLaplacian()` und `fvmCoefficients()` werfen bei nicht darstellbaren
  Zwischenwerten (NaN/Infinity, Ueberlauf der Koeffizientensumme) einen Fehler, statt NaN/Infinity
  still zurueckzugeben. Aufrufer, die NaN-Ergebnisse selbst gefiltert haben, muessen den Fehler fangen.

### Fixed

- `src/validation/fvm-spectral.ts`: Jacobi-Eigenwerte auf einer Zweierpotenz-skalierten Kopie;
  vorher unterliefen/ueberliefen die Quadrate der Nebendiagonale bei `|a| < ~1e-154` bzw.
  `> ~1e154` und die unrotierte Diagonale kam als Ergebnis zurueck (Normalbereich bit-identisch).
- `src/core/fvm.ts` (Cross-Family ENG06 R28..R36, 007acc2): CFL-Pruefung ohne absolute
  Epsilon-Toleranz (bei `a=h=1e-9` wurde ~3333x die Schranke angenommen, Zentrum -3332);
  `maxStableTimeStep()` ueberlauf-/unterlauffest skaliert und an ein exaktes Praedikat der
  gespeicherten Gewichte gebunden (vorher in 187/401 Stichproben exakte Summe > 1);
  lokales diskretes Maximumprinzip je Schritt (Rundungs-Klemme nur ausserhalb der Huelle);
  kein stilles NaN/Infinity und kein Einfrieren bei `dt*D`-Unterlauf. Normale Eingaben
  bleiben byte-identisch. `applyLaplacian()` und `fvmCoefficients()` werfen jetzt bei nicht
  darstellbaren Zwischenwerten statt NaN/Infinity zu liefern.

<!-- Leere Sektionen weglassen. Verfuegbar: Added, Changed, Deprecated, Removed, Fixed, Security. -->
