// src/lab/sdf-zombie/webgpu/actors/hits.ts
//
// Resolve gunfire and explosions, including pellet batches, armor absorption, collapse credit and sever checks.

import { toughnessFor } from '../../collapse';
import { splashCrowns } from '../crown-rule';
import { impulseAt } from '../../rig-bind';
import { CORPSE_SHOVE } from '../../death-fall';
import { RIP_ON } from '../march/rip-walls';
import { unwarpHit, woundWorldPos, worldDirToWoundLocal, clothDecal, wetLipWound, type ShotProvenance, type Wound, type WoundType } from '../../damage';
import { burstTuning } from '../../head-burst';
import { GUN_WET_LIP, gunWetLipFor } from '../../torn-lips';
import type { Vec3 } from '../../types';
import {
  woundFromPellet, woundFromSlug, woundFromSplash,
} from '../game-weapon';
import { scaleGunCrater } from '../../gore-tuning';
import { pelletFalloffAt, pelletFalloffWound } from '../../pellet-falloff';
import { isGoreBody, isSoldierFamily } from '../../motion-profile';
import type { ActorBlastEffect, ActorOptions } from './contract';
import type { ActorBody } from './body';
import type { ActorWounds } from './wounds';
import type { ActorDeath } from './death';
import type { ActorReactions } from './reactions';
import type { ActorSever } from './sever';

/** Hit shove along the shot direction, PER WOUND PROFILE — the defect this
 *  file shipped with was one constant (0.05) for everything, so a slug
 *  stamped a blast-profile wound and then shoved like a single pellet. The
 *  baseline is the lab's own scale (lab-main.ts: blast 0.16, pellet 0.06,
 *  burn 0.04); the slug path rides 'blast' because woundFromSlug stamps the
 *  blast calibre. Raised slightly above the lab for first-person range —
 *  the lab's numbers were tuned for a god-cam further out (see the lab's
 *  "scaled up in the motion-polish pass" note). */
const IMPULSE: Record<WoundType, number> = { pellet: 0.07, blast: 0.18, burn: 0.04 };

/** A round his armour stopped shoves the rig this fraction of IMPULSE: the
 *  plate takes the hit, the man barely rocks (the juggernaut). */
const ARMOR_SHOVE = 0.35;

// Stagger scales a unit direction by metre offsets. Feeding it concussion velocity
// (up to 25.2 m/s) once displaced the chest by over eight metres.
function unitOrZero(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 1e-6 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, 0];
}

interface HitHandlers {
  wounds: ActorWounds;
  death: ActorDeath;
  reactions: ActorReactions;
  sever: ActorSever;
  showPose: () => void;
  onImpact: () => void;
}

export function createActorHits(opts: ActorOptions, live: ActorBody, handlers: HitHandlers) {
  const { wounds, death, reactions, sever, showPose } = handlers;
  const soldierDamage = isSoldierFamily(opts.profile);
  /** Gun craters on this body take the wet red lip, and on its head the low lip (gunWetLip, headLip). */
  const goreBody = isGoreBody(opts.profile);
  let batch: number | null = null;
  let hitPending = false;
  /** What the gun rounds since the last hit tail were, for its sever checks: a slug among them makes the batch a
   *  slug's (with that slug's direction); 'other' between tails. */
  let hitCause: 'slug' | 'pellet' | 'other' = 'other';
  let hitCauseDir: Vec3 = [0, 0, 0];

  function hit(hitWorld: Vec3, dirWorld: Vec3, shot?: ShotProvenance): Wound | null {
    if (live.melt) return null;   // goo takes no wound
    // Stamped at the live yaw `posed` was built with — see refreshWounds — and
    // in the UN-WARPED head (damage.ts unwarpHit): the shove, the reaction
    // and the blood below keep the world hit.
    const u = unwarpHit(live.posed, hitWorld);
    const wound = scaleGunCrater(woundFromPellet(live.posed.prims, u.hit, live.bodyYaw, u.field), opts.profile?.gore);
    // RANGE FALLOFF (pellet-falloff.ts): the player's pellets weigh less, bite smaller and sever less past fullM.
    pelletFalloffWound(wound, pelletFalloffAt(shot?.weapon === 'shotgun' ? shot.origin : undefined, hitWorld));
    wound.shot = shot;
    gunWetLip(wound, 'pellet');
    headLip(wound);
    if (RIP_ON) wound.graze = worldDirToWoundLocal(live.posed.prims, wound, dirWorld, live.bodyYaw);
    return applyProjectileHit(wound, hitWorld, dirWorld);
  }

  function hitSlug(hitWorld: Vec3, dirWorld: Vec3, shot?: ShotProvenance): Wound | null {
    if (live.melt) return null;
    const u = unwarpHit(live.posed, hitWorld);   // the un-warped head, as hit()
    // THE CROWN SPIKE (march/crown-flag.ts): the splash round (a slug whose shot says so) stamps a mid-size crater, and
    // throws a crown out of it when crown-rule.ts says the round has the energy and the flesh to (?crownrule).
    const wound = scaleGunCrater(shot?.weapon === 'slug' && shot.splash
      ? woundFromSplash(live.posed.prims, u.hit, u.field, live.bodyYaw, splashCrownsHere(hitWorld, dirWorld, shot, u.field, u.hit))
      : woundFromSlug(live.posed.prims, u.hit, u.field, live.bodyYaw), opts.profile?.gore);
    wound.shot = shot?.weapon === 'slug' ? shot : { weapon: 'slug' };
    gunWetLip(wound, 'slug');
    headLip(wound);
    if (RIP_ON) wound.graze = worldDirToWoundLocal(live.posed.prims, wound, dirWorld, live.bodyYaw);
    return applyProjectileHit(wound, hitWorld, dirWorld);
  }

  /** The crown rule's inputs at a splash round's hit (crown-rule.ts): the skin's normal there (the un-warped field's
   *  gradient), the round's flight from the eye it was aimed from, and how near the nearest earlier crater is. */
  function splashCrownsHere(hitWorld: Vec3, dirWorld: Vec3, shot: ShotProvenance & { weapon: 'slug' }, field: (p: Vec3) => number, at: Vec3): boolean {
    const e = 1e-3;
    const g: Vec3 = [
      field([at[0] + e, at[1], at[2]]) - field([at[0] - e, at[1], at[2]]),
      field([at[0], at[1] + e, at[2]]) - field([at[0], at[1] - e, at[2]]),
      field([at[0], at[1], at[2] + e]) - field([at[0], at[1], at[2] - e]),
    ];
    const gl = Math.hypot(g[0], g[1], g[2]) || 1, dl = Math.hypot(dirWorld[0], dirWorld[1], dirWorld[2]) || 1;
    let craterReach = Infinity;
    for (const w of wounds.ring.all()) {
      const c = woundWorldPos(live.posed.prims, w, live.bodyYaw);
      craterReach = Math.min(craterReach, Math.hypot(c[0] - hitWorld[0], c[1] - hitWorld[1], c[2] - hitWorld[2]) / Math.max(w.radius, 1e-4));
    }
    const eye = shot.aim?.eye;
    return splashCrowns({
      shotId: shot.shotId,
      dir: [dirWorld[0] / dl, dirWorld[1] / dl, dirWorld[2] / dl],
      normal: [g[0] / gl, g[1] / gl, g[2] / gl],
      rangeM: eye ? Math.hypot(hitWorld[0] - eye[0], hitWorld[1] - eye[1], hitWorld[2] - eye[2]) : undefined,
      craterReach,
    });
  }

  /** A GUN CRATER ON THE HEAD KEEPS A LOW LIP (head-burst.ts burstTuning.headLip): the skull's face is 1 to 2 cm
   *  under the skin, and a full lip walls it in. The head's prims and the neck's (the head limb), on every GORE
   *  BODY (motion-profile.ts isGoreBody): the zombie and every character that is not of the soldier's family and
   *  not a soft target. They all draw a skull under the head's flesh, and the lip hides it on each of them alike. */
  function headLip(wound: Wound): void {
    if (!goreBody || live.posed.prims[wound.primIdx]?.limb !== 'head') return;
    wound.rimScale = (wound.rimScale ?? 1) * Math.max(0, burstTuning.headLip);
    if (burstTuning.headTear > 0) wound.tear = Math.max(wound.tear ?? 0, Math.min(1, burstTuning.headTear));
  }

  /** WET RED LIP on a gun crater (torn-lips.ts, plan Task 35): the gore bodies only (motion-profile.ts isGoreBody).
   *  The decision (anything but a gore body stays stock) is torn-lips.ts gunWetLipFor; wetLipWound itself refuses
   *  the 0 it returns, and cloth wounds and burns. */
  function gunWetLip(wound: Wound, kind: keyof typeof GUN_WET_LIP): void {
    wetLipWound(wound, gunWetLipFor(kind, goreBody));
  }

  function flushHitTail(): void {
    reactions.finishPellets();
    // The sever checks are told what this batch of rounds was: a slug's decapitation may pop the head.
    const cause = hitCause, dir = hitCauseDir;
    hitCause = 'other';
    sever.runSeverChecks(cause, dir);
    showPose();
  }

  function beginHits() {
    batch = reactions.beginBatch();
    hitPending = false;
  }

  function endHits() {
    batch = null;
    if (hitPending) { hitPending = false; flushHitTail(); }
  }

  function applyProjectileHit(wound: Wound, hitWorld: Vec3, dirWorld: Vec3): Wound | null {
    handlers.onImpact();
    // An intact plate stops the round before anything is stamped.
    if (wounds.armorAbsorbed(wound, hitWorld)) {
      reactions.absorbed(wound, hitWorld, dirWorld);
      const push = IMPULSE[wound.type] * ARMOR_SHOVE;
      live.bound = impulseAt(live.bound, hitWorld, [dirWorld[0] * push, dirWorld[1] * push, dirWorld[2] * push]);
      return null;
    }
    live.markDamage();
    death.recordVolley(wound, hitWorld, dirWorld);
    const bySlug = wound.shot?.weapon === 'slug';
    if (bySlug || hitCause !== 'slug') {
      hitCause = bySlug ? 'slug' : 'pellet';
      hitCauseDir = [...dirWorld] as Vec3;
    }
    const field = live.posed;
    // stamp() records the pre-impulse position for us — BEFORE the shove
    // below and before flushHitTail re-solves the pose, so it is the
    // placement, uncontaminated by the reaction to it.
    const hitPrim = field.prims[wound.primIdx];
    if (soldierDamage && !wounds.fatal && wound.shot?.weapon === 'slug'
      && (hitPrim?.limb === 'armL' || hitPrim?.limb === 'armR')) {
      // The shared .16m slug crater is wider than a forearm. Keep a wound
      // sized to this arm while provenance retains the full slug injury.
      const girth = Math.max(hitPrim.radius, hitPrim.radiusB ?? hitPrim.radius) * Math.min(...hitPrim.scale);
      wound.radius = Math.min(wound.radius, .09, girth * 1.1);
    }
    wounds.recordSoldierInjury(wound);
    const softReact = death.softHit(wound, dirWorld, batch);
    if (opts.profile?.soft) clothDecal(field.prims, wound);
    wounds.stamp(wound, field);
    reactions.projectile(wound, hitWorld, dirWorld, field, softReact, batch);
    // Recoil shove through the rig — the rest-pose pull springs it back.
    // Scaled BY WOUND KIND: a slug stamps a blast-profile wound and must
    // shove like one, not like a single pellet (the defect this task was
    // opened for).
    // A corpse lying in its authored death goes limp under the hit (death-fall.ts corpseHoldStep) with no spring to
    // bring it back, so the full shove slid it most of a metre per double barrel.
    const push = IMPULSE[wound.type] * (live.state.corpseHold ? CORPSE_SHOVE : 1);
    live.bound = impulseAt(live.bound, hitWorld, [
      dirWorld[0] * push,
      dirWorld[1] * push,
      dirWorld[2] * push,
    ]);
    // Sever checks BEFORE the pose re-apply so a severed limb is gone from
    // the very next rendered frame.
    if (batch !== null) { hitPending = true; } else { flushHitTail(); }
    return wound;
  }

  function stampBlast(blastWounds: readonly Wound[]): void {
    if (live.melt) return;
    live.markDamage();
    if (blastWounds.length) handlers.onImpact();
    wounds.stampBundle(blastWounds, 'fresh');
    if (blastWounds.length) showPose();
  }

  // The resolver has already weighted each crater by distance. Queuing these
  // wounds for motion would charge a full profile radius per crater a second time.
  function blast(effect: ActorBlastEffect): void {
    if (live.melt) return;
    live.markDamage();
    const { wounds: blastWounds, meterCredit, impulse } = effect;
    if (blastWounds.length || meterCredit > 0 || impulse?.vel.some(v => v !== 0)) handlers.onImpact();
    const reaction = effect.reaction ?? 'blast';
    if (effect.forceCollapse) live.forceCollapseNext = true;
    const dir: Vec3 = impulse ? unitOrZero(impulse.vel) : [0, 0, 0];
    if (reaction === 'blast' && meterCredit > 0) death.killByBlast(dir);
    wounds.stampBundle(blastWounds, 'credited');
    if (meterCredit > 0 && live.state.collapse.phase === 'standing') {
      const credit = meterCredit / toughnessFor(opts.profile?.toughness, 'blast');
      live.state = {
        ...live.state,
        collapse: { ...live.state.collapse, meter: Math.min(1, live.state.collapse.meter + credit) },
      };
    }
    reactions.blast(effect, dir);
    // Cuts must see the refreshed pose, including any root displacement.
    showPose();
    if (blastWounds.length > 0) sever.runSeverChecks();
  }

  return { beginHits, endHits, hit, hitSlug, stampBlast, blast };
}
