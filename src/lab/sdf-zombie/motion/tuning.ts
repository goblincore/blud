// src/lab/sdf-zombie/motion/tuning.ts
//
// Define motion tuning, shared limits and deterministic rig substeps.

import { IK_TUNING } from '../ik';
import type { Vec3 } from '../types';

/** Motion knobs owned by the wiring (the modules own their own). */
export const MOTION_TUNING = {
  /** Gait amplitude blend rate (units/s) — how fast the stride fades with
   *  locomotion speed / the wander toggle. */
  blendRate: 2.5,
  /** The stride reaches full amplitude at this fraction of cruise speed. */
  fullStrideAt: 1,
  /** Body-yaw follow rate (rad/s) — the whole body turns to face the wander
   *  heading at this heavy-damped rate, so turns never snap. */
  headingFollowRate: 1.7,
  /** Heading-follow gain 0..1 — scales the follow rate. 0 = the
   *  "strafe-walker" bestiary variant: the body NEVER turns, facing its
   *  authored direction while moving any direction. A tunable, not a code
   *  path — do not build the variant, just leave the knob. */
  headingFollow: 1,
  /** Gaze-follow gain 0..1 — how much the head look-at target is the
   *  LOOK-AHEAD point along the wander heading (1 = the head looks where the
   *  body walks, leading into turns inside the clamp cone) versus pinned to
   *  the fixed wander target (0 = the owner-flagged "creepy" variant: the
   *  gaze stays locked on a point while the body turns under it — kept
   *  reachable as a tuning, not a code path). Composed with the existing
   *  yaw/pitch clamps either way. */
  gazeFollow: 1,
  /** How far ahead of the root the gaze's look-ahead point sits (m). */
  gazeAhead: 2,
  /** Lean into the turn: metres of lateral upper-body offset per rad/s of
   *  applied yaw rate. */
  turnLean: 0.05,
  /** Lean clamp (m) — a hard turn leans this much and no more. */
  turnLeanMax: 0.06,
  /** Reach-style arms stay this raised at idle (gait blend floor) — a
   *  standing zombie keeps its mummy arms up instead of dropping them. */
  reachMinPresence: 0.85,
  /** Shoulder socket cap (m) — how far a shoulder rig point may sit from its
   *  AUTHORED offset from the chest anchor before the compose pulls it back.
   *  Sway counter-phase, stagger and the attack's shoulder drive all translate
   *  the shoulder against the chest, and the torso silhouette only just
   *  contains the shoulder ball at rest, so the big layers pop the ball out
   *  of the body — in the mesh and in the shadow hull built from the same
   *  points. Measured on the compose: the attack strike drives the off
   *  shoulder ~0.16 from the chest, sway peaks ~0.06. 0.05 keeps the sway
   *  and trims the strike's worst drive. ≤ 0 disables the clamp. */
  shoulderSocket: 0.05,
  /** Localized hit recoil: the rig point nearest the hit is shoved along the
   *  shot direction with this peak offset (m) per profile, attack-decaying
   *  back over ~5×decay seconds. Composes with the whole-body stagger and
   *  the instant impulseAt jolt in the wiring. */
  recoil: {
    pellet: 0.07,
    blast: 0.2,
    burn: 0.045,
    /** Attack time constant (s). */
    rise: 0.03,
    /** Decay time constant (s) — 5τ ≈ 0.45 s total. */
    decay: 0.09,
  },
  /** Gravity while collapsed (m/s²) — full weight, matching the chunk
   *  stepper's GRAVITY. Standing keeps the lab's soft -2.2. */
  collapseGravity: -9.8,
  /** Floor contact for the falling/collapsed rig: joints rest this far above
   *  y=0 — flesh radius, so the corpse lies ON the floor, not in it. */
  floorPad: 0.04,
  /** Restitution bounce below this implied per-frame fall speed is killed —
   *  the chunk stepper's |vy| < 0.35 m/s cutoff, in per-frame units. */
  restCutoff: 0.35 / 60,
} as const;

/** The topple's chest shove at integrity 1 (m, one frame's displacement:
 *  0.02 m at 60 Hz is a 1.2 m/s lean). Scaled by integrity. */
export const TOPPLE_SHOVE = 0.02;

/** How fast a body's feet height (MotionState.floorY) follows the floor under it, m/s: the
 *  player's eye-step rate (game-player.ts), so a body never pops up a step, and a step down eases
 *  at the same rate. Drops over FALL_DROP_M fall under FALL_GRAVITY instead (plan 3b). */
export const FLOOR_EASE_MPS = 6;
/** A floor drop bigger than this FALLS under gravity instead of easing (spec §6.2's step rule, 24 Doom units). */
export const FALL_DROP_M = 0.75;
export const FALL_GRAVITY = 9.81;
/** A soldier's structural fall-pose target over a floor this far below the body's own is released
 *  to fall to it (sector levels). */
export const LEDGE_RELEASE_M = 0.1;

/** Hip-fire knobs. */
export const FIRE = {
  /** How long the fire carry holds after the last shot (s). The plan said
   *  0.6, but measured against the run gait's phase (the first full-amplitude
   *  swing after a frame-0 shot must start while the hold is still up or the
   *  stride-cut gate is unsatisfiable — the swing it measures must still be
   *  held). 0.85 s (51 frames) covers that swing; a pure feel knob
   *  otherwise. Still true at the clip-driven 1.5 Hz: the first
   *  full-amplitude footL swing runs frames ~15-43, inside the hold. */
  holdSec: 0.85,
  /** Stride amplitude while holding (a burst on the move shortens the step). */
  strideScale: 0.4,
  /** Point shoves (m) backward along body forward on the fire frame. */
  handKick: 0.06,
  shoulderKick: 0.025,
} as const;

/** Standing rig options, as the lab runs them today — the frame reports the
 *  per-frame deltas (gravity, restPull) against these. */
export const STANDING_RIG = {
  gravityY: -2.2,
  restStiffness: 0.18,
} as const;

/** A flail arm whose target yaw is within this of straight opposite its hand goes round its own side (motion/carry.ts
 *  A TOSS-UP GOES OUTWARD). */
export const FLAIL_TOSSUP_RAD = 0.05;

/** Combat steps keep enough flexion for a weight-bearing knee bend. */
export const SOLDIER_STANCE = {
  blendRate: 6,
  hipDrop: .115,
  stanceWidth: .22,
  supportReserve: .04,
} as const;

// ---------------------------------------------------------------------------
// Sub-stepped integration (the collapse-stall fix, X1.22.1)
// ---------------------------------------------------------------------------

/** Sub-step planning knobs for the wiring's per-frame rig integration. */
export const SUBSTEP_TUNING = {
  /** Largest single step the rig is ever integrated with — the old
   *  `Math.min(dt, 1/30)` clamp's per-step ceiling, kept as the step size so
   *  a catch-up frame's dynamics stay identical to a genuine 30 fps frame
   *  (the cadence the collapse feel was approved at). */
  maxStep: 1 / 30,
  /** Most sim time one rendered frame may consume. Without a cap a frame
   *  returning from a long stall/hidden gap would integrate seconds of fall
   * in one callback; with it, catch-up is spread over a few frames while
   * still completing a 2.5 s fall in ~5 stalled frames instead of ~75. */
  maxCatchup: 0.5,
} as const;

/**
 * Splits a frame's elapsed time into rig sub-steps: at most `maxStep` each,
 * at most `maxCatchup` total, never more steps than the time needs.
 *
 * This is what breaks the collapse death spiral. The old flat
 * `Math.min(dt, 1/30)` clamp advanced the fall by 33 ms NO MATTER how late
 * the frame was, so any stall — a hidden tab, compositor back-pressure, a
 * debugger pause — stretched a 2.5 s fall into minutes of wall clock while
 * the stall persisted (the longer the fall takes, the longer the stall is
 * exposed). Sub-stepping consumes the real elapsed time instead: normal
 * frames get exactly one step of exactly `dt` (identical to before), and a
 * late frame catches up in 33 ms-sized chunks, bounded by `maxCatchup`.
 * Pure; the lab wiring is its only caller.
 */
export function planSubSteps(
  dt: number, tuning: { maxStep: number; maxCatchup: number } = SUBSTEP_TUNING,
): number[] {
  const total = Math.max(0, Math.min(dt, tuning.maxCatchup));
  if (total === 0) return [];
  const n = Math.max(1, Math.ceil(total / tuning.maxStep));
  const step = total / n;
  return Array.from({ length: n }, () => step);
}

export const SOLVE = {
  iterations: IK_TUNING.iterations,
  epsilon: IK_TUNING.epsilon,
} as const;

export const Z: Vec3 = [0, 0, 0];

export function clamp(n: number, lo: number, hi: number): number {
  return n < lo ? lo : n > hi ? hi : n;
}

export function smooth01(n: number): number {
  const t = clamp(n, 0, 1);
  return t * t * (3 - 2 * t);
}
