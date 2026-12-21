// src/lab/sdf-zombie/rig-bind/impulses.ts
//
// Apply a hit to the closest rig point or directly to loose cloth.

import type { Vec3 } from '../types';
import { constrainRigBends } from '../rig';
import { add, len, scale as vscale, sub } from '../vec';
import type { BoundRig } from './contract';

/**
 * Shove the CLOTH PENDULUM (a `hem` bone's loose tail) directly. impulseAt
 * moves the NEAREST rig point, and a shot into a skirt is usually nearer a
 * knee than the hem point, so a robe hit would kick a leg while the cloth
 * hung still. No-op for a body without a hem.
 */
export function kickHem(bound: BoundRig, delta: Vec3): BoundRig {
  const i = bound.rig.restScale?.findIndex(k => k !== 1) ?? -1;
  if (i < 0) return bound;
  return {
    ...bound,
    rig: { ...bound.rig, points: bound.rig.points.map((p, j) => j === i ? { ...p, pos: add(p.pos, delta) } : p) },
  };
}

/** Shoves the rig point nearest a world position — used to make hits push flesh. */
export function impulseAt(bound: BoundRig, world: Vec3, delta: Vec3): BoundRig {
  let best = 0;
  let bestD = Infinity;
  // Never the JAW point: it is kinematic (motion.ts pins it to the head
  // frame), so a shove there would be erased next step and steal a headshot.
  const jawPoint = bound.head?.jaw?.point;
  bound.rig.points.forEach((p, i) => {
    const d = len(sub(world, p.pos));
    if (d < bestD && !p.pinned && i !== jawPoint) { bestD = d; best = i; }
  });
  return {
    ...bound,
    rig: constrainRigBends({
      ...bound.rig,
      // `delta` is a 1/60 s shove: this step's displacement for the same speed (rig.ts stepDt).
      points: bound.rig.points.map((p, i) => i === best ? { ...p, pos: add(p.pos, vscale(delta, (bound.rig.stepDt ?? 1 / 60) * 60)) } : p),
    }),
  };
}
