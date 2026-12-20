// src/lab/sdf-zombie/webgpu/chainsaw/combat.ts
//
// Resolve chainsaw contact, timed reactions, blood, limb and head cuts and torso separation.

import { rotateYaw } from '../../gait';
import { torsoSliceProgress, touchesTorso } from '../../saw-slice';
import type { Vec3 } from '../../types';
import { add, dot as dot3, lerp } from '../../vec';
import type { ZombieActor } from '../game-actor';
import type { GameContext } from '../game-context';
import { createSawBite } from './bite';
import { makeSawBlood, setBloodLevel, soakBlood, stepBlood } from './blood';
import { SAW, levelChain, levelNormal, type SawContact } from './contact';
import type { ChainsawDebug, ChainsawDeps } from './contract';
import {
  SAW_CUT, SAW_THROUGH, aboveNeck, biteSeg, fleshDue, nearThrough, throughBuild, throughDue, throughThickness,
} from './cut';
import { boneResponse } from './drift';
import type { SawSliceDebug, sliceZombie } from './slice';
import type { spraySawSlice } from './spray';

// Only the harness connects torso release to the mesh and particle systems.
export function createSawCombat(ctx: GameContext, deps: ChainsawDeps, options: {
  pullEnabled: boolean;
  sliceEnabled: boolean;
  sliceZombie: typeof sliceZombie;
  spraySawSlice: typeof spraySawSlice;
}) {
  const active = createSawBite(ctx, deps, options.pullEnabled, options.sliceEnabled);
  const { cut, grind, endBite, actorOf } = active;
  /** Blood on the bar and chain (blood.ts): soaks while a cut is on the ring (beat), dries every tick. */
  const blood = makeSawBlood();
  let bites = 0, fleshThrown = 0;
  let contact: SawContact | null = null;
  let throughs = 0, wentThrough = false;
  let lastThrough: ChainsawDebug['lastThrough'] = null;
  let readSlice: (() => SawSliceDebug) | null = null;
  /** The bite in progress: its actor, and the seconds since the bar last touched THAT actor (SAW.biteGrace). */
  let biteActor = -1, sinceContact = Infinity;
  /** setFlesh: the flesh throws are on (a measurement seam turns them off). */
  let fleshOn = true;

  /** The flesh under the bar on the open cut's prim (cut.ts throughThickness, on the posed body). */
  function measure(a: ZombieActor, c: SawContact): number {
    const primIdx = cut.targetPrim >= 0 ? cut.targetPrim : cut.wound!.primIdx;
    if (deps.thickness) return deps.thickness(a, primIdx, c.point, c.bar);
    return throughThickness(a.posed(), primIdx, c.point, c.bar);
  }
  /** The open cut goes through: the body comes apart there, the bite ends and the saw kicks (the next stepSaw).
   *  Null, and the cut is not asked again, when the body refuses. */
  function goThrough(a: ZombieActor, c: SawContact): 'limb' | 'head' | 'split' | null {
    const vel: Vec3 = [c.chain[0] * SAW_THROUGH.push, c.chain[1] * SAW_THROUGH.push + SAW_THROUGH.lift, c.chain[2] * SAW_THROUGH.push];
    const idx = cut.targetPrim >= 0 ? cut.targetPrim : cut.wound!.primIdx;
    const prims = a.posed().prims;
    const skull = prims[idx]?.limb === 'head' && aboveNeck(prims, c.point, cut.normal);
    const split = skull && a.characterName() === 'zombie' && !a.headPopping() ? ctx.weapon.headSplit : null;
    const widening = skull && split?.isOpen(a);
    const faces = skull && split
      ? (widening ? split.widen(a, 1, 0.14) : split.open(a, cut.normal, c.point, 1)) : null;
    // A head that cannot open (damaged, tearing, unsupported) keeps its sawn
    // wound. A hit on its forehead must never detach the whole head.
    const result = skull ? (faces ? 'split' : null) : a.sawThrough?.(idx, c.point, cut.normal, vel, cut.eventId) ?? null;
    if (!result) { cut.refusedCut = cut.eventId; cut.thick = SAW_THROUGH.maxThick; cut.near = 0; return null; }
    throughs++; lastThrough = result; wentThrough = true;
    ctx.telemetry.telemetry.event('saw-through', { actor: a.id, result });
    // The cut is settled as the RING now holds it: a limb's sever took it off the ring (the stump is its wound now);
    // a head's left it on the neck. The wound as last written here knows neither.
    const open = cut.wound!;
    open.live = false;
    const kept = a.wounds().find(w => w.eventId === cut.eventId);
    if (kept) cut.wound = kept; else cut.eventId = -1;
    endBite();
    biteActor = -1;                                // the next contact is a new bite
    if (result === 'head' || result === 'split') {
      // Only the first opening supplies fresh wounds. Widening reuses the two ring entries.
      a.blast({ wounds: faces && !widening ? [...faces] : [], meterCredit: 1,
        impulse: { at: c.point, vel: c.chain }, reaction: 'blast', forceCollapse: true });
      for (const w of faces ?? []) deps.bleed(a, w, c.point, c.chain);
    }
    return result;
  }
  /** The body on the bar (SAW_CUT.beatSec): flinch, shake, hold, meter; the open cut's bleed (SAW_CUT.goutSec); and,
   *  on the beat, whether the cut goes through (cut.ts throughDue). */
  function beat(a: ZombieActor, c: SawContact, dt: number): void {
    cut.biteSec += dt; cut.sinceBeat += dt;
    const onBeat = cut.sinceBeat >= SAW_CUT.beatSec;
    const open = cut.wound !== null && cut.eventId >= 0;
    // The flesh is measured on the beat; how near through the cut is follows its depth every tick.
    if (onBeat && open && cut.eventId !== cut.refusedCut) cut.thick = measure(a, c);
    // Torso sections take longer than a limb. Build the shake and spray over their own last stretch.
    const progress = cut.stroke && open && cut.bite
      ? torsoSliceProgress(cut.bite.depth, cut.biteSec, Math.abs(dot3(c.normal, levelNormal(c.bar))), cut.stroke.travel) : 0;
    // Release on the crossing tick, before recoil can separate the teeth.
    // If the plane misses the posed torso, retry only at the normal beat rate.
    const reached = progress >= 1 && cut.near < 1;
    cut.near = cut.stroke ? throughBuild(progress) : open && cut.bite ? nearThrough(cut.bite.depth, cut.thick, cut.biteSec) : 0;
    if (onBeat) {
      // A tick that spans several beats is ONE blast with the credit of them all (not a beat a tick until caught up).
      const n = Math.floor(cut.sinceBeat / SAW_CUT.beatSec);
      cut.sinceBeat -= n * SAW_CUT.beatSec;
      const heavy = !cut.heavyDone && cut.biteSec >= SAW_CUT.heavySec;
      if (heavy) cut.heavyDone = true;
      // The initial short bite's flinch keeps the neutral level response: tracking a moving target can tilt the
      // blade before contact and otherwise make its first flinch escape the bar. Once a drag is established,
      // reactions follow the cut; physical judder, blood and torn flesh always use the actual chain direction.
      const reactionDirection = cut.bite && !cut.bite.along ? levelChain(c.bar) : c.chain;
      a.blast({
        wounds: [], meterCredit: n * SAW_CUT.meterPerSec * SAW_CUT.beatSec,
        impulse: { at: c.point, vel: reactionDirection },
        reaction: heavy ? 'blast' : 'flinch',
        ...(heavy ? { gain: SAW_CUT.heavyGain } : {}),
      });
      // The judder builds over the last stretch before through.
      const k = SAW_CUT.judderM * (1 + (SAW_THROUGH.judderGain - 1) * cut.near) * cut.beatSign;
      a.rigImpulse(c.point, [c.chain[0] * k, c.chain[1] * k, c.chain[2] * k]);
      cut.beatSign = -cut.beatSign;
      a.sawHold?.();
    }
    // The gout's clock runs only while a cut is on the ring.
    if (!cut.bleedKey || cut.eventId < 0) return;
    soakBlood(blood, dt);
    // And so does the spray: the gout's clock runs faster.
    cut.sinceGout += dt * (1 + (SAW_THROUGH.sprayGain - 1) * cut.near);
    if (cut.sinceGout >= SAW_CUT.goutSec) {
      cut.sinceGout %= SAW_CUT.goutSec;
      deps.bleed(a, cut.bleedKey, c.point, c.chain);
    }
    // Flesh off the cut, on its own clock (armed in writeCut when the cut is stamped).
    if (deps.flesh) {
      const due = fleshDue(cut.sinceFlesh, dt);
      cut.sinceFlesh = due.since;
      for (let i = 0; fleshOn && i < due.n; i++) { deps.flesh(a, cut.bleedKey, c.point, c.chain); fleshThrown++; }
    }
    // Last: a through ends the bite.
    if ((onBeat || reached) && cut.wound && cut.bite) {
      if (cut.stroke) {
        if (progress < 1) return;
        // The body can recoil across the bar while the kerf stays on its original line.
        // Transform that line with the actor so the release passes through the actual wound.
        const { pos, yaw } = a.pose();
        const seg = biteSeg(cut.bite);
        let center = add(pos, rotateYaw(lerp(seg.a, seg.b, 0.5), yaw));
        const normal = rotateYaw(seg.normal, yaw);
        let result = options.sliceZombie(ctx, a, center, normal, c.bar, c.chain);
        // The open slot follows body yaw but a flinching chest bends on its own.
        // If the old line misses, the same plane through the current contact
        // must still cross a substantial amount of flesh on both sides.
        if (!result && touchesTorso(a.posed().prims, c.point)) {
          center = c.point;
          result = options.sliceZombie(ctx, a, center, normal, c.bar, c.chain);
        }
        if (!result) return;
        fleshThrown += options.spraySawSlice(ctx, a, center, normal, c.bar, fleshOn && !!deps.flesh);
        readSlice = result;
        throughs++; lastThrough = 'torso'; wentThrough = true;
        ctx.telemetry.telemetry.event('saw-through', { actor: a.id, result: 'torso' });
        endBite();
        biteActor = -1;
        contact = null;
      } else if (throughDue(cut.bite.depth, cut.thick, cut.biteSec)) goThrough(a, c);
    }
  }

  function step(next: SawContact | null, kicked: boolean, dt: number, steer: Vec3): boolean {
    // The contact the bite grinds: its own body's, or ANOTHER body's only once its own has been out of contact for
    // longer than SAW.biteGrace. Until then the other body's contact is not ground (no stamp, no beat): a bar on
    // the seam between two bodies would otherwise end and open a bite, and stamp a cut, every tick.
    const mine = next !== null && (biteActor < 0 || next.actorId === biteActor);
    // Nothing is ground while the saw is kicked back from a cut that went through (pose.ts throughSec): the bar
    // is still on the stub, and a bite opened there at once would be through it again half a second later.
    const ground = !kicked && next !== null && (mine || sinceContact + dt > SAW.biteGrace) ? next : null;
    sinceContact = ground ? 0 : sinceContact + dt;
    if (ground && ground.actorId !== biteActor) {
      biteActor = ground.actorId;
      bites++;
      ctx.telemetry.telemetry.event('saw-bite', { actor: ground.actorId });
    } else if (!next && sinceContact > SAW.biteGrace) {
      biteActor = -1;
    }
    contact = next;
    const a = ground ? actorOf(ground.actorId) : undefined;
    if (a && ground) { if (grind(a, ground, dt, steer)) beat(a, ground, dt); }
    else if (cut.bite && (ground || sinceContact > SAW.biteGrace)) endBite();   // another body's contact with no actor, or the grace ran out
    const kick = wentThrough;
    wentThrough = false;
    stepBlood(blood, dt);
    cut.bone = boneResponse(ground && cut.boneAt !== null ? cut.biteSec - cut.boneAt : null);
    return kick;
  }

  return {
    step, endBite, trackPress: active.trackPress, stamp: active.stamp,
    get contact() { return contact; },
    get actorId() { return cut.bite?.actorId; },
    get normal() { return cut.bite ? cut.normal : null; },
    get bone() { return cut.bone; },
    get blood() { return blood.level; },
    get age() { return cut.biteSec; },
    get near() { return cut.near; },
    get smallTarget() { return cut.targetPrim >= 0; },
    pull(strength: number) {
      if (!cut.bite || !contact || contact.actorId !== cut.bite.actorId) return 0;
      // The pull moves feet on the floor. Counting the vertical drop would keep pushing
      // an already staggered zombie away when looking down into the belly.
      const gap = contact.dist * Math.hypot(contact.bar[0], contact.bar[2]);
      return gap > SAW_CUT.pullStop ? SAW_CUT.pull * strength : 0;
    },
    through(actorId: number) {
      const a = actorOf(actorId);
      if (!a || !cut.bite || cut.bite.actorId !== actorId || !cut.wound || cut.eventId < 0 || !contact || contact.actorId !== actorId) return null;
      return goThrough(a, contact);
    },
    setBlood(level: number) { setBloodLevel(blood, level); },
    setFlesh(on: boolean) { fleshOn = on; },
    debug() {
      return {
        contact, bites, cut: active.debug(), cutsTotal: active.cutsTotal, biteSec: cut.biteSec, blood: blood.level,
        fleshThrown, thick: cut.thick, near: cut.near, throughs, lastThrough, slice: readSlice?.() ?? null,
      };
    },
  };
}
