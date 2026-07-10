# ADR-001 — Reproduzierbarkeits-Stufen R1/R2/R3

Status: **ANGENOMMEN (M0)** · 2026-07-10 · Quelle: cwzl-Analyse V3 (GOH 3D 3), F6
Kontext: golhex-3d muss deterministisch und ueberpruefbar sein. "Gleicher Seed -> bitgleich"
ist ohne Plattform-/Stufen-Angabe eine ueberzogene Behauptung (F6). Diese ADR definiert, WAS
"reproduzierbar" auf welcher Stufe genau heisst und WANN welche Stufe Gate ist.

## Entscheid: dreistufige Reproduzierbarkeit

| Stufe | Bedeutung | Orakel |
|---|---|---|
| **R1 semantisch** | gleiche Klasse/Struktur des Ergebnisses (z.B. gleiche belegte Zellmenge, gleiche Topologie), Zahlen duerfen minimal driften | strukturelle Gleichheit / Labels |
| **R2 numerisch (Toleranz)** | Felder gleich bis auf definierte Toleranz `|a-b| < eps` | eps-Vergleich (z.B. Masse bis 1e-12) |
| **R3 bitweise** | identische Bits ueber alle Zellen; identischer Zustands-/Geometrie-Hash | SHA-Hash des Zustands, byte-genau |

## Provenienz-Speicherung (Pflicht bei jedem reproduzierbaren Lauf)

Jeder Lauf speichert einen Provenienz-Datensatz, damit ein Ergebnis nachvollziehbar erzeugbar ist:

- **Solver-Version** (Engine-Adapter-Version + golhex-v29-Referenz-Commit)
- **Seed** (des PRNG; kein `Math.random`)
- **Zeitschrittfolge** (dt-Sequenz bzw. Tick-Anzahl und -Groesse)
- **Backend** (TS / WASM; Browser + Version bei R3 cross-browser)
- **Praezision** (f64 Standard; explizit dokumentiert)
- **Hash** (des End- bzw. Checkpoint-Zustands, fuer R3)

Format: maschinenlesbar (JSON) in `evidence/`, verlinkt vom Lauf-Record (Data-Handoff).

## Gate-Stufung (wann welche Stufe Pflicht ist)

- **R3 innerhalb eines Backends ab L1 — Pflicht.** Gleicher Seed/Regel/Schrittzahl im selben
  Backend (z.B. Chrome-TS) muss byte-identischen Geometrie-Hash liefern. Grund: CA (Integer) und
  rval-Diffusion (nur +,-,*,/,sqrt) sind schon in TS bit-stabil (siehe ADR-003).
- **R3 cross-browser ab WASM-Kern.** Bitgleicher Zustands-Hash ueber Chrome/Firefox/Edge wird erst
  garantiert, sobald der WASM-Kern steht (libm, kein Relaxed-SIMD, keine Threads, NaN-Guard,
  Cargo.lock-Pin — ADR-003). Vorher ist cross-browser-R3 KEIN erreichbares Gate und darf nicht
  behauptet werden.
- **R2 als Uebergangs-Gate.** Zwischen L1 und dem WASM-Kern gilt fuer transzendente Anteile
  (Math.sin/cos/exp/pow) cross-browser nur R2 (Toleranz), nicht R3. R2 ist das ehrliche
  Zwischen-Gate, bis der WASM-Kern R3 cross-browser hebt.

## Konsequenzen

- Jeder Determinismus-Claim nennt die Stufe UND das Backend/den Geltungsbereich
  (z.B. "R3 im Backend Chrome-TS", nicht nackt "reproduzierbar").
- CONCEPT §7 ("bitgleiches Objekt") wird in v0.2 entsprechend praezisiert (F6).
- Der oeffentliche Cross-Browser-R3-Claim ist an den WASM-Kern gebunden (siehe OPEN_DECISIONS,
  offene Challenge: WASM-Kern vorziehen?).
