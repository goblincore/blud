// src/lab/sdf-zombie/webgpu/head-damage/flaps.ts
//
// Attach scalp flaps to the crater rim, step their hinges and release the pooled piece.

import type { ZombieActor } from '../game-actor';
import type { Primitive, Vec3 } from '../../types';
import type { BuildResult } from '../../build-body';
import { woundWorldPos, worldHitToWound } from '../../damage';
import { FLAP, flapPrims, makeFlap, stepFlap } from '../../head-flap';
import { snapToSurface } from '../flail-strike';
import type { HeadDamageDeps, FlapSet, ActorHead } from './contract';
import { add, sub, scale } from '../../vec';
import { unit } from './geometry';
import { tracker, localEnds, attach } from './attachments';

export function disposeFlaps(h: ActorHead): void {
  h.flaps?.piece?.dispose();
  h.flaps = null;
}

/** Hinge `angles.length` flaps round a crater rim: hinges snapped onto the posed surface, each riding the head
 *  through a tracker pair; the piece holds every flap (one draw). */
export function attachFlaps(deps: HeadDamageDeps, a: ZombieActor, h: ActorHead, posed: BuildResult, yaw: number, field: (q: Vec3) => number,
  at: Vec3, n: Vec3, rimR: number, angles: readonly number[], kick: Vec3): void {
  disposeFlaps(h);
  if (angles.length === 0) return;
  const t1 = unit(Math.abs(n[1]) < 0.9 ? [n[2], 0, -n[0]] : [0, -n[2], n[1]]);
  const t2: Vec3 = [n[1] * t1[2] - n[2] * t1[1], n[2] * t1[0] - n[0] * t1[2], n[0] * t1[1] - n[1] * t1[0]];
  const set: FlapSet = { piece: null, hinge: [], out: [], flaps: [] };
  const hinges: Vec3[] = [];
  for (const th of angles) {
    const ring = add(at, add(scale(t1, Math.cos(th) * rimR * 0.85), scale(t2, Math.sin(th) * rimR * 0.85)));
    const p = snapToSurface(field, ring);
    const pi = worldHitToWound(posed.prims, p, 0.01, 'blast', yaw).primIdx;
    set.hinge.push(tracker(posed.prims, pi, p, yaw));
    set.out.push(tracker(posed.prims, pi, add(p, scale(n, 0.02)), yaw));
    hinges.push(p);
  }
  const c = scale(hinges.reduce((m, p) => add(m, p), [0, 0, 0] as Vec3), 1 / hinges.length);
  const prims: Primitive[] = [];
  hinges.forEach((p, i) => {
    const rest = unit(add(scale(n, 0.7), scale(unit(sub(p, c)), 0.7)));
    const f = makeFlap(p, rest, kick, FLAP.kickSpeed);
    set.flaps.push(f);
    prims.push(...flapPrims(f, scale(n, -1)));
  });
  set.piece = attach(deps, a, prims, c);
  h.flaps = set;
}

/** Per frame: hinges and outward normals re-read from the posed head, each flap stepped, one piece updated. */
export function stepFlaps(h: ActorHead, posed: BuildResult, yaw: number, dt: number): void {
  const f = h.flaps;
  if (!f) return;
  const hinges = f.hinge.map(w => woundWorldPos(posed.prims, w, yaw));
  const outs = f.out.map((w, i) => unit(sub(woundWorldPos(posed.prims, w, yaw), hinges[i]!)));
  const c = scale(hinges.reduce((m, p) => add(m, p), [0, 0, 0] as Vec3), 1 / hinges.length);
  const prims: Primitive[] = [];
  f.flaps = f.flaps.map((s, i) => {
    const rest = unit(add(scale(outs[i]!, 0.7), scale(unit(sub(hinges[i]!, c)), 0.7)));
    const ns = stepFlap(s, hinges[i]!, rest, dt);
    prims.push(...flapPrims(ns, scale(outs[i]!, -1)));
    return ns;
  });
  f.piece?.update(c, localEnds(prims, c));
}
