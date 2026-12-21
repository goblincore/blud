// src/lab/sdf-zombie/gait/contract.ts
//
// Inputs and outputs for one gait step, including limb damage, reach, contacts and local pose offsets.

import type { Vec3 } from '../types';
import type { GaitJointName } from './joints';

/** The body's REST leg segment vectors, body-local — what curve mode needs
 *  to turn clip angles back into positions with THIS body's lengths. */
export interface GaitLimbs {
  L: { thigh: Vec3; shin: Vec3 };
  R: { thigh: Vec3; shin: Vec3 };
}

/** The gait clock. time advances by dt each step; seed is immutable per body
 *  and drives the deterministic per-side asymmetry. */
export interface GaitState {
  /** Accumulated gait time (s); the motion layer scales dt with travel. */
  time: number;
  /** Integrated stride cycles for variable-speed profiles; absent on legacy shamble. */
  cycles?: number;
  /** Per-body asymmetry seed — any integer; never changes. */
  seed: number;
}

/** Limb health inputs. Absent/false = intact. */
export interface GaitSkew {
  /** Accumulated damage 0..1 — high ⇒ heavier stumble (GAIT_TUNING.damage*). */
  damageMeter: number;
  /** Severed limbs. Exactly one missing leg switches the gait to hop-limp. */
  missing: {
    armL?: boolean;
    armR?: boolean;
    legL?: boolean;
    legR?: boolean;
  };
  /** Wounded (present but hurt) limbs — limp/droop on that side. */
  wounded: {
    armL?: boolean;
    armR?: boolean;
    legL?: boolean;
    legR?: boolean;
  };
}

/**
 * The reach style's per-frame arm pose — a ROTATION SPEC, not offsets.
 * gait.ts owns the animation (pitch/droop/bob/sway as pure clock functions);
 * the wiring (motion.ts) owns the actual pivot, because only it knows the
 * rest arm geometry: each arm rotates about its shoulder rig point by
 * `pitch`, so both segments keep their exact rest lengths and the shoulder
 * ball stays socketed in the torso silhouette — only the distal chain
 * travels. While this is present, the elbow and hand offset entries are ZERO.
 */
export interface ReachPose {
  /** Shoulder pivot pitch per side (rad): 0 = the authored hang,
   *  GAIT_TUNING.reachPitch = full mummy reach, wounded/asymmetry-scaled. */
  pitchL: number;
  pitchR: number;
  /** Forearm droop relative to the upper arm (rad). */
  drop: number;
  /** Rigid bob/sway translation riding the stride beat — applied to the
   *  WHOLE arm (shoulder-relative), so it never changes a segment length. */
  shift: Vec3;
  /** The walk's swing per side (rad, ADDED to the pitch, GaitProfile.reachSwing); absent when the gait has none. */
  swing?: { L: number; R: number };
}

/** One frame of gait output — rest-pose TARGET offsets, body-local. */
export interface GaitPose {
  /** Offset for the root (pelvis) rig point — translation, bob, rock, lurch. */
  rootOffset: Vec3;
  /** Offset per joint. Every joint except pelvis is present; zero = no offset.
   *  In 'reach' style the elbow/hand entries are zero — the reach pivot
   *  spec drives them instead. */
  offsets: Record<Exclude<GaitJointName, 'pelvis'>, Vec3>;
  /** The reach-style arm pivot spec — present only when armStyle === 'reach'. */
  reach?: ReachPose;
  /** Upper-body forward lean (rad), from the profile's torsoLean. */
  lean: number;
  /** Normalised stride phase in [0, 1) — 0 = left-foot stance start. */
  phase: number;
  /** Which feet are currently planted. */
  stance: { legL: boolean; legR: boolean };
  /** 'foreleg' style only: which FRONT paws are planted (motion.ts locks
   *  them to the floor as it does the feet). */
  foreStance?: { armL: boolean; armR: boolean };
  /** True while in one-leg hop-limp (exactly one leg missing). */
  hop: boolean;
}

/** stepGait result — new state plus the pose to apply to the rig. */
export interface GaitStep {
  state: GaitState;
  pose: GaitPose;
}
