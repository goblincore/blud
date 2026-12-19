// src/lab/sdf-zombie/webgpu/actors/flesh.ts
//
// Manage flesh jiggle impulses, their effect on the skull and body, and the brain surface for electrical arcs.

import type { BuildResult } from '../../build-body';
import type { BoundRig } from '../../rig-bind';
import { surfaceTable } from '../../brain-arcs';
import { sdBody } from '../../validate';
import { ageJiggle, boneEndPoints, jiggleBulk, jiggleFlesh, kickJiggle, type JiggleKick } from '../../flesh-jiggle';
import type { Primitive, Vec3 } from '../../types';
import { judderLevel, type MotionFrame, type MotionState, type MotionSignals } from '../../motion';
import type { ActorOptions, ZombieActor } from './contract';

export function createActorFlesh(opts: ActorOptions) {
  /** THE FLESH JIGGLE (MotionProfile.fleshJiggle, flesh-jiggle.ts): the kicks still ringing, the skull bone's two rig
   *  points (the kit on the flesh rides them), and which prims quiver (the frame's own flesh). */
  const fleshSpec = opts.profile?.fleshJiggle;
  const fleshKicks: JiggleKick[] = [];
  const skullEnds = fleshSpec ? boneEndPoints(opts.body.bones, 'skull') : null;
  const fleshOf = (p: Primitive): boolean => p.limb === 'torso' && p.bone === 'pelvis' && !p.metal;
  /** The brain the arcs crawl over: its core prim, and its semi-axes about that core at rest (the flesh's extent). */
  const brainCore = fleshSpec ? opts.body.prims.findIndex(p => fleshOf(p) && p.core) : -1;
  const brainRadii: Vec3 = (() => {
    const c = brainCore >= 0 ? opts.body.prims[brainCore]!.a : [0, 0, 0];
    const r = [0.3, 0.3, 0.3];
    for (const p of opts.body.prims) {
      if (!fleshOf(p)) continue;
      for (let k = 0; k < 3; k++) for (const e of [p.a, p.b]) r[k] = Math.max(r[k]!, Math.abs(e[k]! - c[k]!) + p.radius * p.scale[k]! * 0.85);
    }
    return [r[0]!, r[1]!, r[2]!];
  })();
  /** The brain's measured surface (brain-arcs.ts surfaceTable), once, against the rest body (a ray that meets a
   *  leg's root first seats its arc there: the current jumps to the frame). */
  const brainSurface = brainCore >= 0 ? (() => {
    const c = opts.body.prims[brainCore]!.a;
    return surfaceTable(p => sdBody([c[0] + p[0], c[1] + p[1], c[2] + p[2]], opts.body), brainRadii);
  })() : undefined;

  function step(bound: BoundRig, f: MotionFrame, sdt: number): BoundRig {
    // THE FLESH JIGGLE's clock, and its whole-mass shove laid on the skull bone's points (pinned to the rigid frame,
    // MotionProfile.rigidFrame), so the kit on the flesh (eyes, teeth, tendrils) moves with the brain it sits on.
    // The prims themselves quiver in repose(). A corpse lets go of it.
    if (fleshSpec && fleshKicks.length) {
      if (f.collapsed) fleshKicks.length = 0;
      else {
        ageJiggle(fleshKicks, sdt, fleshSpec);
        if (skullEnds && fleshKicks.length) {
          const b = jiggleBulk(fleshKicks, fleshSpec);
          const pts = bound.rig.points.slice();
          for (const i of skullEnds) {
            const q = pts[i];
            if (q) pts[i] = { ...q, pos: [q.pos[0] + b[0], q.pos[1] + b[1], q.pos[2] + b[2]], prev: [q.prev[0] + b[0], q.prev[1] + b[1], q.prev[2] + b[2]] };
          }
          bound = { ...bound, rig: { ...bound.rig, points: pts } };
        }
      }
    }
    return bound;
  }

  return {
    step,
    deform(body: BuildResult, bound: BoundRig): BuildResult {
      return fleshSpec && fleshKicks.length
        ? jiggleFlesh(body, fleshKicks, fleshSpec, fleshOf, skullEnds ? bound.rig.points[skullEnds[1]]?.pos ?? null : null) : body;
    },
    kick(shot: NonNullable<MotionSignals['shot']>) {
      // Every landed shot kicks the flesh (a volley's pellets fold into one kick, flesh-jiggle.ts kickJiggle).
      if (fleshSpec) kickJiggle(fleshKicks, shot.woundWorld, shot.dirWorld, shot.type === 'pellet' ? 0.35 : (shot.gain ?? 1));
    },
    arcDrive(state: MotionState, posed: BuildResult, bodyYaw: number): ReturnType<ZombieActor['arcDrive']> {
      if (!fleshSpec || brainCore < 0) return null;
      const level = judderLevel(state);
      return level > 0 ? { level, centre: [...posed.prims[brainCore]!.a] as Vec3, radii: brainRadii, yaw: bodyYaw, surface: brainSurface } : null;
    },
  };
}
