// src/lab/sdf-zombie/webgpu/chainsaw/bite.ts
//
// Grow one body-local bite, manage its wound identity and latch bone contact and torso steering.

import type { BuildResult } from '../../build-body';
import { stampCut, unwarpCutSeg, type CutSeg } from '../../cut-wound';
import type { Wound } from '../../damage';
import { rotateYaw } from '../../gait';
import { sawHitsBone } from '../../saw-bone';
import type { Vec3 } from '../../types';
import { add, dot as dot3, scale, sub } from '../../vec';
import type { ZombieActor } from '../game-actor';
import type { GameContext } from '../game-context';
import { levelChain, levelNormal, type SawContact } from './contact';
import type { ChainsawDebug, ChainsawDeps } from './contract';
import {
  SAW_CALIBRE, SAW_CUT, SAW_FLESH, SAW_THROUGH, biteSeg, growBite, openBite,
  torsoDrag, type TorsoStroke, type SawBite, type SawSample,
} from './cut';
import { biteDrive, FREE_CHAIN } from './drift';

export function createSawBite(ctx: GameContext, deps: ChainsawDeps, pullEnabled: boolean, sliceEnabled: boolean) {
  // The beat reads these values after each grind. A continuous bite can span
  // several wound slots, but only one slot is live at a time.
  const cut = {
    bite: null as SawBite | null,
    wound: null as Wound | null, eventId: -1,
    normal: [0, 1, 0] as Vec3,
    // A moving target's chin or elbow can become the nearest skin on one rewrite.
    // Keep a torso bite through all the short wound segments of that same drag.
    // Letting go or straying ends the bite. The final plane must still cross the torso.
    stroke: null as TorsoStroke | null,
    // A wound is drawn at the slot midpoint. Its nearest skin can move to another
    // limb while the teeth still have purchase on the original arm or leg.
    targetPrim: -1,
    /** The open cut's identity for blood: the wound object it was stamped as, handed to deps.bleed for every gout of
     *  that cut. bleed-registry.ts keeps one emitter a wound OBJECT (and game-bleed's stream ids are keyed by it), so
     *  the wound as rewritten, a new object each time, would add an emitter a gout and evict the body's other wounds'. */
    bleedKey: null as Wound | null,
    boneAt: null as number | null, bone: FREE_CHAIN,
    biteSec: 0, sinceBeat: 0, sinceGout: 0, beatSign: 1, heavyDone: false,
    sinceFlesh: 0,
    thick: 0, near: 0, refusedCut: -1,
  };
  let pressAim: Vec3 | null = null;
  let biteCuts = 0, cutsTotal = 0, sinceRegrow = 0;
  /** The bite's end order (writeCut): true when the segment's ends are swapped so +along is the chain's way; null
   *  until the bite's first write. `swapLatched`: whether it was decided for the latched drag or the level slot. */
  let swapEnds: boolean | null = null, swapLatched = false;
  const actorOf = (id: number): ZombieActor | undefined => ctx.world.actors.find(x => x.id === id);

  function clearSlot() {
    cut.wound = null; cut.eventId = -1; cut.bleedKey = null; cut.targetPrim = -1;
    cut.thick = 0; cut.near = 0; cut.refusedCut = -1;
  }

  /** The open cut is done growing: its wound is no longer live (the ring may evict it like any cut). The flag comes
   *  off the wound object itself whether or not the body is still in the world (a body that left mid-bite would keep
   *  a live wound, and its wall would flutter for good); the ring's copy is rewritten only when there is a ring. */
  function settleCut(a: ZombieActor | undefined): void {
    const open = cut.wound;
    if (open) open.live = false;
    if (a && open && cut.eventId >= 0) a.regrowWound?.(cut.eventId, { ...open, live: false });
    clearSlot();
  }
  function endBite(): void {
    if (cut.bite) settleCut(actorOf(cut.bite.actorId));
    cut.bite = null; cut.stroke = null; biteCuts = 0; sinceRegrow = 0; swapEnds = null; swapLatched = false;
    cut.boneAt = null; cut.bone = FREE_CHAIN;
    cut.biteSec = 0; cut.sinceBeat = 0; cut.sinceGout = 0; cut.beatSign = 1; cut.heavyDone = false;
  }
  /** Stamp the open cut from the bite, or rewrite it in place. World space at the body's CURRENT pose. */
  function writeCut(a: ZombieActor, c: SawContact, posed: BuildResult, steer: Vec3, bodyAim: Vec3): void {
    const { pos, yaw } = a.pose();
    const s = biteSeg(cut.bite!);
    const toWorld = (p: Vec3): Vec3 => { const r = rotateYaw(p, yaw); return [pos[0] + r[0], pos[1] + r[1], pos[2] + r[2]]; };
    const seg: CutSeg = { a: toWorld(s.a), b: toWorld(s.b), view: rotateYaw(s.view, yaw) };
    cut.normal = rotateYaw(s.normal, yaw);
    // The walls' taller end is the +along end (march/saw-walls.ts throwBias): make that the end the chain runs to.
    // Decided ONCE for the bite's level slot and once more when its drag latches, then kept. The chain is taken from
    // THIS segment's plane (across the bar in it: what the next tick's contact will report), not from c.chain: the
    // contact was traced with the plane of the previous write, so on the write that latches a drag across the level
    // slot c.chain is square to the new segment and the dot's sign is noise (one write with the ends swapped: the
    // throw end and the cut's jag mirrored for a thirtieth of a second). Kept afterwards because the plane's normal
    // can change side as the bar wanders (cut.ts planeNormal on a near-vertical plane), and a wall must not.
    const latched = cut.bite!.along !== null;
    if (swapEnds === null || latched !== swapLatched) {
      const along: Vec3 = [seg.b[0] - seg.a[0], seg.b[1] - seg.a[1], seg.b[2] - seg.a[2]];
      const v = seg.view, n = cut.normal;
      const chain: Vec3 = [v[1] * n[2] - v[2] * n[1], v[2] * n[0] - v[0] * n[2], v[0] * n[1] - v[1] * n[0]];
      swapEnds = along[0] * chain[0] + along[1] * chain[1] + along[2] * chain[2] < 0;
      swapLatched = latched;
    }
    const ordered: CutSeg = swapEnds ? { a: seg.b, b: seg.a, view: seg.view } : seg;
    const u = unwarpCutSeg(posed, ordered);
    const w = stampCut(posed.prims, u.seg, { ...SAW_CALIBRE, depth: s.depth }, yaw, u.field);
    w.live = true;
    w.sawn = true;
    if (cut.eventId >= 0 && a.regrowWound?.(cut.eventId, w)) { cut.wound = w; return; }
    // Not on the ring (a fresh cut, or the ring lost it): stamp, inside the bite's cap.
    clearSlot();
    if (biteCuts >= SAW_CUT.cutsPerBite) return;
    a.blast({ wounds: [w], meterCredit: 0, impulse: null, reaction: 'none' });
    if (w.eventId === undefined) return;   // the body took nothing (it is melting): no cut to count, bleed or report
    cut.wound = w; cut.eventId = w.eventId; cut.bleedKey = w;
    const limb = posed.prims[w.primIdx]?.limb;
    if (!cut.stroke && limb === 'torso' && sliceEnabled && a.characterName() === 'zombie' && ctx.render.segMeshCache) {
      cut.stroke = { aim: steer, point: bodyAim, range: c.dist, travel: 0 };
      // Pitch changes on approach are usually sighting down at the chest.
      // Keep a pre-rolled diagonal if there was lateral input on the way in.
      if (!pressAim || Math.abs(dot3(pressAim, levelChain(steer))) < 0.025) {
        cut.bite!.initialNormal = undefined;
        cut.normal = levelNormal(c.bar);
      }
    }
    if (!cut.stroke && limb && limb !== 'torso') cut.targetPrim = w.primIdx;
    biteCuts++; cutsTotal++; cut.sinceGout = 0;
    cut.sinceFlesh = SAW_FLESH.everySec - SAW_FLESH.firstSec;
    deps.bleed(a, w, c.point, c.chain);
    ctx.telemetry.telemetry.event('saw-cut', { actor: a.id, cuts: biteCuts });
  }
  /** False when the bar strayed off the open cut: the bite is over, and the next tick's contact opens a new one. */
  function grind(a: ZombieActor, c: SawContact, dt: number, steer: Vec3): boolean {
    const { pos, yaw } = a.pose();
    const bodyAim = rotateYaw(add(sub(c.point, pos), scale(sub(steer, c.bar), c.dist)), -yaw);
    const sample: SawSample = {
      point: rotateYaw([c.point[0] - pos[0], c.point[1] - pos[1], c.point[2] - pos[2]], -yaw),
      bar: rotateYaw(c.bar, -yaw),
      normal: rotateYaw(c.normal, -yaw),
      steer: bodyAim,
    };
    let fresh = false;
    if (!cut.bite || cut.bite.actorId !== a.id) { endBite(); cut.bite = openBite(a.id, sample); fresh = true; }
    else {
      const rate = cut.targetPrim >= 0 ? SAW_THROUGH.depthRate : SAW_CUT.depthRate;
      const motion = cut.stroke && torsoDrag(cut.stroke, steer, sample);
      if (motion && cut.stroke) cut.stroke.travel = motion.travel;
      const g = growBite(cut.bite, sample, dt, rate * biteDrive(cut.bone), motion?.drag);
      if (g.strayed) { endBite(); return false; }
      if (g.closed) { settleCut(a); fresh = true; }
      cut.bite = g.bite;
    }
    sinceRegrow += dt;
    if (fresh || sinceRegrow >= SAW_CUT.regrowSec) {
      sinceRegrow = 0;
      const posed = a.posed();
      writeCut(a, c, posed, steer, bodyAim);
      // Latch once per continuous bite. Rewriting the slot or grazing the
      // same rib for several ticks must not keep stalling the motor.
      if (pullEnabled && cut.boneAt === null && cut.wound &&
          sawHitsBone(posed, cut.targetPrim >= 0 ? cut.targetPrim : cut.wound.primIdx, c.point, c.bar, c.chain, cut.bite.depth)) {
        cut.boneAt = cut.biteSec;
      }
    }
    return true;
  }

  function debug(): ChainsawDebug['cut'] {
    if (!cut.bite) return null;
    const s = biteSeg(cut.bite);
    return {
      actorId: cut.bite.actorId, eventId: cut.eventId, depth: s.depth,
      len: Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1], s.b[2] - s.a[2]), normal: cut.normal, cuts: biteCuts,
    };
  }

  return {
    cut, grind, endBite, debug, actorOf,
    get cutsTotal() { return cutsTotal; },
    trackPress(held: boolean, steer: Vec3) { pressAim = held ? pressAim ?? steer : null; },
    stamp(actorId: number, a: Vec3, b: Vec3, view: Vec3, depth = 0.08) {
      const actor = actorOf(actorId);
      if (!actor) return 0;
      const posed = actor.posed();
      const u = unwarpCutSeg(posed, { a, b, view });
      const w = stampCut(posed.prims, u.seg, { ...SAW_CALIBRE, depth }, actor.pose().yaw, u.field);
      w.sawn = true;
      actor.blast({ wounds: [w], meterCredit: 0, impulse: null, reaction: 'flinch' });
      cutsTotal++;
      deps.bleed(actor, w, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], view);
      return 1;
    },
  };
}
