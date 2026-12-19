// src/lab/sdf-zombie/webgpu/zombie-gpu/depth-sources.ts
//
// Build the sampling nodes and bindings for cone, shell, occlusion and depth-prepass textures.

import { wgslFn, uniform } from 'three/tsl';
import { QUAD_TILE_EMPTY_WGSL } from '../march.wgsl';
import * as THREE from 'three/webgpu';

/**
 * Reads the coarse pass's start distance for this pixel.
 *
 * Deliberately a NEAREST fetch of the tile the pixel falls in: interpolating
 * two tiles would produce a distance neither of them proved safe, which is how
 * a ray ends up starting past geometry and the body develops holes.
 */
const CONE_FETCH_WGSL = /* wgsl */ `fn coneFetch(
  coneTex: texture_2d<f32>,
  screenUV: vec2<f32>,
  enabled: f32
) -> f32 {
  if (enabled < 0.5) { return 0.0; }
  let dims = vec2<f32>(textureDimensions(coneTex, 0));
  let c = clamp(vec2<i32>(floor(screenUV * dims)), vec2<i32>(0, 0), vec2<i32>(dims) - vec2<i32>(1, 1));
  return textureLoad(coneTex, c, 0).x;
}`;
/** Shared with the merged path, which needs the identical NEAREST tile fetch. */
export const coneFetchNode = wgslFn(CONE_FETCH_WGSL);
export const coneFetch = coneFetchNode;

/**
 * Reads the occluder pre-pass's distance for this pixel.
 *
 * ZERO IS THE "NOTHING HERE" SENTINEL, and it has to be: the target is cleared
 * to zero, and clamping a ray's tMax to zero would erase the whole layer. A
 * real occluder distance of exactly zero would mean the camera is exactly on
 * the hull surface, which the near plane already excludes.
 */
const OCC_FETCH_WGSL = /* wgsl */ `fn occFetch(
  occTex: texture_2d<f32>,
  screenUV: vec2<f32>,
  enabled: f32
) -> f32 {
  if (enabled < 0.5) { return 1e9; }
  let dims = vec2<f32>(textureDimensions(occTex, 0));
  let hi = vec2<i32>(dims) - vec2<i32>(1, 1);
  let c = clamp(vec2<i32>(floor(screenUV * dims)), vec2<i32>(0, 0), hi);
  // ERODED: the max over this texel and its four DIAGONAL neighbours, and no
  // bound at all if any of them is empty. The march pixel is upscaled (and in
  // field mode woven) onto a footprint about one texel wide, while the kit
  // cloth rasterises at full resolution; a ray clamped because its CENTRE is
  // under cloth would otherwise leave a fringe of background where the
  // footprint pokes out past a cloth edge over flesh (a waistband, a hem). The
  // diagonals bound the footprint's square, so a straight edge crossing it
  // always uncovers one of them. max() of distances is conservative (a later
  // tMax only marches further).
  var v = textureLoad(occTex, c, 0).x;
  let a = textureLoad(occTex, clamp(c + vec2<i32>(-1, -1), vec2<i32>(0, 0), hi), 0).x;
  let b = textureLoad(occTex, clamp(c + vec2<i32>(1, -1), vec2<i32>(0, 0), hi), 0).x;
  let d = textureLoad(occTex, clamp(c + vec2<i32>(-1, 1), vec2<i32>(0, 0), hi), 0).x;
  let e = textureLoad(occTex, clamp(c + vec2<i32>(1, 1), vec2<i32>(0, 0), hi), 0).x;
  if (min(min(v, a), min(b, min(d, e))) <= 0.0) { return 1e9; }
  v = max(max(v, a), max(b, max(d, e)));
  return v;
}`;
export const occFetchNode = wgslFn(OCC_FETCH_WGSL);

/**
 * Reads one of the outer hull's distance targets (shell-hull-outer.ts).
 *
 * ZERO MEANS ABSENT, same contract as the occluder and for the same reason —
 * the targets clear to zero. But unlike the occluder the caller must choose
 * what "the shell is switched off" means per target, because entry and exit
 * want OPPOSITE identities: a disabled entry must read 0 (start at the camera,
 * change nothing) while a disabled exit must read 1e9 (bound nothing). Passing
 * that in as `disabledValue` keeps both in one helper and makes the asymmetry
 * explicit at the two call sites instead of hiding it in a branch.
 */
const SHELL_FETCH_WGSL = /* wgsl */ `fn shellFetch(
  shellTex: texture_2d<f32>,
  screenUV: vec2<f32>,
  enabled: f32,
  disabledValue: f32
) -> f32 {
  if (enabled < 0.5) { return disabledValue; }
  let dims = vec2<f32>(textureDimensions(shellTex, 0));
  let c = clamp(vec2<i32>(floor(screenUV * dims)), vec2<i32>(0, 0), vec2<i32>(dims) - vec2<i32>(1, 1));
  return textureLoad(shellTex, c, 0).x;
}`;
export const shellFetchNode = wgslFn(SHELL_FETCH_WGSL);

/**
 * Reads the accumulated frame state (sdf-layer's `prev` target) for the
 * front-to-back per-body passes (perf round 2 task 5).
 *
 * Returns the RAY DISTANCE to the nearest hit already recorded at this pixel,
 * or 1e9 when nothing is recorded (alpha >= 1.0 is the composite's "nothing
 * here" sentinel; the target clears to it) or when the gate is off — both
 * identities, so a march built without a prev source is bit-identical.
 *
 * Alpha holds WebGPU clip depth in [0,1] from three's perspective projection,
 * depth = far*(z-near)/((far-near)*z), so z = near*far / (far - depth*(far-near));
 * the ray distance is z over the cosine between the ray and the camera forward
 * axis (t is euclidean; z is the forward-axis distance, z = t*cos).
 */
const PREV_FETCH_WGSL = /* wgsl */ `fn prevFetch(prevTex: texture_2d<f32>, screenUV: vec2<f32>, enabled: f32, near: f32, far: f32, cosRay: f32) -> f32 {
  if (enabled < 0.5) { return 1e9; }
  let dims = vec2<f32>(textureDimensions(prevTex, 0));
  let c = clamp(vec2<i32>(floor(screenUV * dims)), vec2<i32>(0, 0), vec2<i32>(dims) - vec2<i32>(1, 1));
  let depth = textureLoad(prevTex, c, 0).a;
  if (depth >= 1.0) { return 1e9; }
  let z = near * far / max(far - depth * (far - near), 1e-6);
  return z / max(cosRay, 1e-4);
}`;
export const prevFetchNode = wgslFn(PREV_FETCH_WGSL);

/**
 * QUAD empty-tile gate (crowd firefight task 2). `createMarchMaterial` wraps
 * the quad crowd material's march in a TSL Fn whose first statement calls
 * this and discards on a true result, so an empty-tile fragment never
 * evaluates the occ/shell/prev/temporal/depth-pre fetches, the record load or
 * the march. Only the quad crowd material uses it (see the `rays.rayDir`
 * guard); per-body and box materials are byte-identical.
 */
export const quadTileEmptyNode = wgslFn(QUAD_TILE_EMPTY_WGSL);

/** Last FRESH frame's final layer (RGBA, NDC depth in .a, >= 1 = nothing)
 *  plus the inverse view-projection that made it — the temporal
 *  reprojection start's source (plan 2026-09-10). Bound unconditionally;
 *  `cfg.x` gates the fetch, 0 is the bit-identical march. */
export interface LastFrameSource {
  texture: THREE.Texture;
  uniforms: { invVp: ReturnType<typeof uniform>; cfg: ReturnType<typeof uniform> };
}

/** The accumulated-depth gate's input, as the march material needs it. Same
 *  shape as OccluderSource: the texture binds unconditionally, the uniform
 *  gates the fetch. */
export interface PrevSource {
  texture: THREE.Texture;
  uniforms: { enabled: ReturnType<typeof uniform> };
}

/** The outer hull's entry/exit pre-pass output, as the march material needs
 *  it. Same shape as OccluderSource; a distinct type so the two hulls cannot
 *  be passed to each other's parameter by accident — they are opposites. */
export interface ShellSource {
  entry: THREE.Texture;
  exit: THREE.Texture;
  uniforms: { enabled: ReturnType<typeof uniform> };
}

/** The occluder pre-pass's output, as the march material needs it. */
export interface OccluderSource {
  texture: THREE.Texture;
  uniforms: { enabled: ReturnType<typeof uniform> };
}

/**
 * The cone pre-pass's output, as the march material needs it.
 *
 * Built by a factory so the node types stay exact — `wgslFn` takes Nodes, and
 * a hand-written `{ value: number }` does not satisfy it. Same reason
 * MarchUniforms is derived rather than declared.
 */
export function createConeUniforms() {
  return {
    /** Whether the FULL march starts from the pre-pass at all. */
    enabled: uniform(0),
    /** Footprint radius per unit distance for the level being rendered. */
    k: uniform(0.02),
    /** Whether the cone pass itself chains from the coarser level's result. */
    chain: uniform(0),
  };
}
export type ConeUniforms = ReturnType<typeof createConeUniforms>;

export interface ConeSource {
  /** Finest level, read by the full-resolution march. */
  texture: THREE.Texture;
  /**
   * Coarsest level, read by the cone pass itself when chaining.
   *
   * Fixed rather than swapped per pass: pass A simply runs with `chain` at 0
   * and ignores it, so no texture binding has to change between the two.
   */
  coarseTexture: THREE.Texture;
  uniforms: ConeUniforms;
}

/**
 * The quarter-res depth pre-pass's uniforms (close-up task 3). Same shape as
 * the cone's — the texture binds unconditionally, the uniforms gate and size.
 * enabled 0 is the full identity — the pass does not run and the march's
 * fetch hands back 0, which folds away inside the ray start's max().
 */
export function createDepthPreUniforms() {
  return {
    /** ONE vec4 — x enabled, y the coarse block footprint — and NOT two
     *  scalar uniforms composed with vec4(a, b, 0, 0) in the material
     *  literal: a JoinNode over uniform SCALARS breaks three's WGSL
     *  generation (WGSLNodeBuilder.getTypeFromLength null deref), the
     *  console error is easy to miss, and the material falls back to a
     *  pipeline with NO working uniforms — bodies render unlit-black and
     *  every uniform write goes dead (2026-09-05, boot-screenshot bisect).
     *  A vec4 uniform passed WHOLE is the house pattern in this file, and
     *  it is load-bearing. x 0 is the full identity — the pass does not
     *  run and the march's fetch hands back 0, folding away inside the ray
     *  start's max(). y is consumed twice on purpose: the coarse march's
     *  cone radius (the proof's own radius) and the full march's start
     *  backoff (insurance beyond the proof). One number, one source. */
    cfg: uniform(new THREE.Vector4(0, 0, 0, 0)),
  };
}
export type DepthPreUniforms = ReturnType<typeof createDepthPreUniforms>;

/** The quarter-res depth pre-pass's output, as the march material needs it.
 *  Same shape as OccluderSource/ConeSource. */
export interface DepthPreSource {
  texture: THREE.Texture;
  uniforms: DepthPreUniforms;
}

/** Run 5: what the refine twin binds — the march target (400x300 colour + clip depth in
 *  alpha) and the layer's refine uniforms. cfg: x enabled, y reject (march texels),
 *  z normal stencil (output-pixel footprints), w Newton steps. */
export function createRefineUniforms() {
  return {
    cfg: uniform(new THREE.Vector4(0, 1, 0.25, 2)),
    nearFar: uniform(new THREE.Vector2(0.1, 200)),
  };
}
export type RefineUniforms = ReturnType<typeof createRefineUniforms>;
/** The refine twin's bound sources — same shape as DepthPreSource. */
export interface RefineSource {
  texture: THREE.Texture;
  /** The march MRT's normal attachment. Run 5b: its alpha carries the per-body key the
   *  twin's ownership early-out compares against (REFINE_LOOP `nk != myKey`). */
  normalTexture: THREE.Texture;
  uniforms: RefineUniforms;
}
