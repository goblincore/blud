// src/lab/sdf-zombie/collapse/spine.ts
//
// Constrain pelvis and neck angles while respecting the floor.

import type { Vec3 } from '../types';
import type { GaitJointName } from '../gait';
import type { RigPoint } from '../rig';
import { add as add3, cross, dot as dot3, len, scale, sub } from '../vec';
import { rotateAbout } from './rotation';
import type { CorpseBody } from './collisions';

// THE TRUNK'S JOINTS HAVE A RANGE (owner playtests 2026-11-05).
// THE PELVIS: "the lower torso or abdomen ... can rotate like 360 unnaturally ... a round orb sticking out". The pelvis
// bone is a 14 cm stub from the pelvis point up to the hips point, and the trunk's flesh below the belly (the pelvis
// blob, the gut) turns with it (rig-bind.ts THE LYING TRUNK). The rig held that point by the stub and a loose brace to
// the chest, both along the spine: nothing kept it from swinging round the hips, and most probe corpses came to rest
// with it folded 85 degrees off the spine, the gut hung out at the side.
// THE NECK: "the neck also is a bit too floppy". The head hangs off two 16 cm neck bones held only by the head braces
// (33% give at the default integrity): each bent 100 degrees and more and the head folded 120 degrees off the spine
// in a slump. A human neck bends about 50-60 degrees chin to chest, 60 back and 45 to the side, over its length.
// Each cone keeps a joint's bone (pivot -> tip) within `maxDeg` of where it points at rest, in its parent's frame
// (the parent bone base -> pivot, turned by the body's width line), so the zombie's head keeps its forward hang. A
// bone out of its cone is turned back about the pivot with its length kept, carrying what hangs off it (the head off
// the neck); `prev` moves with each point, so no speed is added; at most `maxStep` of the tip a call.
export interface SpineCone {
  base: number; pivot: number; tip: number;
  /** The width line (R -> L) squaring the parent's frame. */
  latR: number; latL: number;
  /** The bone's rest direction in the parent frame (axis, width, depth). */
  rest: Vec3;
  maxDeg: number;
  /** Points rigidly turned with the tip (the head and jaw off the neck). */
  carry: readonly number[];
}
export const SPINE_CONES = { pelvisDeg: 20, neckDeg: 30, maxStep: Infinity };

const CONE_SPEC: ReadonlyArray<{ base: GaitJointName; pivot: GaitJointName; tip: GaitJointName; lat: readonly [GaitJointName, GaitJointName]; deg: 'pelvisDeg' | 'neckDeg'; carry: readonly GaitJointName[] }> = [
  { base: 'chest', pivot: 'hips', tip: 'pelvis', lat: ['hipR', 'hipL'], deg: 'pelvisDeg', carry: [] },
  { base: 'hips', pivot: 'chest', tip: 'neck', lat: ['shoulderR', 'shoulderL'], deg: 'neckDeg', carry: ['head', 'jaw'] },
  { base: 'chest', pivot: 'neck', tip: 'head', lat: ['shoulderR', 'shoulderL'], deg: 'neckDeg', carry: ['jaw'] },
];

/** The parent frame at `pivot`: axis base -> pivot, the width line squared to it, depth = axis x width. */
function coneFrame(pos: (k: number) => Vec3, c: { base: number; pivot: number; latR: number; latL: number }): [Vec3, Vec3, Vec3] | null {
  const ax = sub(pos(c.pivot), pos(c.base)), aL = len(ax);
  if (aL < 1e-6) return null;
  const axis = scale(ax, 1 / aL), raw = sub(pos(c.latL), pos(c.latR));
  const side = sub(raw, scale(axis, dot3(raw, axis))), sL = len(side);
  if (sL < 1e-6) return null;
  const w = scale(side, 1 / sL);
  return [axis, w, cross(axis, w)];
}

export function spineCones(names: readonly GaitJointName[], restPose: readonly Vec3[]): SpineCone[] {
  const out: SpineCone[] = [];
  const ix = (n: GaitJointName) => names.indexOf(n);
  for (const sp of CONE_SPEC) {
    const c = { base: ix(sp.base), pivot: ix(sp.pivot), tip: ix(sp.tip), latR: ix(sp.lat[0]), latL: ix(sp.lat[1]) };
    if (Object.values(c).some(k => k < 0 || !restPose[k])) continue;
    const fr = coneFrame(k => restPose[k]!, c);
    const d = sub(restPose[c.tip]!, restPose[c.pivot]!), dl = len(d);
    if (!fr || dl < 1e-4) continue;
    const u = scale(d, 1 / dl);
    out.push({ ...c, rest: [dot3(u, fr[0]), dot3(u, fr[1]), dot3(u, fr[2])], maxDeg: SPINE_CONES[sp.deg],
      carry: sp.carry.map(ix).filter(k => k >= 0) });
  }
  return out;
}

// THE FLOOR STOPS A CONE (owner 2026-11-14: "the ragdoll corpses that never fall asleep"). A cone turns its tip
// about the pivot whatever is under it. A corpse lying with its head held up off its chest by the floor has a neck
// past its cone that the floor will not let back in: the cone turned the neck its full `maxStep` into the floor
// every step, the floor put it back, and what the bones made of the difference turned the whole body, which went
// round on the floor at 1 m/s for good (2 of 180 probe deaths, feet tracing 2 m arcs; the neck's cone moved it
// exactly 2.00 cm a step). With `floorOf` (the height point i rests at), a turn stops where the first point it
// moves meets its floor. 180 probe deaths with the sleep's stray test (game-actor.ts GOING NOWHERE): 2 awake at 10 s
// without this, both going round; 1 with it (travelling 90 cm in 4 s, cause not found).
export function relaxSpineCones(
  points: readonly RigPoint[], body: CorpseBody | null | undefined, limits: { maxStep: number } = SPINE_CONES,
  floorOf?: (i: number, p: RigPoint) => number,
): RigPoint[] {
  if (!body?.cones.length) return points as RigPoint[];
  let out: RigPoint[] | null = null;
  for (const c of body.cones) {
    const src = out ?? points;
    const T = src[c.tip], Pv = src[c.pivot];
    if (!T || !Pv || T.pinned || !src[c.base] || !src[c.latR] || !src[c.latL]) continue;
    const fr = coneFrame(k => src[k]!.pos, c);
    const d = sub(T.pos, Pv.pos), L = len(d);
    if (!fr || L < 1e-6) continue;
    const u = scale(d, 1 / L);
    const centre: Vec3 = [
      fr[0][0] * c.rest[0] + fr[1][0] * c.rest[1] + fr[2][0] * c.rest[2],
      fr[0][1] * c.rest[0] + fr[1][1] * c.rest[1] + fr[2][1] * c.rest[2],
      fr[0][2] * c.rest[0] + fr[1][2] * c.rest[1] + fr[2][2] * c.rest[2],
    ];
    const cosA = Math.max(-1, Math.min(1, dot3(u, centre))), off = Math.acos(cosA), max = c.maxDeg * Math.PI / 180;
    if (off <= max) continue;
    // Turn the bone back toward the centre, about the axis square to both (straight opposite: any axis across).
    let k = cross(u, centre);
    if (len(k) < 1e-6) k = cross(u, Math.abs(u[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1]);
    k = scale(k, 1 / len(k));
    let turn = off - max;
    // The tip moves 2 L sin(turn / 2): cap it.
    const tipMove = 2 * L * Math.sin(turn / 2);
    if (tipMove > limits.maxStep) turn = 2 * Math.asin(Math.min(1, limits.maxStep / (2 * L)));
    if (floorOf) {
      let share = 1;
      for (const i of [c.tip, ...c.carry]) {
        const p = src[i];
        if (!p || p.pinned) continue;
        const y1 = Pv.pos[1] + rotateAbout(sub(p.pos, Pv.pos), k, turn)[1], g = floorOf(i, p);
        if (y1 < g && y1 < p.pos[1]) share = Math.min(share, Math.max(0, (p.pos[1] - g) / (p.pos[1] - y1)));
      }
      if (share < 1e-3) continue;
      turn *= share;
    }
    out ??= points.slice() as RigPoint[];
    for (const i of [c.tip, ...c.carry]) {
      const p = out[i];
      if (!p || p.pinned) continue;
      const np = add3(Pv.pos, rotateAbout(sub(p.pos, Pv.pos), k, turn));
      const mv = sub(np, p.pos);
      out[i] = { ...p, pos: np, prev: [p.prev[0] + mv[0], p.prev[1] + mv[1], p.prev[2] + mv[2]] };
    }
  }
  return out ?? (points as RigPoint[]);
}
