// src/lab/sdf-zombie/webgpu/head-damage/geometry.ts
//
// Compute head-local directions, surface normals and the rigid frame for a posed actor.

import type { ZombieActor } from '../game-actor';
import type { Vec3 } from '../../types';
import type { BuildResult } from '../../build-body';
import { headQuatOf } from '../../rig-bind';
import type { EyeSide, HeadRegion } from '../../head-damage';
import type { HeadFrame, Quat } from '../../head-deform';
import type { HeadDamageDeps } from './contract';

const IDENTITY: Quat = [0, 0, 0, 1];

export const conj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
// Eye and flap directions keep the original epsilon and component-wise division.
export function unit(a: Vec3): Vec3 {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
}
export const orbitRegion = (side: EyeSide): HeadRegion => (side === 'L' ? 'orbitL' : 'orbitR');

/** The field's outward normal at `p` (central differences). */
export function normalAt(field: (p: Vec3) => number, p: Vec3): Vec3 {
  const e = 0.002;
  return unit([
    field([p[0] + e, p[1], p[2]]) - field([p[0] - e, p[1], p[2]]),
    field([p[0], p[1] + e, p[2]]) - field([p[0], p[1] - e, p[2]]),
    field([p[0], p[1], p[2] + e]) - field([p[0], p[1], p[2] - e]),
  ]);
}

/** The head frame of a body posed at `yaw` by `a`'s rig: headShape + the rigid head's rotation. */
export function frameOf(deps: HeadDamageDeps, a: ZombieActor, b: BuildResult): HeadFrame | null {
  const s = deps.headShape(b);
  if (!s) return null;
  return { centre: s.centre, axes: s.axes, quat: (headQuatOf(a.boundRig(), a.pose().yaw) as Quat | null) ?? IDENTITY };
}
