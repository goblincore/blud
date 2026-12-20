// src/lab/sdf-zombie/webgpu/post-aa.ts
//
// Public API for the post-processing pipeline shared by the game and labs.

export { createPostAa } from './post-processing/pipeline';
export type { PostAa, PostAaCaptureStage, PostAaSink } from './post-processing/contract';
export { POST_AA_DEFAULTS, POST_AA_SMEAR_MAX, VHS_TERM_RANGES } from './post-processing/tuning';
export { POST_AA_FXAA_WGSL, POST_AA_BLEND_WGSL, POST_AA_COPY_WGSL } from './post-processing/antialias.wgsl';
export { POST_AA_BLIT_WGSL } from './post-processing/blit.wgsl';
