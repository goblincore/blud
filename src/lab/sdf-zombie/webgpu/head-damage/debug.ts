// src/lab/sdf-zombie/webgpu/head-damage/debug.ts
//
// Read the current head, scalp and eye state for the game debug API without mutating the actor.

import type { ZombieActor } from '../game-actor';
import type { Vec3 } from '../../types';
import type { EyeSide } from '../../head-damage';
import { headAffine, type Quat } from '../../head-deform';
import { ORBIT_EYE_R, popEyeR } from '../../head-eye';
import { type HeadDamageDebug, type ActorHead, SIDES } from './contract';
import { HEAD_LEAF } from './tuning';
import { add, scale } from '../../vec';
import { orbitNow } from './eyes';

export function headDebug(a: ZombieActor, h: ActorHead): HeadDamageDebug {
  const posed = a.posed(), yaw = a.pose().yaw;
  const eyeball: Record<EyeSide, Vec3 | null> = { L: null, R: null };
  const socket: Record<EyeSide, Vec3 | null> = { L: null, R: null };
  const stalk: Record<EyeSide, Vec3[] | null> = { L: null, R: null };
  const eyeR: Record<EyeSide, number | null> = { L: null, R: null };
  let draws = 0;
  for (const side of SIDES) {
    const o = h.orbits[side];
    if (!o) continue;
    const n = orbitNow(posed.prims, o, yaw);
    socket[side] = n.at;
    if (o.inOrbit) { eyeball[side] = add(n.at, scale(n.inward, HEAD_LEAF.eyeInset)); eyeR[side] = ORBIT_EYE_R; }
    if (o.stalk) {
      eyeball[side] = [...o.stalk.p[o.stalk.p.length - 1]!] as Vec3;
      stalk[side] = o.stalk.p.map(q => [...q] as Vec3);
      eyeR[side] = popEyeR(o.popAge);
    }
    draws += (o.inOrbit ? 1 : 0) + (o.dangling ? 1 : 0) + (o.plug ? 1 : 0);
  }
  const m = h.model;
  return {
    hits: m.hits,
    flesh: { ...m.flesh },
    skull: { ...m.skull },
    eyes: { ...m.eyes },
    dead: m.dead,
    anchor: { ...m.anchor },
    squash: h.deform.s,
    flat: [...h.deform.flat],
    eyeball,
    eyeR,
    socket,
    stalk,
    draws: draws + (h.flaps?.piece ? 1 : 0),
    craters: Object.fromEntries(Object.entries(h.craters).map(([k, v]) => [k, { ...v }])),
    burst: h.burst,
    bu: h.deform.bu ? { b: h.deform.bu.b, rest: h.deform.bu.rest, axis: h.deform.bu.axis, sign: h.deform.bu.sign, splay: h.deform.bu.splay } : null,
    deform: (() => { const m = h.frame ? headAffine(h.deform, h.frame) : null; return m ? { mul: [...m.mul] as Vec3, shift: [...m.shift] as Vec3 } : null; })(),
    flaps: h.flaps?.flaps.length ?? 0,
    frame: h.frame ? { centre: [...h.frame.centre] as Vec3, quat: [...h.frame.quat] as Quat, axes: [...h.frame.axes] as Vec3 } : null,
  };
}
