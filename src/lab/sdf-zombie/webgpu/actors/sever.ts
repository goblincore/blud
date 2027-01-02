// src/lab/sdf-zombie/webgpu/actors/sever.ts
//
// Resolve limb and saw cuts, rebind the live rig, release equipment and burst swollen heads.

import type { BuildResult } from '../../build-body';
import { bindRig } from '../../rig-bind';
import { inflateHead } from '../../head-pop';
import { severLimb, severDistal, type SeverResult } from '../../sever';
import { planeSever, woundsAfterPlane } from '../../plane-sever';
import { cutAlong } from '../chainsaw/cut';
import { posedDetachedChunk } from '../../detached-pose';
import { cutLimbs, cutChains, chainOrder, jointPoint, midJointCut, JOINT_TOUGHNESS, SOLDIER_TOUGHNESS } from '../../connectivity';
import type { LimbId, Vec3 } from '../../types';
import { isSoldierFamily } from '../../motion-profile';
import type { ActorOptions } from './contract';
import type { ActorBody } from './body';
import type { ActorWounds } from './wounds';
import type { ActorReactions } from './reactions';

export function createActorSever(
  opts: ActorOptions, live: ActorBody, wounds: ActorWounds, reactions: ActorReactions,
  repose: () => BuildResult, showPose: () => void,
) {
  const soldierDamage = isSoldierFamily(opts.profile);
  const softTarget = !!opts.profile?.soft;
  /** THE POP in progress (beginHeadPop): seconds into the swell, its length, the burst's direction (world, unit or
   *  zero). Null on every frame of ordinary play. `popClock` is the swell's wobble clock (head-pop.ts inflateHead). */
  let pop: { t: number; dur: number; dir: Vec3 } | null = null;
  let popClock = 0;

  /** Re-binds after a body edit, carrying live rig points across (bones are
   *  unchanged by severing — only alive flags move). Lab-main's rebind(). */
  function rebind() {
    live.markDamage();
    const { points: keep, headFollowsRig, headFollow, trunkFollows, jawGape, tilt } = live.bound.rig;
    let next = bindRig(live.current);
    if (keep.length === next.rig.points.length) {
      next = {
        ...next,
        // jawGape carries over so a limb severed mid-swing does not shut the
        // bride's jaw for a frame (absent on every other body).
        rig: {
          ...next.rig, bodyYaw: live.bodyYaw, headFollowsRig, headFollow, trunkFollows, jawGape, tilt,
          points: keep.map(p => ({ ...p, pinned: false })),
        },
      };
    }
    live.bound = next;
  }

  function detach(limb: LimbId, r: SeverResult, vel?: Vec3) {
    if (r.chunk.prims.length === 0) return;
    const piece = posedDetachedChunk(live.current, live.posed, r.chunk, live.bodyYaw, !soldierDamage);
    live.current = r.body;
    // A soft target's gun hand goes with ANY cut on the right arm (a forearm
    // cut leaves the arm cluster alive, so missingLimbs never says so).
    if (softTarget && limb === 'armR') live.releaseProp();
    wounds.stump(limb, r.stumpWound);
    rebind();
    opts.onSever?.({
      limb,
      origin: piece.origin, prims: piece.prims, bones: piece.bones, tornAt: piece.tornAt,
      ...(vel ? { vel } : {}),
    }, r.stumpWound);
  }

  function allowArmCut(limb: LimbId, fromPrim?: number): boolean {
    if (!soldierDamage || wounds.fatal || (limb !== 'armL' && limb !== 'armR')) return true;
    const cluster = live.current.clusters.find(c => c.limb === limb)!;
    const order = chainOrder(live.current, cluster);
    if (!order.length) return false;
    let at: Vec3;
    if (fromPrim !== undefined) {
      const i = order.indexOf(fromPrim);
      if (i < 1) return false;
      at = jointPoint(live.current.prims[order[i - 1]!]!, live.current.prims[fromPrim]!);
    } else {
      const first = live.current.prims[order[0]!]!;
      const joint = order.length > 1 ? jointPoint(first, live.current.prims[order[1]!]!)
        : live.current.clusters.find(c => c.limb === 'torso')!.center;
      const distance = (p: Vec3) => Math.hypot(p[0] - joint[0], p[1] - joint[1], p[2] - joint[2]);
      at = distance(first.a) >= distance(first.b) ? first.a : first.b;
    }
    return wounds.allowArmCut(limb, at);
  }

  /** Burst the head in place instead of emitting a flying chunk. */
  function popHead(dir: Vec3) {
    const head = live.current.clusters.find(c => c.limb === 'head');
    if (!head?.alive) return;
    const r = severLimb(live.current, 'head');
    const piece = posedDetachedChunk(live.current, live.posed, r.chunk, live.bodyYaw, !soldierDamage);
    live.current = r.body;
    wounds.stump('head', r.stumpWound, true);
    rebind();
    opts.onHeadPop?.(piece, dir, r.stumpWound);
  }

  /** The pop's burst: from the FULLY swollen head (the debris is cut from it, whatever the swell's length), then
   *  what is left is posed. */
  function burstHead(dir: Vec3) {
    pop = null;
    live.posed = inflateHead(repose(), 1, popClock);
    popHead(dir);
    showPose();
  }

  function beginHeadPop(dir: Vec3, swellS: number): boolean {
    if (live.melt) return false;
    if (pop || !opts.onHeadPop || !live.current.clusters.find(c => c.limb === 'head')?.alive) return false;
    const l = Math.hypot(dir[0], dir[1], dir[2]);
    const unit: Vec3 = l > 1e-9 ? [dir[0] / l, dir[1] / l, dir[2] / l] : [0, 0, 0];
    popClock = 0;
    if (!(swellS > 0)) { burstHead(unit); return true; }
    pop = { t: 0, dur: swellS, dir: unit };
    return true;
  }

  function advanceHeadPop(dt: number): boolean {
    if (!pop) return false;
    const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
    pop.t += step;
    popClock += step;
    if (pop.t >= pop.dur) burstHead(pop.dir);
    else showPose();
    return true;
  }

  function runSeverChecks(cause: 'slug' | 'pellet' | 'other' = 'other', dir: Vec3 = [0, 0, 0]) {
    // A head the wounds have cut off asks first (opts.onDecapitate): popped, it is not detached here. While it swells
    // it holds, whatever cuts the neck again.
    const pops = (): boolean => {
      if (pop) return true;
      const swell = opts.onDecapitate?.({ weapon: cause, dir });
      return swell !== null && swell !== undefined && beginHeadPop(dir, swell);
    };
    const torsoC = live.current.clusters.find(c => c.limb === 'torso')?.center ?? [0, 1.1, 0] as Vec3;
    const injury = soldierDamage ? wounds.injury() : null;
    if (injury?.fatal) wounds.markFatal();
    const all = wounds.withBaked();
    const cuttingWounds = soldierDamage ? all.filter(w => !w.injuryIgnored) : [...all];
    // The injury rules sever an arm or leg by points, not by where the shots cut: that takes it at the
    // elbow/knee (midJointCut), the same short piece a cut there makes — the shoulder stays hard.
    const injuryCuts = (injury?.sever ?? []).map(limb => (limb === 'head' || limb === 'torso' ? null : midJointCut(live.current, limb)) ?? limb);
    const toughness = soldierDamage ? SOLDIER_TOUGHNESS : JOINT_TOUGHNESS;
    const limbCuts = cutLimbs(live.current, cuttingWounds, torsoC, 0, toughness)
      .filter(limb => (!soldierDamage || wounds.fatal || limb !== 'head') && allowArmCut(limb));
    const fullCuts = new Set([...limbCuts, ...injuryCuts.filter((c): c is LimbId => typeof c === 'string')]);
    for (const limb of fullCuts) {
      if (limb === 'head' && pops()) continue;
      detach(limb, severLimb(live.current, limb));
    }
    for (const cut of injuryCuts) {
      if (typeof cut === 'string' || fullCuts.has(cut.limb)) continue;
      detach(cut.limb, severDistal(live.current, cut));
    }
    for (const cut of cutChains(live.current, cuttingWounds, 0, toughness)) {
      if (injuryCuts.some(c => typeof c !== 'string' && c.limb === cut.limb)) continue;
      if (fullCuts.has(cut.limb) || (soldierDamage && !wounds.fatal && cut.limb === 'head') || !allowArmCut(cut.limb, cut.fromPrim)) continue;
      detach(cut.limb, severDistal(live.current, cut));
    }
    // A soft target that loses its gun arm drops the gun.
    if (softTarget && !live.propReleaseRequested && wounds.missingLimbs().armR) live.releaseProp();
    if (soldierDamage) {
      const after = wounds.injury();
      if (after.fatal) wounds.markFatal();
      if (wounds.fatal || after.downed) reactions.clearCombo();
      if (wounds.fatal || after.downed || after.missing.armR) live.releaseProp();
    }
  }

  function sawThrough(primIdx: number, point: Vec3, n: Vec3, vel: Vec3, cutEventId?: number): 'limb' | 'head' | null {
    if (live.melt || soldierDamage || softTarget) return null;
    const posedPrim = live.posed.prims[primIdx], rest = live.current.prims[primIdx];
    if (!posedPrim || !rest || rest.dead || rest.limb === 'torso') return null;
    const limb = rest.limb;
    if (!live.current.clusters.find(c => c.limb === limb)?.alive) return null;
    if (limb === 'head') {
      if (pop) return null;                        // a swelling head is the pop's to burst
      detach('head', severLimb(live.current, 'head'), vel);
      showPose();
      return 'head';
    }
    // The cut's place is read off the POSED prim (where the bar is) and made on the rest body, like every sever.
    const t = cutAlong(posedPrim.a, posedPrim.b, point, n);
    const before = live.current;
    const r = planeSever(before, { limb, primIdx, t });
    if (r.chunk.prims.length === 0) return null;
    // The wounds on the prim the cut shortened: the kept half's stay put, the far half's go with the flesh. Before
    // the detach, which stamps the stump on that prim. The objects pass through, so they keep their event ids.
    // The saw's own open cut goes whichever side its centre fell: what is left of it on the stub would be a sawn slot
    // beside the stump's crater.
    const cutPrim = r.body.prims[primIdx];
    const kept = cutPrim?.stub && !cutPrim.dead ? woundsAfterPlane(wounds.ring.all(), before, r.body, primIdx, t) : wounds.ring.all();
    wounds.ring.set(cutEventId === undefined ? kept.slice() : kept.filter(w => w.eventId !== cutEventId));
    detach(limb, r, vel);
    // Re-posed here (not left to the next step): the cut prim's posed twin must be the stub's before anything reads
    // it again, a second cut on the same stub included (posedDetachedChunk reads the span off the posed prim).
    showPose();
    return 'limb';
  }

  return {
    runSeverChecks, sawThrough, beginHeadPop, advanceHeadPop, popHead,
    headPopping: () => pop !== null,
    swellHead(body: BuildResult) {
      return pop ? inflateHead(body, Math.min(1, pop.t / pop.dur), popClock) : body;
    },
    debugSever: (limb: LimbId, at: 'full' | number = 'full') => {
      const cluster = live.current.clusters.find(c => c.limb === limb);
      if (!cluster?.alive) return false;
      if (at === 'full') detach(limb, severLimb(live.current, limb));
      else {
        const order = chainOrder(live.current, cluster);
        const fromPrim = order[Math.max(0, Math.min(at, order.length - 1))];
        if (fromPrim === undefined) return false;
        detach(limb, severDistal(live.current, { limb, fromPrim }));
      }
      wounds.refreshWounds();
      return true;
    },
  };
}

export type ActorSever = ReturnType<typeof createActorSever>;
