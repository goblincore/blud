// src/lab/sdf-zombie/collapse/tuning.ts
//
// Set collapse thresholds, release timing, ground response and rope slack.
//
// GROUND FEEL: the chunk stepper's restitution/friction (gib-chunks.ts) are
// module-private, so COLLAPSE_TUNING mirrors their values (0.55 / 0.72) with
// provenance — task 4 uses them for the falling body's floor contact so the
// corpse bounces and skids exactly like the gibs. If gib-chunks.ts ever
// exports them, swap the mirrors for imports.

export const COLLAPSE_TUNING = {
  /** The damage meter crosses this → collapse (0..1). */
  meterThreshold: 0.8,
  /** Meter gain per metre of wound profile radius (blast 0.13 ⇒ 0.13/hit). */
  meterRadiusWeight: 1.0,
  /** Meter jump when a limb is severed outright. */
  severedLimbWeight: 0.15,
  /** Seconds for the rest-pose pull to ramp 1 → 0 once the fall starts. */
  fallReleaseTime: 0.35,
  /** Seconds from fall start until the corpse counts as settled. */
  fallSettleTime: 2.5,
  /** Ground feel — mirrored from gib-chunks.ts RESTITUTION (chunks skip
   *  off floors). */
  groundRestitution: 0.55,
  /** Ground feel — mirrored from gib-chunks.ts FLOOR_FRICTION (horizontal
   *  velocity bleed in floor contact). */
  groundFriction: 0.72,
  /** Rope: how far a hip may wander from the pelvis (× rest distance). */
  anchorSlack: 1.2,
  /** Rope: knee stays bent — max hip↔foot is this fraction of full extension. 0.94 (a forced ~40° bend) dated from
   *  knees with no hinge, which went plank-straight; with the live knee hinge (rig.ts RigBendConstraint.axis) it
   *  fought gravity on a face-down corpse, whose bend lifts the foot: the shins jittered, then stood up in the air.
   *  0.99 leaves a ~17° bend. */
  legSlack: 0.99,
  /** Rope: elbow stays bent — max shoulder↔hand fraction of full extension. */
  armSlack: 0.9,
  /** Rope: max hip↔hip / shoulder↔shoulder spread (× rest distance). */
  splay: 1.6,
} as const;

export function clamp01(n: number): number {
  return n < 0 ? 0 : n > 1 ? 1 : n;
}
