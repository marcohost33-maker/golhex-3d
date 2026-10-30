# NR · stale-branch-file-checkout · 2026-10-30

**Fehler:** Um den `@types/node`-Bump aus Dependabot-PR #19 zu uebernehmen (dessen CI-Lauf nicht
mehr neu startbar war), wurde `git checkout <dependabot-branch> -- package.json package-lock.json`
ausgefuehrt. Der Branch stammte vom August und kannte die in #26 (Oktober) hinzugefuegten Skripte
`evidence:mesh` / `evidence:mesh:check` nicht. Sie verschwanden still. Die Tests waren gruen, weil
kein Test die Skripte aufruft.

**Gefunden:** unabhaengig durch Codex-Review (P2) und durch den eigenen Re-Read des Diffs gegen
`main` vor dem Merge (#29, Fix 52a80d7).

**Lehre:** Aus einem alten Branch nie ganze Dateien uebernehmen, sondern nur die gemeinte Aenderung.
Vor jedem Merge `git diff origin/main...HEAD -- package.json` lesen. Gruene Tests beweisen nicht,
dass dokumentierte Skripte noch existieren.
