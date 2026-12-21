// src/lab/sdf-zombie/webgpu/head-damage/attachments.ts
//
// Track points on moving primitives and express attached pieces relative to their live origin.

import type { ZombieActor } from '../game-actor';
import type { AttachedPiece } from '../game-state-boot';
import type { Primitive, Vec3 } from '../../types';
import { worldHitToWound, type Wound } from '../../damage';
import type { HeadDamageDeps } from './contract';
import { sub } from '../../vec';

/** A tracker on prim `primIdx` at world `p` (never pushed on the ring: woundWorldPos re-reads it). */
export function tracker(prims: Primitive[], primIdx: number, p: Vec3, yaw: number): Wound {
  const w = worldHitToWound([prims[primIdx]!], p, 0.01, 'blast', yaw);
  w.primIdx = primIdx;
  return w;
}

/** The prims' ends relative to `at`; with `r0` (the radii the piece was attached with) every prim also carries the
 *  uniform scale that draws it at its current radius (morph re-writes scale rows, never radii; a morph entry without
 *  a scale keeps the last one, so it is always sent — 1 once the eye is full size). */
export const localEnds = (prims: Primitive[], at: Vec3, r0?: readonly number[]) => prims.map((p, i) => {
  if (!r0) return { a: sub(p.a, at), b: sub(p.b, at) };
  const k = r0[i] ? p.radius / r0[i]! : 1;
  return { a: sub(p.a, at), b: sub(p.b, at), scale: [k, k, k] as Vec3 };
});
export const attach = (deps: HeadDamageDeps, a: ZombieActor, prims: Primitive[], at: Vec3): AttachedPiece | null =>
  deps.attach ? deps.attach(a, prims, at, { clean: true }) : null;
