// src/lab/sdf-zombie/webgpu/goo-layer.ts
//
// Public API for screen-space blood density, surface reconstruction and rendering.

export { createGooLayer } from './goo/layer';
export type {
  GooLightRig, GooReconstruction, GooSelection,
  GooDensityBlob, GooDensityDiagnostics, GooLayer,
} from './goo/contract';
export { GOO_TUNING } from './goo/tuning';
export { GOO_DENSITY_BLUE_IS_GUT_MASK } from './goo/density';
export {
  projectedTexelRadius, splatDensityWeight, orderIndicesByAreaDesc,
  GOO_STREAM_CHANNELS, GOO_STREAM_DEDICATED, GOO_STREAM_SHARED_CHANNEL,
  streamChannelFor, streamFusionRamp,
} from './goo/selection';
export {
  GOO_FIELD_EMPTY_EPS, GOO_NEIGHBOR_MIN_FRACTION, GOO_FIELD_DEPTH_REL,
  GOO_FIELD_DEPTH_MIN, type GooFieldSample, sampleGooField,
  silhouetteCoverage, densityTexelsPerOutputPixel, gooFieldGradient,
  neighborDensityUsable,
} from './goo/field';
export { GOO_SURFACE_SMOOTH_WGSL, GOO_COVERAGE_SMOOTH_WGSL } from './goo/smooth.wgsl';
export { GOO_SURFACE_WGSL, GOO_ALPHA_WGSL } from './goo/surface.wgsl';
export { GOO_BLUR_WGSL, GOO_STREAM_COMBINE_WGSL, GOO_UPSAMPLE_WGSL } from './goo/filters.wgsl';
