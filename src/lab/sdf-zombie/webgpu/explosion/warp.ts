// src/lab/sdf-zombie/webgpu/explosion/warp.ts
//
// Bound the curl warp relative to the noise scale to avoid visible creases.

/**
 * THE WARP'S GRADIENT CAP (explosion-curl cross fix, 2026-09-18; re-measured
 * and tightened the same day after the residue survived the first value).
 *
 * A curl domain warp compresses the noise lookup as its spatial gradient rises
 * toward the lookup's own: the noise coordinate travels `~3.4` across one
 * billboard, while the warp travels about `curlStrength × fieldSlope /
 * curlScale` per world metre. Where the two gradients oppose, the lookup
 * locally compresses (a caustic ridge); the first pass called the extreme case
 * a "fold" and measured its threshold at a warp amplitude of 0.4 at
 * curlScale 2.2 (ratio ≈ 0.18). That measurement was taken by eye on one
 * strength/scale pair and was too generous: with the gate in
 * `scripts/explosion-seam-check.mjs`, the straight-line residue is still
 * FLAGGED at that ratio and only clears lower.
 *
 * MEASURED with the gate (difference of per-row/column edge sums, one fire
 * billboard and the full scenes): the crossed/clean boundary sits at a
 * `strength / curlScale` ratio of about 0.09–0.10, and a single billboard needs
 * the tighter ≈ 0.06 (curlScale 12 is clean for the full ground/clip frames,
 * 18 for the isolated quad). `CURL_WARP_SAFE_RATIO = 0.06` is that measured
 * single-quad bound: at `curlScale >= 1.1 / 0.06 ≈ 18.3` the shipped
 * `curlStrength = 1.1` is applied in full, and below it a tighter swirl gets a
 * proportionally smaller amplitude instead of compressing.
 *
 * The applied amplitude is CAPPED at `CURL_WARP_SAFE_RATIO × curlScale`, so the
 * whole tuning range is compression-free rather than only the shipped values.
 *
 * The TSL side mirrors this expression in {@link explosionLookColor}; keep the
 * two in step.
 */
export const CURL_WARP_SAFE_RATIO = 0.06;

export function curlWarpGain(curlStrength: number, curlScale: number): number {
  if (!(curlStrength > 0) || !(curlScale > 0)) return 0;
  const cap = CURL_WARP_SAFE_RATIO * curlScale;
  return curlStrength < cap ? curlStrength : cap;
}
