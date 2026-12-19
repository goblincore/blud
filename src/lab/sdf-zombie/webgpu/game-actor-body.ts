// src/lab/sdf-zombie/webgpu/game-actor-body.ts
//
// Keep the live rest body, posed geometry, rig and motion state aligned across actor subsystems.

import { bindRig, applyRig } from '../rig-bind';
import type { Vec3 } from '../types';
import { makeMotionJoints, makeMotionState, type MotionFrame, type MotionJoints, type MotionState } from '../motion';
import type { ActorOptions } from './game-actor-contract';
import type { ActorMelt } from './game-actor-melt';

/** Always read the latest body and rig after a cut or impulse.
 * Feature-specific histories and timers stay with their owners. */
export function createActorBody(opts: ActorOptions) {
  const { body } = opts;
  let bound = bindRig(body);
  // Walking releases the static anchor bindRig pins — rest pull + stance
  // plants carry the body (lab-main's unpinnedRigPoints).
  bound = {
    ...bound,
    rig: { ...bound.rig, points: bound.rig.points.map(p => ({ ...p, pinned: false })) },
  };
  // The body was built standing at `start`, its spawn floor included (translateBody), but motion
  // measures the joints from the floor and adds MotionState.floorY (= start y) back: rebase them, or
  // a body spawned on a 2 m ledge would stand 4 m up. Room levels spawn at y = 0: the array as is.
  const startY = opts.start[1] || 0;
  const mj = makeMotionJoints(body, startY === 0 ? bound.rig.restPose
    : bound.rig.restPose.map(v => [v[0], v[1] - startY, v[2]] as Vec3));
  if (!mj) throw new Error(`zombie ${opts.id}: no motion joints`);
  const joints: MotionJoints = mj;
  let state: MotionState = makeMotionState(opts.seed, opts.start);
  // Starting-phase variety: seed the initial heading so spawns don't parade.
  state = { ...state, wander: { ...state.wander, heading: (opts.seed % 8) * (Math.PI / 4) } };

  const live = {
    state, joints, bound,
    // Severing replaces this rest body but preserves primitive indices.
    current: body,
    // Even a hit before the first step needs the posed head orientation.
    // Stamping against the rest head shifts the first wound when the rig moves.
    posed: applyRig(body, bound, 0),
    bodyYaw: 0,
    lastFrame: null as MotionFrame | null,
    melt: null as ActorMelt | null,
    doomed: false,
    forceCollapseNext: false,
    bakePaused: false,
    damageRevision: 0,
    propReleaseRequested: false,

    markDamage() {
      live.damageRevision++;
      live.bakePaused = false;
    },

    releaseProp(velocity: Vec3 = [0, 0, 0]) {
      if (live.propReleaseRequested) return;
      live.propReleaseRequested = true;
      opts.character?.releaseProp(velocity, opts.seed);
    },
  };
  return live;
}

export type ActorBody = ReturnType<typeof createActorBody>;
