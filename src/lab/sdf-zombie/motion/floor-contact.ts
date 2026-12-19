// src/lab/sdf-zombie/motion/floor-contact.ts
//
// Apply corpse floor contact, lift and rest release to the simulated rig.

import type { MotionFrame } from './contract';
import type { RigPoint } from '../rig';
import { COLLAPSE_TUNING } from '../collapse';
import type { Vec3 } from '../types';
import { MOTION_TUNING } from './tuning';

/** A collapsed frame's per-point floor lift (MotionFrame.floorLift), or none
 *  at integrity 0 (the single plane, as before braces). */
export function corpseLift(f: Pick<MotionFrame, 'floorLift' | 'integrity'>): readonly number[] | undefined {
  return f.integrity > 0 && f.floorLift.length ? f.floorLift : undefined;
}

/**
 * Clamps rig points to the floor with the chunk stepper's ground feel:
 * falling speed reflects with COLLAPSE_TUNING.groundRestitution, horizontal
 * velocity bleeds by COLLAPSE_TUNING.groundFriction while in contact, and a
 * bounce below MOTION_TUNING.restCutoff dies outright (the chunk stepper's
 * |vy| < 0.35 kill). `groundY` should be joints.groundY - floorPad. Pure.
 */
export function applyFloorContact(
  points: readonly RigPoint[],
  groundY: number,
  restitution: number = COLLAPSE_TUNING.groundRestitution,
  friction: number = COLLAPSE_TUNING.groundFriction,
  floorAt?: (x: number, z: number, from: Vec3) => number,
  /** Per point, how far above the floor it rests (a corpse's flesh
   *  thickness: corpseLift). Added to whichever floor applies. */
  lift?: readonly number[],
): RigPoint[] {
  return points.map((p, i) => {
    if (p.pinned) return p;
    // Sector levels: the contact plane under THIS point (an arm over a ledge hangs down it); `from`
    // is where the point was last frame, so the caller can judge its rise.
    const g = (floorAt ? floorAt(p.pos[0], p.pos[2], p.prev) : groundY) + (lift?.[i] ?? 0);
    if (p.pos[1] >= g) return p;
    const vy = p.pos[1] - p.prev[1]; // per-frame fall displacement
    const bounce = vy < 0 ? -vy * restitution : 0;
    const still = bounce < MOTION_TUNING.restCutoff;
    const vx = (p.pos[0] - p.prev[0]) * friction;
    const vz = (p.pos[2] - p.prev[2]) * friction;
    return {
      pinned: false,
      pos: [p.pos[0], g, p.pos[2]],
      prev: [p.pos[0] - vx, g - (still ? 0 : bounce), p.pos[2] - vz],
    };
  });
}

/** The rig's restScale with the frame's released points (MotionFrame.restRelease) zeroed: those
 *  points keep no rest pull this step. Other points keep their own scale (1 when the rig has none). */
export function releasedRestScale(rig: { points: readonly unknown[]; restScale?: readonly number[] },
  released: readonly number[]): number[] {
  const k = rig.points.map((_, i) => rig.restScale?.[i] ?? 1);
  for (const i of released) k[i] = 0;
  return k;
}
