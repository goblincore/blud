// src/lab/sdf-zombie/body-field/contract.ts
//
// Describe the live geometry consumed by the CPU field and its validation options.

import type { ClusterInfo, Primitive } from '../types';
import type { SplitWarp } from '../head-split';

export interface ValidateOpts {
  silhouetteNoiseAmp: number;
  stepMultiplier: number;
}

/** The minimal shape every field function needs: sorted prims + clusters. */
export interface Body {
  prims: Primitive[];
  clusters: ClusterInfo[];
  /**
   * Bone primitives, OUTSIDE `prims` on purpose (wound pass r2): ~20 modules
   * walk `prims` and only four should ever see bone. Optional so the many
   * hand-built field fixtures keep compiling; a body without the field simply
   * has no bone. See BuiltBody.bonePrims in types.ts for the full contract.
   */
  bonePrims?: Primitive[];
  /**
   * THE HEAD SPLIT (head-split.ts), in world space for this pose: `sdBody`
   * returns the split field, so every strike, shot and trace sees the opened
   * halves. The prims stay the CLOSED head's, and wounds are stamped there
   * (damage.ts unwarpHit). Absent or null = closed, the body as its prims say.
   */
  split?: SplitWarp | null;
}
