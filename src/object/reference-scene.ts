// The reference L1 scene (ROADMAP-#6): the odd number field v2(3n+1) on a 12x12
// layer as initial column heights, ticked by the verified FVM diffusion. Shared
// by the Node evidence (instance-evidence.ts) and the browser viewer, so both
// start from the same bytes. Browser-safe: no node:* imports, no DOM.
import { numberFieldValuations, ODD_NUMBER_FIELD } from '../fields/number-field.js';
import type { TickInit } from '../worker/tick-engine.js';

export function referenceTickInit(): TickInit {
  const shape = { width: 12, height: 12, depth: 1 } as const;
  return {
    width: shape.width,
    height: shape.height,
    edgeLength: 1,
    layerHeight: 1,
    diffusivity: 1,
    dt: 0.25, // dyadic, below the exact CFL/maximum-principle bound 0.3 (a = h = 1)
    heights: Float64Array.from(numberFieldValuations(shape, ODD_NUMBER_FIELD)),
    colorDomain: { min: 0, max: 8 },
  };
}
