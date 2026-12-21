// src/lab/sdf-zombie/rig-bind/tips.ts
//
// Find leaf hand and foot points and pin them to the wrist or ankle as the rig moves.

import type { BuildResult } from '../build-body';
import type { Vec3 } from '../types';
import type { RigPoint } from '../rig';
import { rotateYaw } from '../gait';
import { add, len, normalize, scale as vscale, sub } from '../vec';
import type { JointIndex, RigidTip } from './contract';

export function bindTips(body: BuildResult, positions: Vec3[], indexOf: JointIndex): RigidTip[] {
  const tips: RigidTip[] = [];
  const heads = new Set<number>();
  for (const b of body.bones.values()) heads.add(indexOf(b.head));
  for (const [name, b] of body.bones) {
    if (!/^(hand|foot)\.[lr]$/.test(name)) continue;
    const tip = indexOf(b.tail), anchor = indexOf(b.head);
    if (tip === anchor || heads.has(tip)) continue; // not a leaf
    tips.push({ point: tip, anchor, rest: sub(positions[tip]!, positions[anchor]!) });
  }
  return tips;
}

/** Snap every rigid tip to anchor + yawed rest offset (pos AND prev, so the
 *  verlet carries no velocity into the next step). With `targets`, a tip
 *  points along its target direction instead — every tip, or only the tip
 *  points in `only` (a held fist closing on its grip, motion.ts fistOnGrip).
 *  Pure; returns new points. */
export function pinTips(
  points: readonly RigPoint[], tips: readonly RigidTip[], bodyYaw = 0, targets?: readonly Vec3[],
  only?: ReadonlySet<number>,
): RigPoint[] {
  if (tips.length === 0) return points as RigPoint[];
  const out = points.slice();
  for (const t of tips) {
    const offset = targets && (!only || only.has(t.point)) ? vscale(normalize(sub(targets[t.point]!, targets[t.anchor]!)), len(t.rest))
      : bodyYaw === 0 ? t.rest : rotateYaw(t.rest, bodyYaw);
    const pos = add(out[t.anchor]!.pos, offset);
    out[t.point] = { ...out[t.point]!, pos, prev: pos };
  }
  return out;
}
