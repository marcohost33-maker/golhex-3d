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

### Fixed

- Falsch zugeordnete Quelle (arXiv:2404.04157, hyperbolisch) aus `docs/FVM_neumann_VV.md` entfernt.
- Scaffold aus `code-factory` Copier-Template (14-Element-Struktur).

<!-- Leere Sektionen weglassen. Verfuegbar: Added, Changed, Deprecated, Removed, Fixed, Security. -->
