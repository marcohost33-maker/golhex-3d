export type SignedDistance = (x: number, y: number, z: number) => number;

export interface SurfaceDistance {
  readonly vertices: number;
  readonly max: number;
  readonly mean: number;
  readonly rms: number;
}

/**
 * One-sided, vertex-sampled distance from a mesh to an analytic surface given by
 * an exact signed distance function. This is a lower bound of the Hausdorff
 * distance (faces and the reverse direction are not sampled) and is reported as
 * such; it isolates the extractor's geometric error from the field's sampling.
 */
export function vertexSurfaceDistance(positions: Float64Array, sdf: SignedDistance): SurfaceDistance {
  if (positions.length % 3 !== 0) throw new RangeError('positions must be xyz triples');
  const vertices = positions.length / 3;
  if (vertices === 0) return Object.freeze({ vertices, max: 0, mean: 0, rms: 0 });
  let max = 0;
  let sum = 0;
  let sumSquares = 0;
  for (let vertex = 0; vertex < vertices; vertex += 1) {
    const distance = Math.abs(sdf(positions[vertex * 3] ?? 0, positions[vertex * 3 + 1] ?? 0, positions[vertex * 3 + 2] ?? 0));
    if (!Number.isFinite(distance)) throw new RangeError('sdf returned a non-finite value');
    max = Math.max(max, distance);
    sum += distance;
    sumSquares += distance * distance;
  }
  return Object.freeze({ vertices, max, mean: sum / vertices, rms: Math.sqrt(sumSquares / vertices) });
}

/** Observed order p = ln(e_coarse / e_fine) / ln(ratio) for a constant refinement ratio. */
export function observedOrder(coarse: number, fine: number, ratio: number): number {
  if (!(coarse > 0) || !(fine > 0) || !(ratio > 1)) throw new RangeError('errors must be > 0 and ratio > 1');
  return Math.log(coarse / fine) / Math.log(ratio);
}
