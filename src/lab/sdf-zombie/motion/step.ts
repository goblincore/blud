// src/lab/sdf-zombie/motion/step.ts
//
// Run one deterministic motion step in order from hit reactions to the final rig frame.

import type { MotionInput, MotionState, MotionConfig, MotionSignals, MotionFrame } from './contract';
import type { MotionJoints } from './joints';
import type { RigPoint } from '../rig';
import type { WanderBounds, Rng } from '../wander';
import { ZOMBIE_PROFILE } from '../motion-profile';
import { stepReaction } from './reaction';
import { stepLocomotion } from './locomotion';
import { stepStride } from './stride';
import { buildStandingPose } from './standing';
import { poseCarry } from './carry';
import { plantLimbs } from './plants';
import { poseAim } from './aim';
import { applyRecoil } from './recoil';
import { stepFall } from './fall';
import { finishFrame } from './frame';
import { stepStalker } from './stalker';
import { makeFlyerBody, stepFlyerBody } from './flyer';

/**
 * One motion step — pure and deterministic apart from the injected RNG.
 * `points` is the rig's CURRENT point array (world space): stance edges
 * capture their plant from where the foot actually IS. Pass a stub rig in tests.
 */
export function stepMotion(
  state: MotionState,
  joints: MotionJoints,
  cfg: MotionConfig,
  sig: MotionSignals,
  points: readonly RigPoint[],
  bounds: WanderBounds,
  rng: Rng,
): { state: MotionState; frame: MotionFrame } {
  // Each step owns its targets and kicks. Later passes refine those arrays in place.
  const input: MotionInput = {
    state, joints, cfg, sig, points, bounds, rng,
    dt: Math.max(sig.dt, 0),
    idx: joints.index,
    havePoints: points.length === joints.names.length,
    profile: cfg.profile ?? ZOMBIE_PROFILE,
  };
  const reaction = stepReaction(input);
  const movement = stepLocomotion(input, reaction);
  const stride = stepStride(input, reaction, movement);
  const pose = buildStandingPose(input, reaction, movement, stride);
  const arms = poseCarry(input, reaction, movement, stride, pose);
  const plants = plantLimbs(input, reaction, movement, stride, pose);
  const aiming = poseAim(input, reaction, movement, stride, pose, arms);
  const effects = applyRecoil(input, reaction, movement, pose, arms);
  const falls = stepFall(input, reaction, movement, pose, plants);
  if (input.profile.flyer && cfg.fly && !reaction.collapsed) {
    // THE FLYER places every joint too, at its own height; the root only says where over the floor.
    const shot = sig.shot && sig.shot.type !== 'burn' ? sig.shot : null;
    const body = stepFlyerBody(state.flyer ?? makeFlyerBody(), {
      dt: input.dt, root: movement.wander.pos, yaw: movement.bodyYaw, joints, cmd: cfg.fly,
      hit: shot && { dirWorld: shot.dirWorld, heavy: shot.type === 'blast' },
    });
    body.targets.forEach((p, i) => { pose.targets[i] = p; });
    plants.kicks.length = 0;
    const out = finishFrame({ input, reaction, movement, stride, pose, arms, plants, aiming, effects, falls: { ...falls, poseActive: true } });
    return { ...out, state: { ...out.state, flyer: body.state } };
  }
  if (!movement.stalker) return finishFrame({ input, reaction, movement, stride, pose, arms, plants, aiming, effects, falls });
  // THE STALKER places every joint himself: the walk above still runs (its state stays warm) but none of it is drawn.
  const { before, vel, turn } = movement.stalker, shot = sig.shot && sig.shot.type !== 'burn' ? sig.shot : null;
  const body = stepStalker(before, {
    dt: input.dt, root: cfg.stalk?.cling?.at ?? movement.wander.pos, yaw: movement.bodyYaw, turn, vel, joints, missing: sig.missing,
    cmd: cfg.stalk ?? { mode: 'prowl', phase: 0 },
    hit: shot && { dirWorld: shot.dirWorld, heavy: shot.type === 'blast', at: shot.woundWorld },
    ...(cfg.floorAt ? { floorAt: cfg.floorAt } : {}), ...(input.profile.stalkerForm ? { form: input.profile.stalkerForm } : {}),
  });
  body.targets.forEach((p, i) => { pose.targets[i] = p; });
  plants.kicks.length = 0;
  const out = finishFrame({ input, reaction, movement, stride, pose, arms, plants, aiming, effects, falls: { ...falls, poseActive: true } });
  if (cfg.stalk?.cling) out.frame.tilt = cfg.stalk.cling.tilt;
  return { ...out, state: { ...out.state, stalker: body.state } };
}
