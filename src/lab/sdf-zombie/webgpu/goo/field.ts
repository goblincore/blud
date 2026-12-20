// src/lab/sdf-zombie/webgpu/goo/field.ts
//
// Reconstruct smooth density, depth, gut fraction and silhouette coverage on the CPU for comparison with WGSL.

// -------------------------------------------------------------------------
// SMOOTH RECONSTRUCTION (blood-surface comparison task, 2026-09-13)
//
// The baseline surface pass floors the texture coordinate, reads ONE nearest
// texel and hard-discards below the threshold. That is exact and cheap, and
// it is also a block: the density target is half the SDF size (game
// densityScale 0.5), so one density texel is TWO output pixels and every
// silhouette lands on a 2-pixel staircase.
//
// The candidate reconstructs the field CONTINUOUSLY before it thresholds:
//
//   * BILINEAR FETCH at the continuous texel-centre coordinate, with the
//     density-weighted channels (g = density*viewDepth, b = gut-weighted
//     density) interpolated by the SAME weights. A linear combination of
//     density-weighted sums is itself a density-weighted mean, so g/r is a
//     coherent depth and b/r a coherent gut share. Nothing is mixed across
//     the empty background: density r rides in the denominator of every
//     ratio, so an empty neighbour contributes weight*r == 0 to it.
//   * SILHOUETTE COVERAGE from the FIELD GRADIENT. A bilinear fetch at +/-
//     one texel gives a smooth gradient, and the signed density distance
//     (dens - thresh) / |grad| is then measured IN TEXELS; a one-texel ramp
//     around the isocontour becomes the blend alpha. That is what removes
//     the staircase without growing the blobs or weakening the highlights.
//   * NORMALS from the interpolated field, with a density floor on the
//     neighbours (GOO_NEIGHBOR_MIN_FRACTION). The baseline's 1e-4 empty test
//     is meaningless once the field is interpolated: near a silhouette the
//     interpolated neighbour depth is a ratio of two small numbers. A
//     neighbour below a quarter of the threshold is rejected and the
//     min-difference fallback takes the other side, exactly as the baseline
//     does for a truly empty tap.
//
// Only the DEPTH composite changes shape: colour alpha = coverage, depth
// test ON, depthWrite OFF. A partially covered fringe must not stamp a depth
// that would then reject the opaque scene behind it, so the geometry write
// is disabled for the candidate; occluding walls and bodies are still
// respected by the hardware depth TEST against the scene buffer. The
// baseline depth material (alpha 1, depthWrite on) is untouched and stays the
// default. Combining this with the density-resolution perf seam is NOT
// supported: the candidate always composites at full output resolution (the
// low target's single alpha slot already carries depth in depth mode), and
// `densityDiagnostics.smoothForcesFullResComposite` reports that.
// -------------------------------------------------------------------------

/** Empty sentinel for the reconstructed field — the same 1e-4 the baseline
 *  uses for an unoccupied neighbour. */
export const GOO_FIELD_EMPTY_EPS = 1e-4;

/** A neighbour below this fraction of the threshold is rejected by the
 *  normal reconstruction (see the smooth-reconstruction note). */
export const GOO_NEIGHBOR_MIN_FRACTION = 0.25;

/**
 * DEPTH-DISCONTINUITY TOLERANCE (defect fix, 2026-09-13). The bilinear fetch
 * mixes four texels with the same weights for every channel, so `g/r` is a
 * density-weighted mean depth. That is correct inside ONE blood mass, but at
 * a silhouette between a near layer and a far layer it invents a phantom
 * depth half-way between them, and the phantom then bridges two separate
 * blood bodies into one sheet.
 *
 * A neighbourhood is therefore treated as two separate layers when the
 * occupied corner depths span more than this FRACTION of the nearest layer's
 * depth (with an absolute floor so millimetre-near layers do not trip it).
 * The blend still supplies density, but the depth and gut ratios fall back to
 * the densest occupied corner — no interpolated bridge.
 */
export const GOO_FIELD_DEPTH_REL = 0.25;
/** Absolute floor for the depth-spread tolerance, in view metres. */
export const GOO_FIELD_DEPTH_MIN = 0.02;

/** One reconstructed field sample: density plus the two ratios the surface
 *  pass consumes, or an empty sample where density is below the sentinel. */
export interface GooFieldSample {
  density: number;
  /** g / r, 0 when the sample is empty (the ratio is meaningless there). */
  viewDepth: number;
  /** b / r clamped to [0,1], 0 when the sample is empty. */
  gutFrac: number;
  occupied: boolean;
  /** True when the occupied corners spanned more than the depth tolerance
   *  and the ratios were taken from the densest corner instead of the blend.
   *  See GOO_FIELD_DEPTH_REL. */
  discontinuous: boolean;
}

/**
 * PURE mirror of the smooth pass's bilinear fetch. `field` is the density
 * target's CPU image — interleaved RGBA, .r density, .g density*viewDepth,
 * .b gut-weighted density — of size width*height*4 floats. `u`/`v` are the
 * flipped texture coordinates the WGSL uses.
 *
 * The ratios are computed AFTER interpolation, not before: averaging
 * per-texel depths and then dividing would weight an empty texel's
 * meaningless ratio by its interpolation weight. Because g and r are
 * interpolated with the same kernel, g/r is the density-weighted mean depth
 * by construction, and an empty neighbour's weight*r contribution to the
 * denominator is zero.
 */
export function sampleGooField(
  field: ArrayLike<number>, width: number, height: number, u: number, v: number,
): GooFieldSample {
  const empty: GooFieldSample = {
    density: 0, viewDepth: 0, gutFrac: 0, occupied: false, discontinuous: false,
  };
  if (width < 1 || height < 1 || field.length < width * height * 4) return empty;
  const cx = u * width - 0.5;
  const cy = v * height - 0.5;
  const bx = Math.floor(cx);
  const by = Math.floor(cy);
  const fx = cx - bx;
  const fy = cy - by;
  const x0 = Math.min(width - 1, Math.max(0, bx));
  const y0 = Math.min(height - 1, Math.max(0, by));
  const x1 = Math.min(width - 1, Math.max(0, bx + 1));
  const y1 = Math.min(height - 1, Math.max(0, by + 1));
  const at = (x: number, y: number, c: number): number => field[(y * width + x) * 4 + c] ?? 0;
  const w00 = (1 - fx) * (1 - fy);
  const w10 = fx * (1 - fy);
  const w01 = (1 - fx) * fy;
  const w11 = fx * fy;
  const r = at(x0, y0, 0) * w00 + at(x1, y0, 0) * w10 + at(x0, y1, 0) * w01 + at(x1, y1, 0) * w11;
  if (!(r > GOO_FIELD_EMPTY_EPS)) return empty;
  const g = at(x0, y0, 1) * w00 + at(x1, y0, 1) * w10 + at(x0, y1, 1) * w01 + at(x1, y1, 1) * w11;
  const b = at(x0, y0, 2) * w00 + at(x1, y0, 2) * w10 + at(x0, y1, 2) * w01 + at(x1, y1, 2) * w11;

  // Occupied-corner depth bounds and the densest corner. Only corners that
  // actually carry density AND carry interpolation weight can define a layer:
  // an empty corner's g/r is 0, and a zero-weight corner is not part of this
  // sample at all (otherwise an exact texel centre would look discontinuous
  // because of a neighbour it did not fetch).
  const cornerR = [at(x0, y0, 0), at(x1, y0, 0), at(x0, y1, 0), at(x1, y1, 0)];
  const cornerG = [at(x0, y0, 1), at(x1, y0, 1), at(x0, y1, 1), at(x1, y1, 1)];
  const cornerB = [at(x0, y0, 2), at(x1, y0, 2), at(x0, y1, 2), at(x1, y1, 2)];
  const cornerW = [w00, w10, w01, w11];
  let dLo = Infinity; let dHi = -Infinity;
  let domIdx = -1; let domR = -Infinity;
  for (let i = 0; i < 4; i++) {
    const ri = cornerR[i]!;
    if (!(ri > GOO_FIELD_EMPTY_EPS) || !(cornerW[i]! > 1e-6)) continue;
    const di = cornerG[i]! / ri;
    dLo = Math.min(dLo, di); dHi = Math.max(dHi, di);
    if (ri > domR) { domR = ri; domIdx = i; }
  }
  if (domIdx < 0) return empty;

  const tol = GOO_FIELD_DEPTH_REL * Math.max(dLo, GOO_FIELD_DEPTH_MIN);
  const discontinuous = (dHi - dLo) > tol;
  return {
    density: r,
    // The ratios are computed AFTER interpolation, not before: averaging
    // per-texel depths and then dividing would weight an empty texel's
    // meaningless ratio by its interpolation weight. When the corner depths
    // are incompatible the blend IS the phantom, so fall back to the densest
    // occupied corner instead.
    viewDepth: discontinuous
      ? cornerG[domIdx]! / Math.max(cornerR[domIdx]!, GOO_FIELD_EMPTY_EPS)
      : g / Math.max(r, GOO_FIELD_EMPTY_EPS),
    gutFrac: Math.min(1, Math.max(0,
      discontinuous
        ? cornerB[domIdx]! / Math.max(cornerR[domIdx]!, GOO_FIELD_EMPTY_EPS)
        : b / Math.max(r, GOO_FIELD_EMPTY_EPS),
    )),
    occupied: true,
    discontinuous,
  };
}

/**
 * PURE mirror of the candidate silhouette coverage. `gradMag` is the
 * per-texel density gradient magnitude (see `gooFieldGradient`); the signed
 * density distance is converted to density texels, then to OUTPUT pixels
 * using `texelsPerOutputPixel` (= density target size / output size), so the
 * feather is one output pixel wide whatever the density-resolution slider
 * does. A half-pixel offset centres the ramp on the isocontour. A flat field
 * (gradMag 0) is the degenerate case: either wholly inside or wholly outside,
 * never partially covered.
 *
 * `texelsPerOutputPixel` defaults to 1, which reproduces the pre-footprint
 * behaviour exactly (ramp over one density texel).
 */
export function silhouetteCoverage(
  density: number, threshold: number, gradMag: number, texelsPerOutputPixel = 1,
): number {
  if (!(gradMag > 1e-6)) return density >= threshold ? 1 : 0;
  const texels = (density - threshold) / gradMag;
  const px = texels / Math.max(texelsPerOutputPixel, 1e-6);
  return Math.min(1, Math.max(0, px + 0.5));
}

/** Mean density texels per output pixel. The density target and the output
 *  share an aspect in both pages, so one scalar is enough to convert the
 *  isocontour distance into output pixels. Falls back to 1 on a degenerate
 *  size. */
export function densityTexelsPerOutputPixel(
  densityW: number, densityH: number, outputW: number, outputH: number,
): number {
  if (!(outputW > 0) || !(outputH > 0) || !(densityW > 0) || !(densityH > 0)) return 1;
  return 0.5 * (densityW / outputW + densityH / outputH);
}

/** Density gradient magnitude at the continuous coordinate, in density units
 *  per texel (central difference over two texels). PURE mirror of the WGSL. */
export function gooFieldGradient(
  field: ArrayLike<number>, width: number, height: number, u: number, v: number,
): { dx: number; dy: number; mag: number } {
  const du = width > 0 ? 1 / width : 0;
  const dv = height > 0 ? 1 / height : 0;
  const l = sampleGooField(field, width, height, u - du, v).density;
  const r = sampleGooField(field, width, height, u + du, v).density;
  const d = sampleGooField(field, width, height, u, v - dv).density;
  const up = sampleGooField(field, width, height, u, v + dv).density;
  const dx = r - l;
  const dy = up - d;
  return { dx, dy, mag: 0.5 * Math.hypot(dx, dy) };
}

/** Whether an interpolated neighbour may contribute a reconstructed depth.
 *  PURE mirror of the `minR` guard in the smooth WGSL. */
export function neighborDensityUsable(density: number, threshold: number): boolean {
  return density >= Math.max(threshold * GOO_NEIGHBOR_MIN_FRACTION, GOO_FIELD_EMPTY_EPS);
}
