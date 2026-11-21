# NR · viewer-gpu-claim-ohne-readback · 2026-11-10

**Behauptung (PR #40, erste Fassung, und Sitzungsbericht):** "Die Instanzpuffer, die an WebGL gehen,
sind bitgleich zur Node-Evidenz."

**Was tatsaechlich geprueft wurde:** `mesh.instanceMatrix.array` und `instanceColor.array`, also die
**CPU-Kopie** in three. Ob three sie hochlaedt, wurde nicht geprueft. Der Mutant
"`instanceMatrix.needsUpdate` fehlt" laesst die CPU-Kopie korrekt und den GPU-Puffer veraltet. Das
alte G3 haette ihn nicht erkannt. Gefunden hat es die kritische Selbstpruefung am selben Tag.

**Root-Cause:** Die Behauptung wurde aus dem Datenfluss abgeleitet ("three laedt hoch, was im Array
steht"), statt den Endpunkt selbst zu messen. Dasselbe Muster wie im NR
`viewer-box-framing-leerraum`: gemessen wurde eine Ersatzgroesse.

**Fix:** G3 liest jetzt zusaetzlich die echten WebGL2-Puffer zurueck (`getBufferSubData` auf die
Puffer, die per `bufferData` die 2304 bzw. 432 Floats bekamen) und vergleicht beide Hashes mit der
Evidenz. Nach Context-Verlust und Wiederherstellung (G11) geschieht dasselbe noch einmal. Der Mutant
oben faellt jetzt an G3.

**Wiederverwendbar:** Eine Aussage nennt den Messpunkt, an dem sie gemessen wurde ("CPU-Array" oder
"GPU-Puffer-Readback"). Ein Endpunkt, der sich messen laesst, wird gemessen.
