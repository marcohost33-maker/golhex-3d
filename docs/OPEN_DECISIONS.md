# OPEN_DECISIONS — golhex-3d (`ENG-06`)

Status: 2026-07-10 · Quelle: cwzl-Analyse E1-E3 + offene Challenge (advisory, Claude Cross-Check)
Entscheide sind **Empfehlungen** (in ADRs festgeschrieben); die Bestaetigung/Promotion ist Marco-Entscheid.

## Entschiedene Empfehlungen (in ADRs festgehalten)

| ID | Frage | Empfehlung | ADR |
|---|---|---|---|
| **E1** | Gitter L2: Prismen-Saeulen (8 Nachbarn 6+2, FVM verifiziert) vs. echtes HCP (12 Nachbarn) | **Prismen-Saeulen** — einfaches Indexing `I(q,r,z)=z*W*H+r*W+q` + verifizierte FVM + Isotropie; HCP/FCC = spaeteres Forschungsticket (#16) | ADR-002 |
| **E2** | Kern-Sprache Phase 1: TS-only vs. Rust/WASM ab Tag 1 | **TS fuer L0-L1** (CA integer, rval nur +,-,*,/,sqrt = korrekt gerundet, deterministisch), **WASM-Kern ab L2/HQST-3D** (transzendente Funktionen; libm, kein Relaxed-SIMD, keine Threads, NaN-Guard, Cargo.lock-Pin) | ADR-003 |
| **E3** | Bake: Surface Nets + Repair-Gate vs. sofort FDC/QEF | **Surface Nets + Vertex-Clamping + Manifold-Gate** (Wiederverwendung Tool3D-Print v1.5.1); Feature-preserving DC/QEF erst L3+ | ADR-003 |

## Offene Challenge (Anti-Stillstand, 007) — Marco-Entscheid

**WASM-Kern (M4) vorziehen fuer Cross-Browser-R3-Public-Claim?**

Der staerkste oeffentliche Qualitaets-Claim des Projekts waere ein **bitgleicher Zustands-Hash
ueber Chrome/Firefox/Edge** (R3 cross-browser, ADR-001). Der ist an den WASM-Kern gebunden
(ADR-003 E2). Aktuelle Roadmap platziert den WASM-Kern in M4 (nach L3-Bake).

- **Argument fuer Vorziehen:** frueher, harter, extern pruefbarer Reproduzierbarkeits-Beweis;
  hebt das cross-browser-Gate von R2 (Toleranz) auf R3 (bitweise) bereits ab L2.
- **Argument fuer Beibehalten (M4):** L0-L1 sind TS-only sinnvoll (CA/rval schon deterministisch),
  frueher Screenshot-Gate + Paritaets-Test ohne Rust-Toolchain; WASM erst zwingend bei
  transzendenten Funktionen (HQST-3D). Vorziehen = Aufwand ohne unmittelbaren L0-L1-Nutzen.

Status: **OFFEN** — Empfehlung der Analyse tendiert zu Beibehalten (M4), aber explizit als
Challenge an Marco/Vero gestellt. Kein stiller Entscheid.

## Offene Frage aus Rand-V&V (Issue #23, 2026-10-07) — Marco-Entscheid

**Lateralen no-flux-Rand von O(h) auf O(h^2) heben?** Gemessen (`docs/FVM_neumann_VV.md`):
Bulk und z-Rand sind zweiter Ordnung, der laterale Zickzack-Hexrand nur **erster Ordnung**. Der
lokale Abschneidefehler am Rand ist O(1). Die Richardson-Extrapolation bestaetigt den richtigen Grenzwert.

- **Beibehalten:** Der Operator bleibt einfach, erhaltend, symmetrisch und stabil. Die
  Claim-Grenze "randdominierte Groessen = O(h)" ist dokumentiert. Das genuegt fuer L0-L2-Visualisierung.
- **Korrigieren:** Rand-Geometriekorrektur oder Spiegel-Ghost-Zellen. Das ist eine Operator-Aenderung
  mit eigenem ADR. Noetig erst, wenn quantitative Aussagen ueber endliche Koerper (Spektrum,
  Abklingzeiten, Randfluesse) Produktclaim werden.

Status: **OFFEN** — Empfehlung: beibehalten, bis ein Claim die Korrektur verlangt.

**Zeitschritt-Schranke schaerfen? (Revision 2026-10-07b)** Bewiesen ist, dass fuer jedes
no-flux-Teilgebiet `rho(-L) <= 9 c_xy + 4 c_z` gilt (`docs/FVM_neumann_VV.md`). Die scharfe
explizite Schranke `dt <= 2/(D(9 c_xy + 4 c_z))` erlaubt bei a = h = 1 einen um 11 % groesseren
Schritt als das heutige `maxStableTimeStep()` (0.333 statt 0.3).
- **Beibehalten (Empfehlung):** Die Reserve kostet wenig. Die Schranke `0.3` ist in Tests gepinnt.
  Bei `dt` genau an der scharfen Grenze klingt die K-Mode nicht ab (Verstaerkung -1), was fuer
  Visualisierung unschoen ist.
- **Schaerfen:** Das ist eine Solver-Verhaltensaenderung mit eigenem PR. Golden-Werte und das
  Assert muessten angepasst werden. **Und:** seit #27 ist `0.3` die exakte Positivitaets-Schranke
  (`6 w_xy + 2 w_z <= 1`); zwischen 0.3 und 0.333 wird das Zentrumsgewicht negativ, der Schritt
  verliert das diskrete Maximumprinzip. Schaerfen hiesse diese Garantie aufzugeben.

## Weitere offene Faden (aus cwzl S4, ehrlich)

- **Repo-Code-Gegenpruefung:** die cwzl-Analyse hatte keinen Repo-Zugriff (privat) — Aussagen zum
  Ist-Stand stuetzen sich auf den Session-Bericht. golhex v29.tsx selbst wurde dort nicht gelesen;
  die Paritaets-Golden-Vectors (ROADMAP-#5) machen die Engine-Annahmen unabhaengig belastbar.
- **Isotropie-Check (Stand 2026-09-18):** ausfuehrbares Production-Operator-Gate fuer den
  Interior-/Bulk-Stencil: 512 quasi-uniforme 3D-Richtungen, `kappa=0.1/0.2`,
  komplexe Cos/Sin-Antwort (gerader + ungerader Symbolanteil), zwei
  Prismen-Aspektverhaeltnisse und voller D6-Rotationstest eines generischen planaren
  Vektors. Offen im #8-DoD bleiben breite Dispersionskurven ueber groessere
  `kappa`-Bereiche. Die spektrale/Refinement-Analyse der Neumann-Raender (Issue #23) liegt
  vor (`docs/FVM_neumann_VV.md`: z-Rand O(h^2), lateraler Zickzack-Rand O(h)). Grundinvarianten
  des no-flux-Operators (Nullmodus, Massenerhaltung, Selbstadjungiertheit, negative
  Semidefinitheit) sind inzwischen executable Gates (die letzten beiden stichprobenartig an
  einem Vektorpaar);
  aus dem Bulk-Plane-Wave-Test wird weiterhin kein Rand-Isotropie-Claim abgeleitet.
