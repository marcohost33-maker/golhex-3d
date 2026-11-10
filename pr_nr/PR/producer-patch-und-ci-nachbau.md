# PR · producer-patch-und-ci-nachbau · 2026-11-10

**Lage:** Neue Golden Vectors muessen vom Produzenten (HexGol) kommen. In dieser Sitzung war kein
Schreibzugriff auf HexGol freigegeben.

**Vorgehen:** Den Produzenten-Generator so schreiben, wie er in HexGol liegen muss, und ihn **lokal im
unveraenderten HexGol-Checkout** am gepinnten Kopf und Engine-Blob ausfuehren. Danach Commit als
`git format-patch` exportieren (`git apply --check` auf dem Pin geprueft) und im Konsumenten vendoren:
Fixtures, Generator-Kopie, Patch. Ein CI-Job klont den Produzenten oeffentlich am SHA, wendet den Patch
an, verlangt Bytegleichheit Patch = Kopien und rechnet die Vektoren nach.

**Wirkung:** Kein fremdes Repo beschrieben, trotzdem stammt jede Zahl aus Produktionscode und wird bei
jedem CI-Lauf unabhaengig nachgerechnet. Der Produzenten-PR wird zum reinen Anwenden des Patches.

**Grenze:** Eine Herkunftsstufe unter "Produzenten-PR gemergt". Das muss im Vertrag stehen und darf
nicht als gleichwertig gelten. Den Pin auf den Merge-Commit ziehen, sobald der Patch gemergt ist.
