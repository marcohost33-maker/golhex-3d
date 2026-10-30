# PR · probe-merge-before-merge · 2026-10-30

**Vorgehen:** Vor jedem Merge den PR lokal auf den **aktuellen** `main` mergen und die volle Suite
laufen lassen, auch wenn GitHub-CI am PR-Kopf gruen ist. Der Lauf am Kopf testet den alten Basisstand.

**Wirkung:** `agent/rule-validation-hardening` (#30) war allein gruen. Auf `main` nach #21 schlug
`tests/docs-references.test.ts` fehl: die Positivkontrolle suchte `Paritaets-Test` irgendwo in
ROADMAP.md, und #21 hatte den DoD von Ticket #5 umformuliert. Ein direkter Merge haette `main` rot
gemacht. Der Branch wurde ueber #29 gelandet, die Kontrolle auf das Ticket #5 eingegrenzt.

**Wiederverwendbar:** Bei mehreren offenen PRs in Merge-Reihenfolge probe-mergen. Branch-Protection
mit "require up to date" erzwingt dasselbe serverseitig.
