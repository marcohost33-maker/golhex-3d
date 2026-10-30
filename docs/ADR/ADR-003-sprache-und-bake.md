# ADR-003 — Kern-Sprache (E2) und Bake-Verfahren (E3)

Status: **ANGENOMMEN (M0)** · Entscheide **E2 + E3** · 2026-07-10 · Quelle: cwzl-Analyse E2/E3, F2/F3/F5, V2
Kontext: zwei Grundentscheide fuer den Bau — welche Sprache traegt den deterministischen Kern,
und wie wird aus dem Feld eine wasserdichte Iso-Flaeche.

---

## E2 — Kern-Sprache: TS-only fuer L0-L1, WASM-Kern ab L2/HQST-3D

**Entscheid:** L0-L1 werden **TypeScript-only** gebaut. Der **Rust/WASM-Kern** kommt erst
ab L2/HQST-3D, wenn transzendente Funktionen im Zustands-Update stehen.

**Begruendung TS fuer L0-L1:**
- CA ist Integer-Logik -> ohnehin deterministisch.
- rval-Diffusion nutzt nur **IEEE-754-Basisoperationen (+, -, *, /, sqrt)** — diese sind auch in
  JavaScript **korrekt gerundet und deterministisch**, cross-browser bit-stabil. (Belegt: ECMA-262
  `sec-math.sqrt` definiert `Math.sqrt` exakt als 𝔽(√ℝ(n)); `Math.exp`, `Math.hypot`, `Math.sin` usw.
  sind dagegen "implementation-approximated" und gehoeren nicht in R3-Pfade. Canary:
  `tests/r3-arithmetic.test.ts`, Stand 2026-10-30.)
- Nur `Math.sin / cos / exp / pow` sind **implementationsabhaengig** (nicht spezifiziert korrekt
  gerundet). Solange die nicht im Zustands-Update stehen (L0-L1 tun das nicht), ist TS ausreichend.
- Fixed-Point (Q32.32 via BigInt) ist damit **unnoetig und zu langsam** — verworfen (F2).

**Begruendung WASM-Kern ab L2/HQST-3D:**
Sobald transzendente Funktionen im Zustands-Update stehen (HQST-3D, spaeter Kuramoto), ist
cross-browser-R3 nur ueber einen kontrollierten WASM-Kern erreichbar. Die WASM-Spezifikation
garantiert deterministische Float-Resultate (kein FMA-Fusing, keine Praezisions-Aenderung; V2).
Bedingungen fuer bitgleichen Cross-Browser-R3:
- **transzendente Funktionen ueber `libm`** (Rust, software-implementiert) statt Host-Math;
- **kein Relaxed-SIMD**, **keine Threads** im Kern;
- **NaN-Guard/Assert** — NaN nie in den Zustand gelangen lassen (einzige verbleibende
  Nichtdeterminismus-Quelle sind NaN-Bitmuster);
- **Cargo.lock-Pin** — Determinismus ueber das Lockfile, nicht ueber alte Versions-Pins
  (`nalgebra = "0.32"` etc. beim Bau aktuell aufloesen und lockfile-fixieren; F5).
- Kein SharedArrayBuffer/COOP-COEP noetig fuer die Offline-Viewer-App — Message-Passing/Copy
  reicht fuer <100k Zellen (F5).

---

## E3 — Bake: Surface Nets + Vertex-Clamping + nachgeschaltetes Manifold-Gate

**Entscheid:** L3-Iso-Flaeche via **Surface Nets** (1 Vertex je geschnittene Zelle) mit
**Vertex-Clamping**, gefolgt von einem **Manifold-Validierungs-Gate**. Kein Blind-Vertrauen in
"manifold by construction".

**Begruendung:**
- Dual-Vertex-Verfahren (Surface Nets, Dual Contouring) sind crack-free/watertight, aber
  **nicht garantiert 2-manifold** — ambige Zellkonfigurationen erzeugen Non-Manifold-Vertices/
  -Kanten (Nielson 2004; Loesung via Vertex-Splitting, Schaefer et al. 2007). Zusaetzlich kann der
  QEF-Optimalpunkt ausserhalb der Zelle landen -> **Clamping noetig** (F3).
- Daher: nach dem Netting **Non-Manifold-Edge-Check** (Wiederverwendung der Checks aus
  **Tool3D-Print v1.5.1** — kein Neubau), ambige Zellen via **Vertex-Splitting** reparieren.
  DoD: 0 offene Kanten, 0 Non-Manifold-Edges auf Testkoerpern (Kugel-/Zylinder-SDF).

**Aufgeschoben:** Feature-preserving Dual Contouring (DC/QEF, scharfe CAD-Kanten) erst **L3+**,
wenn scharfe Kanten wirklich gebraucht werden. Fuer L0-L1 braucht es **gar kein nalgebra/QEF** (F5).

## Nachtrag 2026-10-19 — Umsetzung E3 (ROADMAP-#11/#12)

- Vertex-Splitting ist **konstruktiv** umgesetzt (ein Vertex je Zusammenhangskomponente, ambige
  Flaechen per Asymptotic Decider, Bridge-Vertices fuer doppelt beruehrende Patches). Das Gate
  bleibt trotzdem nachgeschaltet und unabhaengig — "manifold by construction" wurde im eigenen
  Fuzz zweimal falsifiziert, bevor es hielt (Lineage in `docs/SURFACE_NETS.md` §3, `pr_nr/`).
- **Abweichung:** das Gate ist ein eigenstaendiger TS-Nachbau statt Wiederverwendung der
  Tool3D-Print-v1.5.1-Checks (deren Code ist hier nicht verfuegbar). Gegenpruefung gegen den
  Tool3D-Print-Validator bleibt offen (ROADMAP-#13). Bestaetigung der Abweichung = Marco/Equalita.
- Evidenz-Datensatz nach ADR-001: `evidence/mesh/surface-nets-v1.json` (Drift-Gate im Test).

## Konsequenzen

- L0-L1-Bau ohne Rust-Toolchain moeglich (schneller Start, Screenshot-Gate frueh).
- Der glTF/GLB-Export (ROADMAP #13) laeuft durch den Tool3D-Print-Validator — Score dokumentiert.
- Jeder Bake-Lauf traegt ein Manifold-Gate-Ergebnis in `evidence/` (Data-Handoff).
