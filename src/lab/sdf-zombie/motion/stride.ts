// src/lab/sdf-zombie/motion/stride.ts
//
// Choose gait, arm style and attack timing from movement and fire hold.

import type { MotionInput, MotionConfig } from './contract';
import { type GaitProfile, type ArmStyle, GAIT_TUNING, type GaitLimbs, stepGait } from '../gait';
import type { Reaction } from './reaction';
import type { Movement } from './locomotion';
import { isSoldierFamily } from '../motion-profile';
import { FIRE, clamp } from './tuning';
import { sub } from '../vec';
import { type AttackPose, attackPose } from '../attack';
import { isHoundVariant, houndPose } from '../hound-attack';

/** Arm style for this frame: an explicit config wins; else the blended gait
 *  profile's style; else (no profile at all) the historical default. */
function pickArmStyle(cfg: MotionConfig, gaitProfile: GaitProfile): ArmStyle {
  if (cfg.armStyle) return cfg.armStyle;
  if (cfg.profile) return gaitProfile.armStyle;
  return GAIT_TUNING.armStyle;
}

export function stepStride(input: MotionInput, reaction: Reaction, movement: Movement) {
  const { profile, sig, state, dt, cfg, idx, joints } = input;
  const { collapsed, collapse, stagger } = reaction;
  const { gaitProfile, wander, bodyYaw, speedForBlend } = movement;

  // --- fire hold ------------------------------------------------------------
  // A GUNNER with no right arm cannot hold the gun (was soldier-only, so the
  // cultist would have kept firing a tommy gun from a stump). Nor can a MELEE
  // prop's owner hold her sword: the bride drops it (game-actor releases the
  // prop) and the carry, the fist seat and the arm pins all switch off.
  const canHold = (!isSoldierFamily(profile) && !profile.gunner && !profile.melee) || !sig.missing.armR;
  const firedNow = !!sig.fire && !collapsed && !!profile.carries && canHold;
  const fireHold = firedNow ? FIRE.holdSec : Math.max(0, state.fireHold - dt);
  const sinceFire = firedNow ? 0 : state.sinceFire + dt;
  const strideScale = fireHold > 0 ? FIRE.strideScale : 1;

  // --- the gait clock; a blast's knock is baked in (periodic ⇒ invisible) --
  const skew = {
    damageMeter: collapse.state.meter,
    missing: sig.missing,
    wounded: sig.wounded,
  };
  const armStyle = pickArmStyle(cfg, gaitProfile);
  const travel = sub(wander.pos, state.wander.pos);
  const travelYaw = cfg.faceHeading !== undefined && Math.hypot(travel[0], travel[2]) > 1e-6
    ? Math.atan2(travel[0], travel[2]) : bodyYaw;
  // The body's REST leg segment vectors (body-local) — curve-mode gaits
  // rebuild their knee/foot offsets from the clip angles with THESE lengths.
  // The zombie gets limbs too, but SHAMBLE.curves is undefined so nothing
  // changes (the gait pins prove it).
  const limbs: GaitLimbs | undefined = idx.hipL !== undefined && idx.kneeL !== undefined && idx.footL !== undefined
    && idx.hipR !== undefined && idx.kneeR !== undefined && idx.footR !== undefined
    ? {
      L: { thigh: sub(joints.base[idx.kneeL]!, joints.base[idx.hipL]!), shin: sub(joints.base[idx.footL]!, joints.base[idx.kneeL]!) },
      R: { thigh: sub(joints.base[idx.kneeR]!, joints.base[idx.hipR]!), shin: sub(joints.base[idx.footR]!, joints.base[idx.kneeR]!) },
    }
    : undefined;
  // Slow steps as movement slows and freeze cadence at a stop. The old
  // shamble keeps its historical clock. The blend still settles the pose.
  const cadence = profile.carries
    ? (speedForBlend > 0 ? clamp(Math.sqrt(speedForBlend / profile.cruise), 0.65, 1) : 0)
    : 1;
  const gait = stepGait(
    { ...state.gait, time: state.gait.time + stagger.phaseKnock,
      ...(state.gait.cycles === undefined ? {} : { cycles: state.gait.cycles + stagger.phaseKnock * gaitProfile.strideFreq }) },
    skew, dt * cadence, armStyle, gaitProfile, limbs,
  );

  // The melee swing, if the brain is driving one. Composed exactly where a
  // stagger composes — see attack.ts's header. A collapsed body never swings.
  const attack: AttackPose | null =
    cfg.attack !== undefined && !collapsed
      ? isHoundVariant(cfg.attack.variant)
        ? houndPose(cfg.attack.phase, cfg.attack.variant, cfg.attack.side)
        : attackPose(cfg.attack.phase, cfg.attack.side, cfg.attack.variant)
      : null;

  return { armStyle, gait, travelYaw, strideScale, attack, canHold, fireHold, firedNow, sinceFire };
}

export type Stride = ReturnType<typeof stepStride>;
