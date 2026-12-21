// src/lab/sdf-zombie/body-field/limits.ts
//
// Set primitive and cluster ceilings and choose the texture stride for flesh and bone rows.

/**
 * Primitive ceilings. THE canonical declaration.
 *
 * MAX_PRIMS (256) is the most flesh + bone prims one body may carry. It is NOT
 * a texture width any more (2026-09-24): each body's data texture is
 * `primStride(total)` texels wide — BASE_PRIM_STRIDE (128) for every body at
 * or under 128, then 192 or 256 — so the ceiling costs nothing for a body
 * that does not use it.
 *
 * Why per-body and not one global width: the WGSL reads the texture by
 * (column, row) and every fold breaks on the LIVE count, so the GPU never
 * sees the width. What does scale with it is CPU-side and per texture: the
 * crowd atlas (MAX_CROWD_INSTANCES = 64 bands per character type, ~3.25 MiB
 * GPU + the same again as its CPU mirror at 128 wide), its per-frame prefix
 * upload (~52 KiB per drawn body at 128), and every flying gib chunk, which
 * re-uploads its whole texture each frame it moves. A global 256 doubled all
 * of that for a cast that averages well under 128. A crowd type is sized from
 * the first body attached to it; a 256-wide type costs ~6.5 MiB + mirror.
 *
 * The real per-body wall for dense characters is usually MAX_CLUSTER_PRIMS
 * (64 per limb cluster — hair and a face both land in `head`), not this.
 *
 * History: 48 -> 128 (2026-08-20), -> 256 with per-body width (2026-09-24).
 * The WebGL GLSL twin (`march.glsl.ts`, unsupported: Blud is WebGPU-only)
 * still bakes MAX_PRIMS into three uniform arrays; it is not a constraint.
 */
export const MAX_PRIMS = 256;
/** Data-texture width for any body with at most this many flesh + bone prims
 *  — the whole shipped cast, and the width every texture had before per-body
 *  widths. Gib chunks and the FPV hands always use it. */
export const BASE_PRIM_STRIDE = 128;
/** Width granularity above BASE_PRIM_STRIDE: 129..192 -> 192, 193..256 -> 256. */
export const PRIM_STRIDE_STEP = 64;

/** Data-texture width (texels) for a body carrying `total` flesh + bone prims.
 *  Never below BASE_PRIM_STRIDE (the cluster-bounds rows use columns up to
 *  2 * MAX_CLUSTERS + BONE_SEG_MAX, and the wound rows MAX_WOUNDS), never
 *  above MAX_PRIMS (validateBody rejects such a body; clamping keeps a
 *  corrupt count from allocating an unbounded texture). */
export function primStride(total: number): number {
  if (total <= BASE_PRIM_STRIDE) return BASE_PRIM_STRIDE;
  return Math.min(MAX_PRIMS, Math.ceil(total / PRIM_STRIDE_STEP) * PRIM_STRIDE_STEP);
}

/** primStride for a built body: flesh prims + bone prims, the same total
 *  validateBody bounds (bone rows ride the same texture past the flesh). */
export function bodyPrimStride(body: { prims: readonly unknown[]; bonePrims?: readonly unknown[] }): number {
  return primStride(body.prims.length + (body.bonePrims?.length ?? 0));
}
export const MAX_CLUSTERS = 6;

/**
 * Bone-SEGMENT sphere ceiling (bone-segment spheres, 2026-09-07): one bound
 * sphere per rigid segment — the skull unit, one axial BoneFrame per
 * spine/pelvis segment, one limb bone per bind-point pair, one for the
 * organs — written into the free columns 13..44 (2*MAX_CLUSTERS+1 ..) of
 * ROW_CLUSTER_BOUNDS / ROW_CLUSTER_RANGE, with the mode header at column 12
 * (2*MAX_CLUSTERS). Segments beyond the cap overflow to the tail, which the
 * shader folds unconditionally. See pack.ts PackedBody.boneSegmentBounds.
 */
export const BONE_SEG_MAX = 32;

/**
 * Per-cluster primitive ceiling — the REAL shader bound, and the one that used
 * to go unchecked.
 *
 * `march.wgsl.ts` folds a cluster with a fixed `for (var i = 0; i < 64)` that
 * breaks out on the cluster's live count. So a cluster carrying more than 64
 * primitives does not error: the shader silently stops folding at 64 and the
 * surface quietly loses geometry. Nothing validated this before — MAX_PRIMS
 * bounded the TOTAL, never a single cluster, and at 48 total the case was
 * unreachable. Raising MAX_PRIMS to 128 made it reachable, so it is checked.
 *
 * Keep this equal to the literal in march.wgsl.ts's cluster loops; the WGSL is
 * a template string, so `validate.test.ts` asserts the literal is present
 * rather than trusting them to stay in step.
 */
export const MAX_CLUSTER_PRIMS = 64;
