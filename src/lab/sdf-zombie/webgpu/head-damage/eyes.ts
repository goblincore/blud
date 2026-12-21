// src/lab/sdf-zombie/webgpu/head-damage/eyes.ts
//
// Attach and animate exposed eyes, then release the stalk and replace it with a plug.

import type { ZombieActor } from '../game-actor';
import type { Primitive, Vec3 } from '../../types';
import type { BuildResult } from '../../build-body';
import { eyeballPrims, prim, type GorePiece } from '../../head-pop';
import { woundWorldPos } from '../../damage';
import type { EyeSide } from '../../head-damage';
import { rotate } from '../../head-deform';
import {
  EYE_FLY, EYE_STALK, ORBIT_EYE_R, eyeFlyLaunch, popEyeR, stalkPrims, stepStalk, type StalkState,
} from '../../head-eye';
import { rngStreams } from '../rng';
import { type HeadDamageDeps, type Orbit, type ActorHead, SIDES } from './contract';
import { HEAD_LEAF } from './tuning';
import { add, sub, scale } from '../../vec';
import { unit, frameOf } from './geometry';
import { localEnds, attach } from './attachments';

// DRAWS PER EYE (each attached piece is one pooled chunk view = one draw): painted 0, in-orbit 1, dangling 1
// (stalk + eyeball + plug in ONE piece), gone 1 (the plug alone). The alternative — a plug piece of its own
// from the pop on — costs 2 while the eye dangles, so the plug rides in the dangling piece and is re-attached
// alone at the snap (the piece's prim count must stay constant, which is why the snap re-attaches).
//
// THE PIECES RIDE THE HEAD through trackers: Wound records (never pushed on the ring) stamped on the orbit
// crater's prim at the orbit surface point, 1 cm behind it (−forward) and 2 cm in front of it; woundWorldPos re-reads
// them every frame, so the eye and the plug follow the posed, wobbling, dented, collapsing head, and the
// head's forward is read from the same prim.

/** The orbit's live points: the surface point, the inward unit and the head forward (world). */
export function orbitNow(prims: Primitive[], o: Orbit, yaw: number): { at: Vec3; inward: Vec3; fwd: Vec3 } {
  const at = woundWorldPos(prims, o.at, yaw);
  return {
    at,
    inward: unit(sub(woundWorldPos(prims, o.inner, yaw), at)),
    fwd: unit(sub(woundWorldPos(prims, o.front, yaw), at)),
  };
}

const plugPrim = (at: Vec3, inward: Vec3): Primitive => {
  const c = add(at, scale(inward, HEAD_LEAF.plug.inset));
  return prim(c, c, HEAD_LEAF.plug.r, HEAD_LEAF.plug.color, { gloss: 0, blendK: 0.0005 });
};
export const inOrbitPrims = (n: { at: Vec3; inward: Vec3; fwd: Vec3 }): Primitive[] =>
  eyeballPrims(add(n.at, scale(n.inward, HEAD_LEAF.eyeInset)), n.fwd, HEAD_LEAF.iris, false, ORBIT_EYE_R);
export const danglingPrims = (s: StalkState, n: { at: Vec3; inward: Vec3; fwd: Vec3 }, eyeR: number): Primitive[] =>
  [...stalkPrims(s, HEAD_LEAF.iris, n.fwd, eyeR), plugPrim(n.at, n.inward)];

export function disposeEyes(h: ActorHead): void {
  for (const side of SIDES) {
    const orbit = h.orbits[side];
    if (orbit) disposeOrbit(orbit);
  }
  h.orbits = {};
}

function disposeOrbit(o: Orbit): void {
  o.inOrbit?.dispose(); o.dangling?.dispose(); o.plug?.dispose();
  o.inOrbit = o.dangling = o.plug = null;
  o.stalk = null;
}

/** The dangling eye flies off: the stalk's free half and the eyeball become one gib; the plug stays. */
export function snapEye(deps: HeadDamageDeps, a: ZombieActor, h: ActorHead, side: EyeSide, dir: Vec3): void {
  const o = h.orbits[side];
  if (!o || !o.stalk) return;
  const posed = a.posed(), yaw = a.pose().yaw;
  const n = orbitNow(posed.prims, o, yaw);
  const s = o.stalk;
  o.dangling?.dispose();
  o.dangling = null;
  o.stalk = null;
  const all = stalkPrims(s, HEAD_LEAF.iris, n.fwd, popEyeR(o.popAge));
  const caps = EYE_STALK.nodes - 1;
  // Capsules from the rope's middle on, then the eyeball (stalkPrims' order: caps, then the eye).
  const prims = [...all.slice(Math.floor(caps / 2), caps), ...all.slice(caps)];
  const last = s.p[s.p.length - 1]!;
  // THE COMIC FLIGHT (head-eye EYE_FLY): up in an arc, out along the blow and the face, away to the eye's own
  // side, spinning, and rubber-ball bouncy off the floor and the walls. The eye's side of the head is the head
  // frame's local x ('L' = hs.x < 0, the face sheet's image-left eye).
  const frame = h.frame ?? frameOf(deps, a, posed);
  const sgn = side === 'L' ? -1 : 1;
  // No frame (no head prims): up × forward is the head's local +x.
  const outward: Vec3 = frame ? rotate(frame.quat, [sgn, 0, 0]) : [n.fwd[2] * sgn, 0, -n.fwd[0] * sgn];
  const l = eyeFlyLaunch(dir, n.fwd, outward, rngStreams.misc);
  const piece: GorePiece = {
    // 'torso', not 'head': a head chunk wears the face projection (boot.attachPiece's rule).
    limb: 'torso', origin: [last[0], last[1], last[2]], prims, kind: 'gob', tornAt: [], bones: [],
    vel: l.vel, angVel: l.angVel,
    restitution: EYE_FLY.restitution, wallRestitution: EYE_FLY.restitution, tag: 'eye',
  };
  deps.gore(a, [piece]);
  // The dark hole stays: the plug alone, re-attached (the dangling piece's prim count is fixed).
  o.plug = attach(deps, a, [plugPrim(n.at, n.inward)], n.at);
}

export function stepEyes(h: ActorHead, posed: BuildResult, yaw: number, dt: number): void {
  for (const side of SIDES) {
    const o = h.orbits[side];
    if (!o) continue;
    const n = orbitNow(posed.prims, o, yaw);
    if (o.inOrbit) o.inOrbit.update(n.at, localEnds(inOrbitPrims(n), n.at));
    if (o.stalk) {
      // The socket rides the posed (wobbling, dented) head.
      o.stalk = stepStalk(o.stalk, n.at, dt);
      o.popAge += Number.isFinite(dt) && dt > 0 ? dt : 0;
      o.dangling?.update(n.at, localEnds(danglingPrims(o.stalk, n, popEyeR(o.popAge)), n.at, o.danglingR0));
    }
    if (o.plug) o.plug.update(n.at, localEnds([plugPrim(n.at, n.inward)], n.at));
  }
}
