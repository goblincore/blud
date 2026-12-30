// src/lab/sdf-zombie/mauler-motion.test.ts
//
// Measure Iron Mauler foot and claw contact on its authored rig.

import { describe, expect, it } from 'vitest';
import { RAKE_TUNING } from './attack';
import { buildFromBlob } from './body-normal-bake/regions';
import { characterEntry } from './character-registry';
import { rotateYaw } from './gait';
import { makeMotionJoints, makeMotionState, stepMotion, type MotionConfig, type MotionSignals } from './motion';
import { motionProfileFor } from './motion-profile';
import { bindRig } from './rig-bind';
import { len, sub } from './vec';
import { makeRng } from './wander';
import { makeMaulerRehearsal } from './webgpu/enemy-mind';

const iron = characterEntry('mauler-iron');
const body = buildFromBlob(iron.src);
const joints = makeMotionJoints(body, bindRig(body).rig.restPose)!;
const idx = joints.index;
const bounds = { minX: -10, maxX: 10, minZ: -10, maxZ: 10 };
const intact = { armL: false, armR: false, legL: false, legR: false };
const calm: MotionSignals = {
  dt: 1 / 60, shot: null, fire: false, wounded: intact, severed: [], missing: intact,
  headAlive: true, forcedCollapse: false, freshWounds: [],
};
const idle: MotionConfig = { enabled: true, wander: false, profile: iron.profile };

describe('Iron Mauler', () => {
  it.each([30, 60])('braces alternating hands opposite the support foot at pursuit speed (%i Hz)', hz => {
    expect(motionProfileFor('mauler-iron')).toBe(iron.profile);
    const rng = makeRng(7);
    let state = makeMotionState(7, [0, 0, 0]);
    state.wander.target = [0, 0, 8];
    const cfg = { ...idle, wander: true, faceHeading: 0 };
    let points = joints.base.map(pos => ({ pos, prev: pos, pinned: false }));
    let atSpeed = 0;
    const planted = { L: 0, R: 0 };
    for (let i = 0; i < 2 * hz; i++) {
      const next = stepMotion(state, joints, cfg, { ...calm, dt: 1 / hz }, points, bounds, rng);
      state = next.state;
      if (i === hz - 1) atSpeed = state.wander.pos[2];
      const pose = next.frame.restPose;
      for (const side of ['L', 'R'] as const) {
        const wrist = idx[`hand${side}`];
        const elbow = pose[idx[`elbow${side}`]]!;
        const hand = pose[wrist]!;
        const [upper, fore] = joints.arm[side];
        expect(len(sub(elbow, pose[idx[`shoulder${side}`]]!))).toBeCloseTo(upper, 5);
        expect(len(sub(hand, elbow))).toBeCloseTo(fore, 5);
        if (i < hz || hand[1] > .318 || points[wrist]!.pos[1] > .318) continue;
        expect(next.frame.posePins).toContain(wrist);
        expect(state[side === 'L' ? 'plantR' : 'plantL'].phase).toBe('stance');
        expect(len(sub(hand, points[wrist]!.pos))).toBeLessThan(.005);
        planted[side]++;
      }
      points = pose.map((pos, j) => ({ pos, prev: points[j]!.pos, pinned: false }));
    }
    expect(Math.min(planted.L, planted.R)).toBeGreaterThanOrEqual(2);
    expect(state.wander.pos[2] - atSpeed).toBeCloseTo(1.92, 1);
  });

  it.each(['travel', 'turn'])('plants a support foot through real %s without stretching either leg', mode => {
    const travel = mode === 'travel';
    const rng = makeRng(7);
    let state = makeMotionState(7, [0, 0, 0]);
    state.wander.target = [0, 0, 8];
    const cfg = { ...idle, wander: travel, faceHeading: travel ? 0 : Math.PI / 2 };
    let stretch = 0, slip = 0, reach = 0;
    const lifted = new Set<string>();
    let points = joints.base.map(pos => ({ pos, prev: pos, pinned: false }));
    for (let i = 0; i < 150; i++) {
      const before = state;
      const next = stepMotion(state, joints, cfg, calm, points, bounds, rng);
      state = next.state;
      const pose = next.frame.restPose;
      expect(state.plantL.phase === 'stance' || state.plantR.phase === 'stance').toBe(true);
      for (const side of ['L', 'R'] as const) {
        const hip = pose[idx[`hip${side}`]]!, knee = pose[idx[`knee${side}`]]!, foot = pose[idx[`foot${side}`]]!;
        const [thigh, shin] = joints.leg[side];
        stretch = Math.max(stretch, Math.abs(len(sub(knee, hip)) - thigh), Math.abs(len(sub(foot, knee)) - shin));
        reach = Math.max(reach, len(sub(foot, hip)) / (thigh + shin));
        const plant = state[`plant${side}`], old = before[`plant${side}`];
        if (plant.phase === 'swing') {
          if (foot[1] - joints.groundY > .05) lifted.add(side);
        } else {
          expect(next.frame.posePins).toContain(idx[`foot${side}`]);
          slip = Math.max(slip, Math.abs(foot[1] - joints.groundY));
          if (i > 0 && old.phase === 'stance') slip = Math.max(slip, len(sub(foot, old.plantPoint)));
        }
      }
      points = pose.map((pos, j) => ({ pos, prev: points[j]!.pos, pinned: false }));
    }
    expect(lifted.size).toBe(2);
    expect(stretch).toBeLessThan(1e-5);
    expect(reach).toBeLessThan(.97); // Keep flex in the knee even at the end of the stride.
    expect(slip).toBeLessThan(1e-5);
    expect(state.bodyYaw).toBeCloseTo(cfg.faceHeading, 4);
    if (travel) expect(state.wander.pos[2]).toBeGreaterThan(2);
    else expect(state.wander.pos).toEqual([0, 0, 0]);
  });

  it.each(['R', 'L'] as const)('puts the %s hand on the mark at the contact phase, at any heading', side => {
    for (const yaw of [0, .7, -Math.PI / 2, Math.PI]) {
      const state = makeMotionState(7, [2, 0, -3]);
      state.bodyYaw = state.wander.heading = yaw;
      const attack = { variant: 'rake' as const, side, phase: RAKE_TUNING.strikeEnd };
      const { frame } = stepMotion(state, joints, { ...idle, attack }, calm, [], bounds, makeRng(7));
      const hand = idx[`hand${side}`];
      const [x, , z] = rotateYaw(sub(frame.restPose[hand]!, state.wander.pos), -yaw);
      expect(frame.posePins).toContain(hand);
      expect(Math.abs(x)).toBeLessThan(.13);
      expect(Math.abs(z - 1.34)).toBeLessThan(.11);
    }
  });

  it('releases the footwork and rake on collapse', () => {
    const cfg: MotionConfig = { ...idle, attack: { variant: 'rake', side: 'R', phase: RAKE_TUNING.strikeEnd } };
    const state = stepMotion(makeMotionState(7, [0, 0, 0]), joints, cfg, calm, [], bounds, makeRng(7)).state;
    const fall = { ...calm, forcedCollapse: true };
    const next = stepMotion(state, joints, cfg, fall, [], bounds, makeRng(7));
    expect(next.frame.collapsed).toBe(true);
    expect(next.state.footwork).toBeUndefined();
    expect(next.frame.posePins).toBeUndefined();
    expect(next.frame.restPose).toEqual(stepMotion(state, joints, idle, fall, [], bounds, makeRng(7)).frame.restPose);
  });

  it('rehearses both claws in place without hurting the viewer', () => {
    const mind = makeMaulerRehearsal();
    const sides = new Set<string>();
    for (let i = 0; i < 180; i++) {
      const out = mind.step({
        dt: calm.dt, self: { x: 0, z: 0, room: 1, yaw: 0 }, player: { x: 1, z: 0, room: 1 },
        alerted: false, hasToken: false, drift: 0, roll: .4, rollDrift: .5,
      });
      expect(out).toMatchObject({ halt: true, faceHeading: 0, target: null, contact: false });
      expect(out.advance ?? null).toBeNull();
      if (out.attack?.variant === 'rake' && out.attack.phase >= RAKE_TUNING.strikeEnd) sides.add(out.attack.side);
    }
    expect(sides.size).toBe(2);
  });
});
