// src/lab/sdf-zombie/webgpu/sdf-layer/layers.ts
//
// Define camera layer masks, cone tiles and depth prepass sizing.

/**
 * The layer SDF bodies live on. Everything raymarched goes here; the polygonal
 * scene stays on the default layer 0, so the two passes are a camera layer
 * mask apart rather than an object list to keep in sync.
 */
export const SDF_LAYER = 1;

/**
 * The layer the coarse cone-march twins live on.
 *
 * A separate layer rather than a material swap: swapping materials on every
 * mesh each frame would dirty three's render lists, and the twin needs its own
 * depth buffer anyway.
 */
export const CONE_LAYER = 2;

/**
 * The layer the conservative INNER-HULL occluders live on.
 *
 * The march writes frag_depth and discards, which between them defeat early-Z,
 * so a body fully hidden behind another still pays in full — measured at 6.2x
 * for ten bodies sharing one body's silhouette. WGSL has no equivalent of
 * EXT_conservative_depth's depth_greater qualifier to win early-Z back, so the
 * rejection has to be done by hand: rasterise cheap geometry that is
 * GUARANTEED to lie inside the real surface, and let every ray stop at the
 * distance that hull covers.
 *
 * Inside-ness is what makes it safe, and it comes free from the field's own
 * algebra: smin only ever ADDS material, so the raw primitives are strictly
 * inside the blended surface they build.
 */
export const OCCLUDER_LAYER = 3;

/**
 * The layer the conservative OUTER hull lives on (shell-hull-outer.ts).
 *
 * Separate from OCCLUDER_LAYER because the two hulls are opposites and are
 * consumed in opposite directions: the occluder is INSIDE the flesh and cuts
 * tMax short, this one CONTAINS the flesh and says where a ray may start —
 * and, more valuably, whether it is worth marching at all.
 */
export const SHELL_LAYER = 4;

/**
 * The outer hull's EXIT twin (back faces + GreaterDepth) lives on its own
 * layer. Two meshes with fixed materials rather than one flipped between
 * passes: flipping side + needsUpdate per pass forced a WebGPU pipeline
 * rebuild mid-frame, and a pass whose pipeline is rebuilding renders stale —
 * the rendered hull stopped tracking the bodies (owner-caught, 2026-08-31).
 */
export const SHELL_EXIT_LAYER = 5;

/**
 * The SHADOW-CASTING twin of the occluder hull (occluder-hull.ts
 * `shadowObject`): the same instances at SHADOW_HULL_INFLATE, rendered into
 * the flashlight's shadow map only.
 *
 * Its own bit, and deliberately NOT OCCLUDER_LAYER: pass 1c rasterises
 * everything on OCCLUDER_LAYER into the occT distance target, and an inflated
 * hull in that target would put a surface OUTSIDE the body in front of every
 * ray — tMax clamping in empty space, bodies dissolving. Enabled only on the
 * shadow camera (dungeon-lighting.ts), never on a view camera.
 */
export const SHADOW_HULL_LAYER = 6;

/**
 * The layer the quarter-resolution depth-prepass twins live on (close-up
 * task 3). One mesh per body — the SAME proxy-box geometry as the march
 * mesh, a distance-writing material — rendered into `depthPre` at a quarter
 * of the SDF target's linear size, one coarse march per 4x4 block of SDF
 * pixels (~1/16 of the marching work, no vertices, no new geometry
 * pipeline). The full march then starts each ray from the coarse touch
 * distance, which is a PROVABLE lower bound on the first hit of every ray
 * in the block (the proof lives on DEPTH_PREPASS_MARCH — the cone radius
 * used by the coarse march is the block's own half-diagonal footprint).
 *
 * A separate layer, like every other pre-pass twin, so no render list is
 * ever mutated per frame: the pass is a camera layer mask away.
 */
export const DEPTH_PREPASS_LAYER = 7;

/**
 * Content that fields WITH the marched flesh in the 'bodies' style: the
 * skeleton meshes. Pulled out of the full-resolution polygonal pass and
 * rendered into a half-height buffer instead, so bone and flesh share one
 * cadence while the level and viewmodel stay crisp.
 *
 * These meshes do NOT need to encode depth into alpha the way the march does.
 * Their half-height pass only has to resolve mesh-against-mesh; the interleave
 * that draws them over the frame republishes their depth and depth-TESTS, so
 * the real buffer resolves them against the level and the flesh.
 */
export const FIELD_MESH_LAYER = 8;

/**
 * Run 5: the OUTPUT-resolution refine twins (`view.refineObject`). One mesh per
 * body, the same proxy-box geometry as the march, drawn once per frame into the
 * refine target at output resolution — its own layer, like every other twin, so
 * no render list is mutated per frame.
 */
export const REFINE_LAYER = 9;

/**
 * The layer the KIT OCCLUDER twins live on (kit-occluder.ts): a distance-writing,
 * skinned twin of every opaque cloth/boot/leather kit mesh, rasterised by pass 1c
 * into the same occT target as the inner hull.
 *
 * Cloth sits OUTSIDE the flesh, the opposite of the hull, and the bound is still
 * sound for the march's purpose: a ray that reaches the cloth would be hidden by
 * the real cloth's depth anyway, and flesh standing out in front of the cloth is hit
 * before tMax and still shows (all but the last KIT_OCCLUDER_INSET of it: the twin
 * writes its distance that far in front of the cloth, kit-occluder.ts says why). That holds across bodies too (body B behind body
 * A's trousers is hidden by them; B in front of them is hit first).
 *
 * Its own bit rather than OCCLUDER_LAYER so the two halves switch separately:
 * the hull ships off (its CPU rebuild is gated by occluderEnabled), the cloth on.
 */
export const KIT_OCCLUDER_LAYER = 11;

/**
 * The held weapon, for the draw over the generated skins (game-dream.ts). That draw's lights must be the ones the
 * ordinary camera lists: three rebuilds a material when its light list changes, and the weapon goes back to the
 * ordinary draw whenever no skinned body is on screen. It was on layer 30, where the near-light proxies and the
 * weapon fills are parked (gib-motion-blur.ts FLAIL_FILL_LAYER), so 19 more lights came and went: about 100 ms each
 * time the player looked away from the last enemy or back.
 */
export const HELD_OVER_SKINS_LAYER = 12;

/** Per-pass ceiling for precompilePasses (see the bounded race there). */
export const PRECOMPILE_PASS_TIMEOUT_MS = 8000;

/**
 * Per-pass ceiling for a COLD compile (2026-09-18). The march pipelines take
 * 80-100 s to build when the OS Metal shader cache has no entry for them —
 * i.e. after ANY edit to the march WGSL — against ~2 s cached. Measured by
 * changing one smin constant on otherwise unchanged code. The boot warm-up
 * passes this so the async compile is actually awaited instead of being
 * abandoned at 8 s and rebuilt SYNCHRONOUSLY by the first real draw, which
 * stalls Chrome's GPU process long enough for its watchdog to kill it
 * ("device lost" at the loader). Still bounded: an unsettled compileAsync must
 * not hold the loader forever.
 */
export const PRECOMPILE_COLD_PASS_TIMEOUT_MS = 180000;

/** The depth prepass's linear downsample factor per axis. 4 → one coarse
 *  texel per 4x4 block of SDF pixels → ~1/16 of the march work. */
export const DEPTH_PREPASS_DIV = 4;

/** The coarse block's half-diagonal in SDF pixels — the angular radius the
 *  coarse cone must cover so no full-res ray in the block can escape it.
 *  Block corners sit at (±2, ±2) SDF px from the texel centre ray. This is
 *  the ONE number the proof depends on; it must stay in step with
 *  DEPTH_PREPASS_DIV (block width / 2, times √2). */
export const DEPTH_PREPASS_BLOCK_PX = 2 * Math.SQRT2;

/** Pure coarse-target size for an SDF target of w×h. Ceil so the last
 *  partial block still gets a texel; a partial block is SMALLER than a full
 *  one, so its corners stay inside the proof's radius. */
export function depthPrepassSize(width: number, height: number): { width: number; height: number } {
  return {
    width: Math.max(1, Math.ceil(width / DEPTH_PREPASS_DIV)),
    height: Math.max(1, Math.ceil(height / DEPTH_PREPASS_DIV)),
  };
}

/**
 * Tile size of the cone pre-pass, in full-resolution pixels.
 *
 * 8 is the figure the technique is usually quoted with. Bigger tiles make the
 * pre-pass cheaper but the cone wider, and a wider cone stops earlier — so the
 * start distance it proves is less useful. Cheap to change and worth sweeping.
 */
export const CONE_TILE = 8;

/**
 * Tile size of an optional SECOND, finer cone level. **0 — off by default.**
 *
 * The reasoning for adding one was half right and it is worth keeping the
 * whole argument. A narrower cone DOES travel further before it touches, so a
 * finer level hands the full march a strictly larger proven-empty distance
 * than 8x8 alone. What that reasoning ignored is the COST of the level:
 * pre-pass cost grows as 1/tile^2, so halving the tile quadruples it. The 8x8
 * level is a sixty-fourth of the pixels and nearly free; a 2x2 level is a
 * QUARTER of them, which is most of a full march.
 *
 * Measured at 10 bodies, repeats within 3%: a 2x2 second level made the frame
 * ~30% SLOWER (112 ms to 146 ms) than the single level alone, while the single
 * 8x8 level was worth -22%. So the second level is off, and this stays tunable
 * via setConeFineTile() because 4 was never cleanly measured — the sweep that
 * would have settled it drifted 60% on its own control and was thrown out.
 *
 * The deeper reason this does not pay: the ARBM recursion it was modelled on
 * is ADAPTIVE, subdividing only the patches that need it. A uniform finer
 * level pays full cost across the entire screen to help the few tiles that
 * had further to travel.
 */
export const CONE_TILE_FINE = 0;

/**
 * Default scale for the raymarched layer.
 *
 * 0.7 rather than 0.5, from the measured curve at 15 bodies: 0.85 was worth
 * -22%, 0.7 -47%, 0.5 -58%. So 0.7 collects most of the win, and it softens
 * the flesh far less — 672x378 against 480x270 on a 960x540 frame. 0.5 read as
 * too coarse by eye, which is the call that matters here; the slider spans
 * 0.25 to 1 for anyone who disagrees.
 */
export const DEFAULT_SDF_SCALE = 0.7;
