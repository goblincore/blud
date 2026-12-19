// src/lab/sdf-zombie/webgpu/sdf-layer.ts
//
// Expose the forward SDF layer, its passes, camera layers and shader sources.
//
// Renders the raymarched bodies into their own render target, at their own
// resolution, and composites the result back over the polygonal scene.
//
// WHY. Measured cost is close to linear in PIXELS — 518k px cost 141 ms where
// 130k cost 49 ms — and the raymarcher is the only expensive thing in the
// frame. So halving the SDF layer's resolution is worth roughly 4x on the
// dominant term, where every quality lever put together was worth 24%.
//
// It also fits Blud specifically rather than being a generic compromise: the
// game already renders at 960x540 and upscales with `image-rendering:
// pixelated`, so a chunkier flesh layer reads as more of the intended look,
// not less of it. Level geometry stays full resolution.
//
// HOW THE OCCLUSION WORKS, and why there is no depth texture here. The march
// writes its depth into the colour target's ALPHA (see createMarchMaterial),
// and the composite quad feeds that straight to `depthNode` with depth testing
// left on. The hardware then compares it against the depth the polygonal pass
// already left in the canvas: a body behind the floor fails and never appears,
// one in front passes.
//
// Attaching a `DepthTexture` and sampling it as `texture_depth_2d` was the
// first attempt and it read as "near" everywhere — the quad passed the depth
// test across the whole screen, painted the floor out, and left only the
// nearer reference cube showing through. Depth in a float alpha channel has
// none of that ambiguity.
//
// What this does NOT do is make an occluded body cheaper. It still marches
// every pixel of its proxy box inside the SDF pass, because that pass cannot
// see the floor. Cutting occluded work needs early-Z, which frag_depth and
// discard rule out — see the LOD note.

export { isHoldFrame, rotateHeldCameras, sortFrontToBack } from './sdf-layer/frame-policy';
export {
  SDF_LAYER, CONE_LAYER, OCCLUDER_LAYER, SHELL_LAYER, SHELL_EXIT_LAYER, SHADOW_HULL_LAYER,
  DEPTH_PREPASS_LAYER, FIELD_MESH_LAYER, REFINE_LAYER, KIT_OCCLUDER_LAYER, PRECOMPILE_COLD_PASS_TIMEOUT_MS,
  DEPTH_PREPASS_DIV, DEPTH_PREPASS_BLOCK_PX, depthPrepassSize, CONE_TILE, CONE_TILE_FINE, DEFAULT_SDF_SCALE,
} from './sdf-layer/layers';
export { COMPOSITE_WGSL } from './sdf-layer/composite.wgsl';
export { TEMPORAL_ACCUM_WGSL } from './sdf-layer/temporal.wgsl';
export { CHECKER_ACCUM_WGSL, CHECKER_EDGE_READ_WGSL, CHECKER_MERGE_WGSL } from './sdf-layer/checker.wgsl';
export { FIELD_INTERLEAVE_WGSL } from './sdf-layer/interleave.wgsl';
export type { FieldStyle, SdfLayer, SdfLayerOptions } from './sdf-layer/contract';
export { createSdfLayer } from './sdf-layer/layer';
