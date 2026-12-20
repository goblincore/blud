// src/lab/sdf-zombie/webgpu/impact-splash.ts
//
// Public API for impact events, procedural blood geometry, baked sheets and landing marks.

export type { ImpactSplashSpriteMode, ImpactSplashLayer } from './splash/contract';
export {
  IMPACT_SPLASH_DISSOLVE_POINTS, impactSplashDissolveAt, impactSplashBasis,
  createImpactSplashEvent, stepImpactSplashEvent,
} from './splash/event';
export type { ImpactSplashEvent, ImpactSplashEventOptions } from './splash/event';
export { buildImpactSplashFrame } from './splash/frame';
export type { ImpactSplashFrame } from './splash/frame';
export { createImpactSplashLayer } from './splash/layer';
export {
  impactSplashStrandCount, impactSplashSheetCount, impactSplashMaxVerticesPerEvent,
} from './splash/layout';
export { splashHash01 } from './splash/sampling';
export type { ImpactSplashLightRig } from './splash/shading';
export {
  IMPACT_SPLASH_MAX_STRANDS, IMPACT_SPLASH_MAX_SHEETS, IMPACT_SPLASH_CORE_RINGS,
  IMPACT_SPLASH_CORE_SECTORS, IMPACT_SPLASH_MAX_DROPLETS, IMPACT_SPLASH_MAX_EVENTS,
  IMPACT_SPLASH_DROPLET_STRIDE, IMPACT_SPLASH_TUNING,
} from './splash/tuning';
export type { ImpactSplashTuning } from './splash/tuning';
