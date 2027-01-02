// src/lab/sdf-zombie/webgpu/actors/reactions.ts
//
// Choose hit reactions, track successive trigger pulls and move the root for knockback.

import type { BuildResult } from '../../build-body';
import type { Wound } from '../../damage';
import type { Vec3 } from '../../types';
import type { MotionSignals } from '../../motion';
import { isSoldierFamily } from '../../motion-profile';
import { soldierStaggerDuration, type SoldierStaggerLevel } from '../../soldier-stagger';
import { offBalance } from '../../motion/stumble';
import type { ActorBlastEffect, ActorOptions } from './contract';
import { BODY_KNOCK } from './corpse';
import { SPIT_BREAK, breaksSpit } from '../floater-attack';
import type { createActorFlesh } from './flesh';
import type { EnemyMind } from '../enemy-mind';
import type { ActorBody } from './body';
import type { ActorWounds } from './wounds';
import type { ActorDeath } from './death';

/** Stagger amplitude multiplier sent with a SLUG's motion signal — the slug
 *  is a hand-cannon round and should lurch harder than the lab's tuned
 *  blast response (stagger.ts StaggerHit.gain; default 1 = lab amplitudes).
 *  Pellets send no gain: eight arrive together and re-flinch the body. */
const SLUG_GAIN = 1.3;
/** Heavy-hit root knockback: initial ground-plane speed (m/s) along the
 *  shot's horizontal direction — the body's ROOT actually travels back
 *  (a real stumble, not just a joint offsets), decaying at BLAST_KNOCK_DECAY
 *  per second. ∫ v0·e^(−kt) ≈ v0/k metres of total travel. */
const BLAST_KNOCK_MPS = 1.2;
const BLAST_KNOCK_DECAY = 7;
/** The agile soldier's hold after he has caught himself (s). */
const AGILE_HOLD_SEC = 0.1;
/** Pellets of one shell that knock a stalker off his feet. */
const STALKER_PELLETS = 5;
/** ...and a flyer out of its charge: fewer, since five kill it. */
const FLYER_PELLETS = 3;
/** How hard a knock-down throws him back (m/s; it dies away as BLAST_KNOCK_DECAY). */
const STALKER_KNOCK_MPS = 7.5;

export function createActorReactions(
  opts: ActorOptions, live: ActorBody, wounds: ActorWounds, death: ActorDeath,
  mind: EnemyMind, flesh: ReturnType<typeof createActorFlesh>,
) {
  const soldierDamage = isSoldierFamily(opts.profile);
  const softTarget = !!opts.profile?.soft;
  /** A floater: a hard hit breaks the shot it is winding up (floater-attack.ts). */
  const spits = !!opts.profile?.spit && !!opts.profile.gunner;
  // A flyer is as light on a shot as a stalker on his toes: it is thrown, never just rocked.
  const flyer = !!opts.profile?.flyer, stalker = !!opts.profile?.stalker || flyer;
  /** The Mauler: a blast or an axe blow breaks his charge, as a slug does. Only that: swung steadily, a melee weapon
   *  would otherwise hold him helpless until he died. */
  const rake = opts.profile?.melee?.kind === 'rake';
  /** The agile soldier is held for exactly as long as he is off his balance (advance, below); a hit only starts it. */
  const agile = !!opts.profile?.agile;
  const holdFor = (level: SoldierStaggerLevel, full = false) => agile ? AGILE_HOLD_SEC : soldierStaggerDuration(level, full);
  let pendingShot: MotionSignals['shot'] = null;
  let reactionTime = 0;
  let shotWindow: number[] = [];
  const seenReactionShots = new Map<string, number>();
  let diagnosticShotSerial = 0;
  let pendingPelletHits = 0;
  let pendingPelletShot: MotionSignals['shot'] = null;
  let knockV = 0;
  let knockDir: Vec3 = [0, 0, 0];
  let bodyKnockCool = 0;
  function bodyKnock(dir: Vec3, speed: number): boolean {
    const l = Math.hypot(dir[0], dir[2]);
    if (speed < BODY_KNOCK.minSpeed || l < 1e-6 || bodyKnockCool > 0) return false;
    if (live.melt || live.doomed || death.killed || death.delay > 0 || live.state.collapse.phase !== 'standing' || live.lastFrame?.collapsed) return false;
    bodyKnockCool = BODY_KNOCK.cooldown;
    const k = Math.min(1, (speed - BODY_KNOCK.minSpeed) / (BODY_KNOCK.fullSpeed - BODY_KNOCK.minSpeed));
    const gain = BODY_KNOCK.gain[0] + (BODY_KNOCK.gain[1] - BODY_KNOCK.gain[0]) * k;
    const dirWorld: Vec3 = [dir[0] / l, 0, dir[2] / l];
    selectPendingShot({
      type: 'blast', dirWorld, woundWorld: bodyCentreWorld(), torso: true,
      ...(soldierDamage ? { soldierLevel: 'medium' as const } : {}),
      gain: SLUG_GAIN * gain,
    });
    if (soldierDamage) mind.stagger(holdFor('medium'));
    knockV = Math.max(knockV, Math.min(BODY_KNOCK.knockMax, speed * BODY_KNOCK.knockPerMps));
    knockDir = dirWorld;
    return true;
  }

  /** World-space centre of the body's live flesh — the reaction anchor when a
   *  blast arrives with no impulse (e.g. an impulse-free resolver call). */
  function bodyCentreWorld(): Vec3 {
    let x = 0, y = 0, z = 0, n = 0;
    for (const c of live.current.clusters) {
      if (!c.alive) continue;
      x += c.center[0]; y += c.center[1]; z += c.center[2]; n++;
    }
    if (n === 0) return [0, 1, 0];
    return [x / n, y / n, z / n];
  }

  /** Consecutive firearm trigger pulls, never individual pellets. Retain
   * dedup identities beyond the 1.5s combo window and after a full reaction. */
  function progressiveHit(wound: Wound, batch: number | null): boolean {
    if (!soldierDamage || wound.injuryIgnored || wound.type === 'burn' || wound.shot?.weapon === 'explosion') return false;
    const injury = wounds.injury();
    if (wounds.fatal || injury.fatal || injury.downed) { shotWindow = []; seenReactionShots.clear(); return false; }
    for (const [id, at] of seenReactionShots) if (reactionTime - at > 3) seenReactionShots.delete(id);
    shotWindow = shotWindow.filter(at => reactionTime - at <= 1.5);
    const source = wound.shot;
    const id = source && 'shotId' in source && source.shotId !== undefined
      ? `shot:${source.shotId}`
      : `diagnostic:${batch ?? ++diagnosticShotSerial}`;
    if (seenReactionShots.has(id)) return false;
    seenReactionShots.set(id, reactionTime);
    if (seenReactionShots.size > 64) seenReactionShots.delete(seenReactionShots.keys().next().value!);
    shotWindow.push(reactionTime);
    if (shotWindow.length < 3) return false;
    shotWindow = [];
    return true;
  }

  function selectPendingShot(shot: NonNullable<MotionSignals['shot']>): void {
    flesh.kick(shot);
    const rank = (s: NonNullable<MotionSignals['shot']>) =>
      s.fullStagger ? 3 : s.soldierLevel === 'heavy' ? 2 : s.soldierLevel === 'medium' ? 1 : 0;
    // Keep strength and impact source together until motion consumes them.
    // Zombies retain their existing last-impact selection; a soft target with
    // soldier reactions keeps the strongest too (its volley's first pellet
    // carries the stagger, the rest are plain pellets).
    if (!(soldierDamage || (softTarget && opts.profile?.staggerStyle === 'soldier')) || !pendingShot || rank(shot) > rank(pendingShot)
      || (rank(shot) === rank(pendingShot) && (shot.gain ?? 1) >= (pendingShot.gain ?? 1))) {
      pendingShot = shot;
    }
  }

  const shove = (dirWorld: Vec3) => {
    const l = Math.hypot(dirWorld[0], dirWorld[2]);
    if (l < 1e-6) return;
    knockV = STALKER_KNOCK_MPS;
    knockDir = [dirWorld[0] / l, 0, dirWorld[2] / l];
  };
  function finishPellets() {
    if (spits && breaksSpit(mind.debug().state, { pellets: pendingPelletHits })) {
      mind.stagger(SPIT_BREAK.holdSec);
      if (pendingPelletShot) selectPendingShot({ ...pendingPelletShot, type: 'blast' });
    }
    // Most of a shell at once puts a stalker over as a slug does; less only makes him move.
    if (stalker && pendingPelletHits > 0) {
      if (pendingPelletHits >= (flyer ? FLYER_PELLETS : STALKER_PELLETS) && pendingPelletShot) {
        mind.stagger();
        selectPendingShot({ ...pendingPelletShot, type: 'blast' });
        shove(pendingPelletShot.dirWorld);
      } else mind.flinch?.();
    }
    if (soldierDamage && pendingPelletHits >= 4) {
      const soldierLevel = pendingPelletShot?.fullStagger || pendingPelletHits >= 10 ? 'heavy' : 'medium';
      mind.stagger(holdFor(soldierLevel));
      if (pendingPelletShot) selectPendingShot({ ...pendingPelletShot, type: 'blast', soldierLevel,
        gain: Math.min(1.25, agile ? 0.5 + pendingPelletHits / 16 : pendingPelletHits / 8) });
    }
    pendingPelletHits = 0;
    pendingPelletShot = null;
  }

  function projectile(
    wound: Wound, hitWorld: Vec3, dirWorld: Vec3, field: BuildResult,
    softReact: Partial<NonNullable<MotionSignals['shot']>> | null, batch: number | null,
  ) {
    // STAGGER RESISTANCE (the juggernaut): pellets never stagger him, even on
    // bare flesh; slugs and blasts still do.
    const resist = !!opts.profile?.armor && wound.type === 'pellet';
    // The agile soldier's hits add up by themselves (motion/stumble.ts): no count of trigger pulls.
    const fullStagger = !resist && !agile && progressiveHit(wound, batch);
    const shot: NonNullable<MotionSignals['shot']> = {
      type: fullStagger ? 'blast' : wound.type,
      dirWorld: [...dirWorld] as Vec3,
      woundWorld: [...hitWorld] as Vec3,
      torso: field.prims[wound.primIdx]?.limb === 'torso',
      ...(soldierDamage ? { soldierLevel: fullStagger ? 'heavy' as const : wound.type === 'blast' ? 'medium' as const : 'small' as const } : {}),
      ...(fullStagger ? { fullStagger: true } : {}),
      // The slug is a hand-cannon round: its lurch + localized recoil play at
      // SLUG_GAIN (above the lab's blast amplitudes — first-person range).
      // Pellets send no gain: eight arrive together and re-flinch at 1.
      ...(wound.type === 'blast' ? { gain: SLUG_GAIN } : {}),
      ...(softReact ?? {}),
    };
    if (!resist) selectPendingShot(shot);
    if (fullStagger) mind.stagger(holdFor('heavy', true));
    if (wound.type === 'pellet' && !resist) { pendingPelletHits++; pendingPelletShot = shot; }
    if (wound.type === 'blast') {
      // Interrupt immediately. Soldier motion owns severity-scaled recovery
      // travel; Zombies retain the existing actor-level root knock.
      mind.stagger(soldierDamage ? holdFor('medium') : undefined);
      const l = Math.hypot(dirWorld[0], dirWorld[2]);
      if (!soldierDamage && !softTarget && l > 1e-6) {
        knockV = stalker ? STALKER_KNOCK_MPS : BLAST_KNOCK_MPS;
        knockDir = [dirWorld[0] / l, 0, dirWorld[2] / l];
      }
    }
  }

  function blast(effect: ActorBlastEffect, dirWorld: Vec3) {
    const reaction = effect.reaction ?? 'blast';
    const { impulse } = effect;
    const at: Vec3 = impulse ? impulse.at : bodyCentreWorld();
    if (reaction === 'flinch') {
      // A melee tap: the pellet-class flinch, no stagger, no root knock.
      selectPendingShot({
        type: 'pellet',
        dirWorld: [...dirWorld] as Vec3,
        woundWorld: [...at] as Vec3,
        torso: true,
        ...(soldierDamage ? { soldierLevel: 'small' as const } : {}),
      });
    } else if (reaction === 'blast') {
      selectPendingShot({
        type: 'blast',
        dirWorld: [...dirWorld] as Vec3,
        woundWorld: [...at] as Vec3,
        torso: true,
        ...(soldierDamage ? { soldierLevel: 'medium' as const } : {}),
        gain: SLUG_GAIN * (effect.gain ?? 1),
      });
      if (soldierDamage || stalker) {
        mind.stagger(holdFor('medium'));
      } else if (rake && ['windup', 'charge'].includes(mind.debug().state)) mind.stagger();
      else if (spits && breaksSpit(mind.debug().state, 'blast')) mind.stagger(SPIT_BREAK.holdSec);
      if (!soldierDamage || effect.forceKnock) {
        const l = Math.hypot(dirWorld[0], dirWorld[2]);
        if (l > 1e-6) {
          knockV = Math.max(knockV, (stalker ? STALKER_KNOCK_MPS : BLAST_KNOCK_MPS) * (effect.gain ?? 1));
          knockDir = [dirWorld[0] / l, 0, dirWorld[2] / l];
        }
      }
    }
  }

  function knockback(sdt: number) {
    if (knockV > 1e-4) {
      const w = live.state.wander;
      const nx = w.pos[0] + knockDir[0] * knockV * sdt;
      const nz = w.pos[2] + knockDir[2] * knockV * sdt;
      live.state = {
        ...live.state,
        wander: {
          ...w,
          pos: [
            Math.min(Math.max(nx, opts.navigation?.bounds.minX ?? opts.bounds.minX), opts.navigation?.bounds.maxX ?? opts.bounds.maxX),
            w.pos[1],
            Math.min(Math.max(nz, opts.navigation?.bounds.minZ ?? opts.bounds.minZ), opts.navigation?.bounds.maxZ ?? opts.bounds.maxZ),
          ],
        },
      };
      if (opts.navigation && !opts.navigation.canTravel(w.pos, live.state.wander.pos)) {
        live.state = { ...live.state, wander: { ...live.state.wander, pos: w.pos } };
      }
      knockV *= Math.exp(-BLAST_KNOCK_DECAY * sdt);
    }
  }

  return {
    projectile, blast, bodyKnock, finishPellets, knockback,
    absorbed(wound: Wound, hitWorld: Vec3, dirWorld: Vec3) {
      if (wound.type === 'blast') {
        selectPendingShot({ type: 'blast', dirWorld: [...dirWorld] as Vec3, woundWorld: [...hitWorld] as Vec3,
          torso: live.posed.prims[wound.primIdx]?.limb === 'torso', soldierLevel: 'medium', gain: SLUG_GAIN });
        mind.stagger(holdFor('medium'));
      }
    },
    beginBatch: () => ++diagnosticShotSerial,
    clearCombo() { shotWindow = []; seenReactionShots.clear(); },
    get pendingShot() { return pendingShot; },
    get knockV() { return knockV; },
    hasPending: () => pendingShot !== null || pendingPelletHits !== 0,
    finishFrame() { pendingShot = null; },
    advance(dt: number) {
      reactionTime += Math.max(0, dt);
      if (agile && offBalance(live.state.agile?.stumble)) mind.stagger(AGILE_HOLD_SEC);
      bodyKnockCool = Math.max(0, bodyKnockCool - Math.max(0, dt));
    },
  };
}

export type ActorReactions = ReturnType<typeof createActorReactions>;
