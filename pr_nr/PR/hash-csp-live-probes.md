# PR · hash-csp-live-probes · 2026-11-10

**Vorgehen:** Ein Offline-Einzeldatei-HTML bekommt eine CSP nur aus Hashes (`script-src` und
`style-src` je ein SHA-256 der exakten Inline-Bytes, `default-src 'none'`, `connect-src 'none'`,
`worker-src blob:`). Das Browser-Gate prueft danach, dass die Policy **wirkt**: Ein eingeschleustes
`<style>`, ein `<script>` und ein `fetch` muessen blockiert **und** als
`securitypolicyviolation` gemeldet werden. Im normalen Lauf muessen es 0 Verletzungen sein.

**Wirkung:** Der Mutant `style-src 'unsafe-inline'` (der Stand von R17, GHEX-17-01) faellt sofort
am Gate G10 auf. Die Datei allein zu lesen haette nur gezeigt, dass eine CSP vorhanden ist, nicht
dass sie greift.

**Hinweise:** Stile ueber CSSOM (`element.style.x = …`, wie bei three/OrbitControls) blockiert die
CSP nicht, `style=`-Attribute und `cssText` schon (MDN `style-src-attr`). Die Hashes muessen ueber die
exakten Bytes zwischen den Tags laufen, deshalb erzeugt der Build HTML und Hashes in einem Schritt.
Ein bytegleicher Nachbau im CI haelt beides zusammen.

**Uebertragbar:** Jedes Projekt-HTML unter `0 Htmls und develop links/` (Digi, Nigin, GolHex-Studio).
