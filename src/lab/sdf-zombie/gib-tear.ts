// src/lab/sdf-zombie/gib-tear.ts
//
// Public API for the visible rupture between an intact actor and its detached pieces.

export type { TearState, RuptureRegion, RuptureCut, RupturePlan, RuptureFrame } from './gib-tear/contract';
export { TEAR_TUNING, type TearTuning } from './gib-tear/tuning';
export { ruptureProgress, ruptureGore } from './gib-tear/progress';
export { ruptureOffsets } from './gib-tear/offsets';
export { ruptureSpins, rotatePrimAbout, type RegionSpin } from './gib-tear/spin';
export { regionDrift, rupturePosed } from './gib-tear/frame';
