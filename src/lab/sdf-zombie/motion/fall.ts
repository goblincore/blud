// src/lab/sdf-zombie/motion/fall.ts
//
// Resolve authored deaths, corpse poses, ledge release and topple impulses.

import type { MotionInput } from './contract';
import type { Reaction } from './reaction';
import type { Movement } from './locomotion';
import type { Pose } from './standing';
import type { Plants } from './plants';
import { isSoldierFamily } from '../motion-profile';
import {
  DEATH_FALL, canDeathFall, type DeathFallChoice, corpseHoldStep, deathFallPose, deathFallPull,
} from '../death-fall';
import { MOTION_TUNING, LEDGE_RELEASE_M, TOPPLE_SHOVE } from './tuning';
import type { Vec3 } from '../types';
import { rotateYaw, type GaitJointName } from '../gait';
import { soldierFallPose } from '../soldier-fall';
import { CORPSE_INTEGRITY } from '../collapse';
import { normalize, scale } from '../vec';

export function stepFall(input: MotionInput, reaction: Reaction, movement: Movement, pose: Pose, plants: Plants) {
  const { profile, cfg, joints, state, points, sig, dt, idx } = input;
  const { collapsed, collapse } = reaction;
  const { worldGround, bodyYaw, feetY } = movement;
  const { pivot, shift, targets } = pose;
  const { kicks } = plants;

  // AUTHORED DEATHS (death-fall.ts): every humanoid but a soft target or a physics-death body (the zombie) lies down along a keyed fall the
  // rig springs toward, the way the soldier family always has. `cfg.authoredDeath` (a burn death) puts a physics-death body on one too.
  const animatedDeath = !isSoldierFamily(profile) && DEATH_FALL.on && !profile.soft
    && (!profile.physicsDeath || !!cfg.authoredDeath) && canDeathFall(joints.names);
  const structural = (isSoldierFamily(profile) || animatedDeath) && collapsed;
  // Soldier foot joints sit 13 cm above the authored boot sole. The normal
  // ankle-height plant plane would suspend a side-lying torso in the air.
  const floorY = worldGround - (structural && !animatedDeath ? .13 : MOTION_TUNING.floorPad);
  const fallPose = structural ? (state.fallPose ?? points.map(p => [...p.pos] as Vec3)) : undefined;
  const fallFatal = animatedDeath || !!state.fallFatal || !!sig.fatal || !sig.headAlive || sig.forcedCollapse;
  const fallImpact = state.fallImpact ?? sig.shot?.dirWorld ?? (state.recoil.joint !== null ? state.recoil.dirWorld : rotateYaw([0,0,-1], bodyYaw));
  const fallStrength = state.fallStrength ?? (sig.shot?.type === 'blast' ? 1 : sig.shot ? .4 : .8);
  // The fall is chosen on the first down frame of a body already dead; a soldier downed alive keeps his own
  // pose (and its dead version if a later hit kills him), so his writhe never jumps to another fall.
  const fallKind: DeathFallChoice | null | undefined = !structural ? undefined
    : state.fallKind !== undefined ? state.fallKind
    : fallFatal && DEATH_FALL.on && canDeathFall(joints.names)
      ? (cfg.deathFall?.() ?? { kind: fallStrength >= 1 ? 'blown' : 'backward', strength: 1, side: (state.gait.seed & 1) ? 1 : -1 })
      : null;
  let corpse: ReturnType<typeof corpseHoldStep> = null;
  if (structural && fallKind) {
    const missing = new Set<GaitJointName>();
    if (sig.missing.armL) (['elbowL', 'handL', 'handTipL'] as const).forEach(n => missing.add(n));
    if (sig.missing.armR) (['elbowR', 'handR', 'handTipR'] as const).forEach(n => missing.add(n));
    if (sig.missing.legL) (['kneeL', 'footL', 'toeL'] as const).forEach(n => missing.add(n));
    if (sig.missing.legR) (['kneeR', 'footR', 'toeR'] as const).forEach(n => missing.add(n));
    if (!sig.headAlive) missing.add('head');
    const fall = deathFallPose(fallKind, {
      base: joints.base, names: joints.names, start: fallPose!, pivot, shift, yaw: bodyYaw,
      floor: floorY, limbFloor: worldGround - MOTION_TUNING.floorPad, impact: fallKind.impact ?? fallImpact, missing,
    }, collapse.state.fallAge);
    corpse = corpseHoldStep(fallKind, collapse.state.fallAge, state.corpseHold, !!sig.shot, dt, points.map(p => p.pos), fall, joints.names);
    (corpse?.targets ?? fall).forEach((p, i) => { targets[i] = [...p] as Vec3; });
  } else if (structural) {
    const fall = soldierFallPose(joints.base, joints.names, fallPose!, pivot, shift, bodyYaw, collapse.state.fallAge,
      floorY, sig.missing.legL || sig.wounded.legL, !fallFatal, fallImpact, fallStrength, sig.missing.armL);
    fall.forEach((p, i) => { targets[i] = p; });
  }
  const fallPull = corpse?.pull ?? (fallKind ? deathFallPull(fallKind.kind, collapse.state.fallAge) : 1);
  // Sector levels: the structural pose lies every target on the ROOT's plane, held at rest pull 1.
  // A target over a floor lower than that (a ledge's lip, a pit) is released to fall to it; with
  // the pelvis over it the whole body goes (the torso is the load-bearing mass).
  let restRelease: number[] | undefined;
  if (structural && cfg.floorAt) {
    const over = (p: Vec3): boolean => {
      const f = cfg.floorAt!(p[0], p[2]);
      return Number.isFinite(f) && f < feetY - LEDGE_RELEASE_M;
    };
    const pel = idx.pelvis;
    if (pel !== undefined && over(targets[pel]!)) restRelease = targets.map((_, i) => i);
    else {
      const some = targets.flatMap((p, i) => (over(p) ? [i] : []));
      if (some.length) restRelease = some;
    }
  }

  if (structural && fallKind && cfg.releaseFall) restRelease = targets.map((_, i) => i);

  // --- the pose layer -------------------------------------------------------
  // After every other target writer (gait, carry, aim, plants, the soldier fall) so the authored pose has the last word.
  const poseActive = cfg.pose !== undefined && cfg.pose.length === targets.length && !collapsed;
  if (poseActive) {
    cfg.pose!.forEach((p, i) => {
      const spun = rotateYaw([p[0] - pivot[0], p[1], p[2] - pivot[2]], bodyYaw);
      targets[i] = [pivot[0] + shift[0] + spun[0], shift[1] === 0 ? spun[1] : spun[1] + shift[1], pivot[2] + shift[2] + spun[2]];
    });
  }

  // THE TOPPLE (corpse integrity, spec 2026-11-02 §4): a braced torso no
  // longer folds as it lands, so with nothing to tip it, it can come straight
  // down and balance on its pelvis. The fall's first frame leans the chest
  // along the shot that killed it, else a direction drawn from the seed.
  const integrity = profile.corpseIntegrity ?? CORPSE_INTEGRITY.value;
  if (collapsed && state.collapse.phase === 'standing' && !structural && integrity > 0 && idx.chest !== undefined) {
    const shot = sig.shot?.dirWorld;
    const a = ((state.gait.seed * 2654435761) >>> 0) / 4294967296 * Math.PI * 2;
    let dir: Vec3 = shot && Math.hypot(shot[0], shot[2]) > 1e-3 ? [shot[0], 0, shot[2]] : [Math.cos(a), 0, Math.sin(a)];
    dir = normalize(dir);
    kicks.push({ joint: 'chest', delta: scale(dir, TOPPLE_SHOVE * integrity) });
  }

  return {
    fallPose, fallFatal, fallImpact, fallStrength, fallKind, corpse, floorY, poseActive, structural,
    fallPull, restRelease, integrity,
  };
}

export type Falls = ReturnType<typeof stepFall>;
