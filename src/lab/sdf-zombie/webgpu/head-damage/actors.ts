// src/lab/sdf-zombie/webgpu/head-damage/actors.ts
//
// Create actor-specific damage state and capture the rigid frame before applying deformation.

import type { ZombieActor } from '../game-actor';
import type { Vec3 } from '../../types';
import type { BuildResult } from '../../build-body';
import { makeHeadDamage } from '../../head-damage';
import { deformHead, headAffine, headAffineMatrix, makeHeadDeform, type HeadFrame } from '../../head-deform';
import { mulberry32 } from '../../melt-bones';
import { FLESH_BITS, fleshBitCount, fleshBits, fleshBitsOn, fleshRand, swingBlow } from '../../flesh-bits';
import type { HeadHitFeel, HeadDamageDeps, ActorHead } from './contract';
import { frameOf } from './geometry';

/** A per-actor seed from its id (plan Task 17: seed = actor id), mixed so ids 1, 2, 3 are unrelated streams. */
function actorRand(id: number): () => number {
  let h = (Math.imul(id | 0, 0x9e3779b1) ^ 0x5bd1e995) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b) >>> 0;
  return mulberry32(h);
}

export function createHeadActors(deps: HeadDamageDeps) {
  const heads = new Map<ZombieActor, ActorHead>();
  /** The actor's head state, created (with its deform hook) on first use. */
  function headOf(a: ZombieActor): ActorHead {
    let h = heads.get(a);
    if (!h) {
      h = { model: makeHeadDamage(), deform: makeHeadDeform(), orbits: {}, rand: actorRand(a.id), craters: {}, frame: null, affine: null, flaps: null, burst: null };
      heads.set(a, h);
      const st = h;
      // Measured on the pose it is handed (fresh from applyRig), so the frame is the un-deformed head's.
      a.setHeadDeform(p => {
        const f = frameOf(deps, a, p);
        st.frame = f;
        const m = f ? headAffine(st.deform, f) : null;
        st.affine = m ? headAffineMatrix(m) : null;
        return f ? deformHead(p, st.deform, f) : p;
      });
    }
    return h;
  }

  function currentFrame(a: ZombieActor, posed: BuildResult): HeadFrame | null {
    return heads.get(a)?.frame ?? frameOf(deps, a, posed);
  }

  /** Per-actor flesh-bit streams (flesh-bits.ts fleshRand; never the head model's own jitter stream). */
  const fleshStreams = new WeakMap<ZombieActor, () => number>();
  /** FLYING FLESH (v1.5b, flesh-bits.ts): every head hit throws FLESH_BITS.head bits at headScale off the hit. */
  function throwFlesh(a: ZombieActor, point: Vec3, dir: Vec3, normal: Vec3, feel: HeadHitFeel): void {
    if (!fleshBitsOn()) return;
    let fr = fleshStreams.get(a);
    if (!fr) { fr = fleshRand(a.id * 2 + 1); fleshStreams.set(a, fr); }
    deps.gore(a, fleshBits(point, swingBlow(dir, feel.side ?? 'R'), normal, fleshBitCount('head', feel.side ?? 'R', fr), fr, FLESH_BITS.headScale));
  }

  return { heads, headOf, currentFrame, throwFlesh };
}

export type HeadActors = ReturnType<typeof createHeadActors>;
