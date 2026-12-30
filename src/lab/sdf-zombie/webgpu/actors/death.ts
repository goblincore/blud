// src/lab/sdf-zombie/webgpu/actors/death.ts
//
// Plan soft-target deaths, killing volleys, authored falls, ragdoll launches and delayed head bursts.

import type { BuildResult } from '../../build-body';
import { addToVolley, BLOW_THROW, EMPTY_VOLLEY, planBlowAway, VOLLEY_SEC, type KillVolley } from '../../blow-away';
import { addSpin, deathThrowVelocities, launchPoints, planDeath, type DeathPlan } from '../../soft-death';
import { DEATH_FALL, pickBurnFall, pickDeathFall, type DeathFallChoice } from '../../death-fall';
import { applyDeathState, hasDeathState } from '../../death-state';
import { travel } from '../../motion/agile';
import { inflateHead, SWELL_SEC } from '../../head-pop';
import type { Wound } from '../../damage';
import type { LimbId, Vec3 } from '../../types';
import type { MotionFrame, MotionSignals } from '../../motion';
import { makeRng, headingDir, type Rng } from '../../wander';
import { rotateYaw } from '../../gait';
import { isSoldierFamily, ZOMBIE_PROFILE } from '../../motion-profile';
import { soldierStaggerDuration } from '../../soldier-stagger';
import { cross, normalize, sub } from '../../vec';
import { planSlump, slumpVelocities } from '../../slump-death';
import type { ActorOptions } from './contract';
import type { createActorBurn } from './burn';
import type { createActorDecision } from './decision';
import type { ActorBody } from './body';
import type { ActorWounds } from './wounds';

/** SOFT TARGETS (MotionProfile.soft — the cultist; owner playtest 2026-09-24,
 *  second pass). Trigger pulls to kill; the range (m) inside which a slug
 *  severs (an arm) or pops a head. 6 m: across a small room — eyeballed. */
export const SOFT_TUNING = { hitsToKill: 2, severRange: 6 } as const;
/** A death this soon after the last volley (sim s) is that volley's kill: it may blow him away (blow-away.ts). */
const KILL_VOLLEY_SEC = 0.5;
/** Killed going forward faster than this he pitches onto his face; backward faster than this he reels over (m/s). */
const RUN_FALL_MPS = 1.6;
const REEL_FALL_MPS = 0.9;

export function createActorDeath(
  opts: ActorOptions, live: ActorBody, wounds: ActorWounds,
  decision: ReturnType<typeof createActorDecision>,
) {
  const { mind } = decision;
  const { joints } = live;
  const soldierDamage = isSoldierFamily(opts.profile);
  const softTarget = !!opts.profile?.soft;
  /** This body dies on the free physics ragdoll, not an authored fall (MotionProfile.physicsDeath: the zombie). */
  const physicsDeath = !!(opts.profile ?? ZOMBIE_PROFILE).physicsDeath;
  let softKilled = false;
  /** The killing hit's death (soft-death.ts planDeath): the style's throw is
   *  applied on the first collapsed sub-step, a stagger first stays up
   *  `dyingT` seconds (optionally spraying `burstLeft` rounds). */
  let deathPlan: DeathPlan | null = null;
  let deathDir: Vec3 = [0, 0, 0];
  let deathThrown = false;
  /** BLOWN AWAY (blow-away.ts): the rounds of the latest volley, how long ago it landed (sim s), and whether
   *  this death has rolled and thrown. A thrown corpse goes limp at once, like the soft target's. */
  let volley: KillVolley = EMPTY_VOLLEY;
  let volleyAge = Infinity;
  let blowAwayRolled = false;
  /** This corpse slumps forward over planted feet (slump-death.ts): the feet plant only for it. */
  let slumping = false;
  /** The killing volley struck the head (picks the fall; death-fall.ts). */
  let volleyHead = false;
  /** AUTHORED DEATHS (death-fall.ts): motion.ts asks once, on the first frame he is down dead. A heavy volley
   *  still rolls the blow-away chance (blow-away.ts); a hit now plays the 'blown' fall instead of a free throw. */
  function chooseFall(burn: ReturnType<typeof createActorBurn>): DeathFallChoice {
    // Burned to death: one of the three burn falls, seeded per body (death-fall.ts). It is the whole death: the
    // physics death's slump and blow-away are never rolled for it (they would launch the rig and cut the fall's pull).
    if (burn.fell) { blowAwayRolled = true; return pickBurnFall(burn.seed + 2, headingDir(live.bodyYaw)); }
    blowAwayRolled = true;
    const t = volleyAge < KILL_VOLLEY_SEC ? planBlowAway(volley, blowRng) : null;
    const struck = !volley.upper && volleyAge < KILL_VOLLEY_SEC ? 'legs' : volleyHead ? 'head' : 'body';
    const fresh = Math.hypot(volley.dirWorld[0], volley.dirWorld[2]) > 1e-6 && volleyAge < KILL_VOLLEY_SEC;
    const facing = headingDir(live.bodyYaw), along = (v: Vec3) => v[0] * facing[0] + v[2] * facing[2];
    // What he was doing when he died goes into the fall: his run, and the push of the hits (motion/stumble.ts).
    const agile = live.state.agile, momentum = agile ? travel(agile) : null;
    const behind = fresh && along(normalize([volley.dirWorld[0], 0, volley.dirWorld[2]])) > 0.55;
    const running = !!momentum && along(momentum) > RUN_FALL_MPS;
    const picked = pickDeathFall({
      blown: t ? t.base / BLOW_THROW.gun.base : null, struck,
      ...(behind || running ? { forward: true } : {}),
      ...(momentum && along(momentum) < -REEL_FALL_MPS ? { reeling: true } : {}),
    }, blowRng);
    const choice: DeathFallChoice = momentum && Math.hypot(momentum[0], momentum[2]) > 0.05 ? { ...picked, momentum } : picked;
    // Cut down running, he goes the way he was going, not the way of the round.
    if (picked.kind === 'pitch' && running && !behind) return { ...choice, impact: normalize([momentum![0], 0, momentum![2]]) };
    return fresh
      ? { ...choice, impact: [...volley.dirWorld] as Vec3 } : choice;
  }

  let blownAway = false;
  /** Sim seconds since the blow-away throw. */
  let blownT = 0;
  const blowRng: Rng = makeRng((opts.seed ^ 0xb10aa7a7) >>> 0);
  let dyingT = 0;
  let burstLeft = 0;
  let burstClock = 0;
  let burstShot = false;
  let headPop = false;
  /** SCANNERS SWELL: a head-shot kill holds `swellDur` s (dyingT counts it
   *  down) while the head inflates (head-pop.ts inflateHead), then pops. */
  let swellDur = 0;
  let swellClock = 0;
  const deathRng: Rng = makeRng((opts.seed ^ 0xdea7dea7) >>> 0);
  /** Start a soft target's death: plan it once, from the killing hit. */
  function beginSoftDeath(dir: Vec3, limb: LimbId | undefined, bone: string | undefined, weapon: 'slug' | 'pellet' | 'blast', pop = false) {
    softKilled = true;
    deathDir = [...dir] as Vec3;
    deathPlan = planDeath({ limb, bone, weapon }, deathRng);
    dyingT = deathPlan.delaySec;
    burstLeft = deathPlan.burst;
    headPop = pop && !!opts.onHeadPop;
    if (headPop) {
      // Owner, second pass: 0.3-0.5 s was "a bit too delayed". SWELL_SEC
      // (head-pop.ts) keeps it a knob — a bullet-time mode will stretch it.
      swellDur = SWELL_SEC[0] + (SWELL_SEC[1] - SWELL_SEC[0]) * deathRng();
      swellClock = 0;
      dyingT = Math.max(dyingT, swellDur);
      burstLeft = 0;
    }
  }
  let deathStateApplied = false;
  /** SOFT HIT COUNT (owner, second pass: one hit was too soft). Counted per
   *  TRIGGER PULL — a shotgun's pellets share a shotId — so a volley is one. */
  let softHits = 0;
  const softShots = new Set<string>();
  let softShotSerial = 0;
  function newSoftShot(wound: Wound, batch: number | null): boolean {
    const src = wound.shot;
    const id = src && 'shotId' in src && src.shotId !== undefined ? `shot:${src.shotId}`
      : `batch:${batch ?? --softShotSerial}`;
    if (softShots.has(id)) return false;
    softShots.add(id);
    return true;
  }
  /** Distance to the player at the hit (the last seen position); Infinity when
   *  unknown, so an unknown shooter never counts as close. */
  function shooterDistance(): number {
    const pl = decision.reactionPlayer;
    if (!pl) return Infinity;
    return Math.hypot(pl.x - live.state.wander.pos[0], pl.z - live.state.wander.pos[2]);
  }

  /** The first (non-lethal) hit's reaction: the profile's violent throw-back
   *  flail (motion-profile.ts flail), the arms thrown open with the gun yawed
   *  off, or the hunch — and the aim goes (mind.stagger). */
  function softStagger(weapon: 'slug' | 'pellet' | 'blast'): Partial<NonNullable<MotionSignals['shot']>> {
    const r = deathRng();
    const react: Partial<NonNullable<MotionSignals['shot']>> = r < 0.45
      ? { soldierLevel: weapon === 'pellet' ? 'medium' : 'heavy', fullStagger: true, torso: true }
      : r < 0.7
        ? { soldierLevel: weapon === 'pellet' ? 'medium' : 'heavy', staggerVariant: 1 }
        : { soldierLevel: 'heavy', staggerVariant: 2, torso: true };
    const dur = react.fullStagger ? (opts.profile?.flail?.durationSec ?? soldierStaggerDuration('heavy', true))
      : soldierStaggerDuration(react.soldierLevel ?? 'medium');
    mind.stagger(dur);
    return react;
  }

  function recordVolley(wound: Wound, hitWorld: Vec3, dirWorld: Vec3) {
    const bySlug = wound.shot?.weapon === 'slug';
    if (wound.type !== 'burn') {
      if (volleyAge > VOLLEY_SEC) { volley = EMPTY_VOLLEY; volleyHead = false; }
      if (live.posed.prims[wound.primIdx]?.limb === 'head') volleyHead = true;
      const struck = live.posed.prims[wound.primIdx]?.limb;
      const gun = wound.shot?.weapon === 'shotgun' ? wound.shot : undefined;
      const origin = gun?.origin;
      const rangeM = origin ? Math.hypot(hitWorld[0] - origin[0], hitWorld[1] - origin[1], hitWorld[2] - origin[2]) : Infinity;
      volley = addToVolley(volley, bySlug ? 'slug' : wound.type === 'blast' ? 'blast' : 'pellet', dirWorld, struck === 'torso' || struck === 'head', rangeM, gun?.barrels ?? 1);
      volleyAge = 0;
    }
  }

  function softHit(wound: Wound, dirWorld: Vec3, batch: number | null) {
    const hitPrim = live.posed.prims[wound.primIdx];
    // SOFT TARGET, second pass (owner 2026-09-24):
    //   * two trigger pulls kill; the first STAGGERS (softStagger);
    //   * a slug to the HEAD from close range pops it at once (Scanners);
    //   * only a CLOSE slug severs (an arm through the sleeve); pellets and far
    //     slugs leave decals and blood, never cuts;
    //   * a hit in the face drops the hood (the death-state swap, early) and
    //     the face carves to the skull like the other enemies'.
    let softReact: Partial<NonNullable<MotionSignals['shot']>> | null = null;
    if (softTarget && wound.type !== 'burn' && !softKilled) {
      const weapon = wound.shot?.weapon === 'slug' ? 'slug' : wound.type === 'blast' ? 'blast' : 'pellet';
      const close = shooterDistance() <= SOFT_TUNING.severRange;
      const head = hitPrim?.limb === 'head';
      if (!(weapon === 'slug' && close)) wound.severRadius = 0;
      if (head && !deathStateApplied && hasDeathState(live.current)) { deathStateApplied = true; live.current = applyDeathState(live.current); }
      if (weapon === 'slug' && close && head) beginSoftDeath(dirWorld, 'head', hitPrim?.bone, 'slug', true);
      else if (newSoftShot(wound, batch)) {
        softHits++;
        if (softHits >= SOFT_TUNING.hitsToKill) beginSoftDeath(dirWorld, hitPrim?.limb, hitPrim?.bone, weapon);
        else softReact = softStagger(weapon);
      }
    }
    return softReact;
  }

  function applySignals(signals: MotionSignals, sdt: number) {
    if (softKilled) {
      // A STAGGER stays up for dyingT, reeling, and may clench the trigger:
      // one round every 70 ms, sprayed high (see the onFire site).
      burstShot = false;
      if (dyingT > 0) {
        dyingT -= sdt;
        burstClock -= sdt;
        signals.fire = false;
        if (burstLeft > 0 && burstClock <= 0 && !wounds.missingLimbs().armR) {
          signals.fire = true; burstShot = true; burstLeft--; burstClock = 0.07;
        }
      } else {
        signals.forcedCollapse = true; signals.fire = false;
      }
    }
  }

  function aim(fwd: Vec3, aimError: number): Vec3 {
    return burstShot
      ? rotateYaw(normalize([fwd[0], fwd[1] + Math.tan(0.26 + deathRng() * 0.79), fwd[2]]), (deathRng() - 0.5) * 0.87)
      : rotateYaw(fwd, aimError);
  }

  /** The body's forward, level: the way the left knee bends (the knee hinge's pole reversed, rig.ts livePole), so
   *  it follows the body as it stands now. Null on a body without a hinged knee. */
  function kneeForward(): Vec3 | null {
    const knee = joints.index.kneeL;
    const bend = knee === undefined ? undefined : live.bound.rig.bends?.find(b => b.mid === knee);
    if (!bend?.axis) return null;
    const p = live.bound.rig.points;
    const back = cross(sub(p[bend.mid]!.pos, p[bend.root]!.pos), sub(p[bend.axis[1]]!.pos, p[bend.axis[0]]!.pos));
    const s = -(bend.axisSign ?? 1);
    const l = Math.hypot(back[0], back[2]);
    return l < 1e-6 ? null : [back[0] * s / l, 0, back[2] * s / l];
  }

  function step(f: MotionFrame, sdt: number, burnFall: boolean) {
    if (f.collapsed && !deathStateApplied) {
      deathStateApplied = true;
      if (hasDeathState(live.current)) live.current = applyDeathState(live.current);
    }
    if (deathPlan && f.collapsed && !deathThrown) {
      deathThrown = true;
      const hemI = live.bound.rig.restScale?.findIndex(k => k !== 1) ?? -1;
      const vel = addSpin(live.bound.rig.points,
        deathThrowVelocities(live.bound.rig.points, deathDir, deathPlan.throw, hemI), deathPlan.spin);
      live.bound = { ...live.bound, rig: { ...live.bound.rig, points: launchPoints(live.bound.rig.points, vel, sdt) } };
      // The gun leaves his hand with it (the zombie path never released it).
      const hand = joints.index.handR;
      const hv = hand !== undefined ? vel[hand]! : [0, 0, 0] as Vec3;
      live.releaseProp([hv[0], hv[1] + 0.8, hv[2]]);
    }
    volleyAge += sdt;
    if (blownAway) blownT += sdt;
    // Roll once when the body first goes down. An authored burn fall
    // already controls the joints and must never get a second throw.
    if (!f.collapsed || blowAwayRolled || burnFall) return;
    blowAwayRolled = true;
    if ((DEATH_FALL.on && !physicsDeath) || deathPlan || soldierDamage) return;

    const { rig } = live.bound;
    const launch = volleyAge < KILL_VOLLEY_SEC ? planBlowAway(volley, blowRng) : null;
    if (launch) {
      blownAway = true;
      const hemI = rig.restScale?.findIndex(k => k !== 1) ?? -1;
      const vel = addSpin(rig.points, deathThrowVelocities(rig.points, volley.dirWorld, launch, hemI), (blowRng() - 0.5) * 2.4);
      live.bound = { ...live.bound, rig: { ...rig, points: launchPoints(rig.points, vel, sdt) } };
      return;
    }

    // The slump kneels over planted feet: a body on all fours, or in a leap, has none to kneel on.
    if (opts.profile?.stalker) return;
    const plan = planSlump(blowRng);
    const forward = plan && kneeForward();
    if (!plan || !forward) return;
    slumping = true;
    const vel = addSpin(rig.points, slumpVelocities(rig.points, forward, plan), plan.spin);
    // Plant the feet immediately. From standing, the legs are already
    // extended past the reach at which plantFeet would catch them.
    const feet = new Set(joints.footPlants.map(pl => pl.foot));
    const points = launchPoints(rig.points, vel, sdt)
      .map((p, i) => feet.has(i) ? { ...p, pinned: true, prev: p.pos } : p);
    live.bound = { ...live.bound, rig: { ...rig, points } };
  }

  function swell(dt: number, popHead: (dir: Vec3) => void, repose: () => BuildResult) {
    if (headPop && swellDur > 0) {
      swellClock += dt;
      const u = 1 - dyingT / swellDur;
      if (u >= 1) {
        // Pop from the FULLY swollen head, then pose what is left.
        live.posed = inflateHead(live.posed, 1, swellClock);
        headPop = false;
        popHead(deathDir);
        live.posed = repose();
      } else {
        live.posed = inflateHead(live.posed, u, swellClock);
      }
    }
  }

  return {
    recordVolley, softHit, chooseFall, applySignals, aim, step, swell, physicsDeath,
    killByBlast(dir: Vec3) {
      if (softTarget && !softKilled) beginSoftDeath(dir, undefined, undefined, 'blast');
    },
    get killed() { return softKilled; },
    get delay() { return dyingT; },
    get popping() { return headPop; },
    get slumping() { return slumping; },
    get blownAway() { return blownAway; },
    get blownT() { return blownT; },
  };
}

export type ActorDeath = ReturnType<typeof createActorDeath>;
