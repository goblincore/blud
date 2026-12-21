// src/lab/sdf-zombie/gib-parts.ts
//
// Public API for splitting a posed body, budgeting blast pieces and releasing the last drawn pose.

export type {
  GibBoneRelease, GibCut, GibPiece, GibCutLink, GibPlan, GibPartsOptions, GibBlastOptions,
  GibTierPlan, GibTierPlanOptions,
} from './gib-parts/contract';
export { GIB_CUT } from './gib-parts/cuts';
export { CORE_BONE_GROUPS } from './gib-parts/skeleton';
export { gibPlan, gibParts } from './gib-parts/plan';
export { gibBlastPlan } from './gib-parts/blast';
export { gibClusterPieces, gibTierPlan } from './gib-parts/budget';
export { displaceGibPieces, carryGibPieces, retargetGibPieces } from './gib-parts/release';
