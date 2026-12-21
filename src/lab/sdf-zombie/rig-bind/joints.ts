// src/lab/sdf-zombie/rig-bind/joints.ts
//
// Build Verlet points in bone order, deduplicate shared joints and set pendulum stiffness.

import type { BuildResult } from '../build-body';
import type { Vec3 } from '../types';
import { makeRig } from '../rig';
import { len, sub } from '../vec';

/** The upper-arm / forearm bone for a side, under either naming convention:
 *  the zombie's `upperArm`/`foreArm` or the `.blob` idiom `upperarm`/`forearm`. */
export function armBoneName(body: BuildResult, part: 'upper' | 'fore', side: 'l' | 'r'): string | null {
  for (const n of part === 'upper' ? ['upperArm', 'upperarm'] : ['foreArm', 'forearm']) {
    if (body.bones.has(`${n}.${side}`)) return `${n}.${side}`;
  }
  return null;
}
export const ARM_BONE_RE = /^(upperArm|upperarm|foreArm|forearm)\.[lr]$/;

export const KEY_EPS = 1e-4;

/** Rest-pull multiplier for a `hem` pendulum point (see bindRig). Tuned by
 *  eye on the cultist's wander, and on a CPU start/stop: at 0.15 the hem trails
 *  ~8 cm when he sets off and overshoots ~5 cm when he stops, settling in
 *  about a second. At 1 (a joint's stiffness) it tracks rigidly — 0 cm.
 *  docs/dev-notes/2026-09-23-cultist/. */
export const HEM_REST_SCALE = 0.15;
/** Pendulum segments chained off the `hem` bone (a tail: gait.ts 'hem2'). Treated like the hem's free end. */
export const PENDULUM_CHAIN: readonly string[] = ['hem2', 'hem3'];
/** Rest-pull multiplier for an UPWARD `hem` (its tail above its head): not cloth but a HELD prop on a stalk, the
 *  gamer's joystick (characters/gamer.blob). At the cloth's 0.15 it would droop under gravity and trail every step;
 *  this keeps it where his hands and the attack's jiggle put it, with a little give. */
export const HEM_HELD_SCALE = 0.7;

export function makeJoints(body: BuildResult) {
  // Deduplicate joints: a bone's tail and its child's head are the same point.
  const positions: Vec3[] = [];
  const indexOf = (p: Vec3): number => {
    for (let i = 0; i < positions.length; i++)
      if (len(sub(positions[i]!, p)) < KEY_EPS) return i;
    positions.push(p);
    return positions.length - 1;
  };

  const constraints: { a: number; b: number; rest: number; stiffness: number }[] = [];
  for (const [name, bone] of body.bones) {
    const h = indexOf(bone.head);
    const t = indexOf(bone.tail);
    // The JAW carrier's length is not rigid: the jaw point swings about a
    // hinge (jaw.ts), not about this bone's head, so pivot->chin shortens
    // ~4 cm at full gape. Stiffness 0 keeps the bone (and its joint name)
    // without letting it yank the neck point toward the pinned chin.
    if (h !== t) constraints.push({ a: h, b: t, rest: len(sub(bone.tail, bone.head)), stiffness: name === 'jaw' ? 0 : 1 });
  }

  // Pin the lowest joint — without an anchor the whole rig falls under gravity.
  let lowest = 0;
  positions.forEach((p, i) => { if (p[1] < positions[lowest]![1]) lowest = i; });

  const rig = makeRig(
    positions.map((pos, i) => ({ pos, pinned: i === lowest })),
    constraints,
  );
  // A `hem` bone's free end is a cloth pendulum (gait.ts 'hem'): it springs
  // to its target at HEM_REST_SCALE of a joint's stiffness, so the skirt
  // riding it lags the walk and overshoots a stop.
  const hemBone = body.bones.get('hem');
  if (hemBone) {
    const scale = positions.map(() => 1);
    scale[indexOf(hemBone.tail)] = hemBone.tail[1] > hemBone.head[1] ? HEM_HELD_SCALE : HEM_REST_SCALE;
    // A tail chained off the hem (gait.ts 'hem2'): every segment's free end is pendulum too.
    for (const t of PENDULUM_CHAIN) { const b = body.bones.get(t); if (b) scale[indexOf(b.tail)] = HEM_REST_SCALE; }
    rig.restScale = scale;
  }
  return { positions, indexOf, rig };
}
