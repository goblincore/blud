// src/lab/sdf-zombie/rig-timestep.test.ts
//
// TIME-CORRECTED VERLET (owner playtest 2026-11-02: bullet-time corpses looped and floated): a rig point
// moves at the same speed whatever the step length, across a change of step, and a shove gives the same
// speed at 0.15x as at 1x.
import { describe, expect, it } from 'vitest';
import { stepRig, type RigState } from './rig';
import { impulseAt, type BoundRig } from './rig-bind';
import type { Vec3 } from './types';

const OPTS = { gravity: [0, 0, 0] as Vec3, damping: 0, iterations: 1, restStiffness: 0 };

function moving(v: Vec3, dt: number): RigState {
  return {
    points: [{ pos: [0, 0, 0], prev: [-v[0] * dt, -v[1] * dt, -v[2] * dt], pinned: false }],
    constraints: [], restPose: [[0, 0, 0]], stepDt: dt,
  };
}

/** Distance covered over `seconds` of sim time in steps of `dt`. */
function travel(rig: RigState, dt: number, seconds: number): number {
  const x0 = rig.points[0]!.pos[0];
  for (let t = 0; t < seconds - 1e-9; t += dt) rig = stepRig(rig, dt, OPTS);
  return rig.points[0]!.pos[0] - x0;
}

describe('stepRig keeps velocity across step lengths', () => {
  it('a point moving at 1 m/s covers 0.1 m in 0.1 s at 1/60 and at 1/300 steps', () => {
    expect(travel(moving([1, 0, 0], 1 / 60), 1 / 60, 0.1)).toBeCloseTo(0.1, 3);
    expect(travel(moving([1, 0, 0], 1 / 400), 1 / 400, 0.1)).toBeCloseTo(0.1, 3);
  });

  it('dropping into bullet time slows the step, not the speed', () => {
    // Launched at 1/60, then stepped at 1/300 (0.15x): still 1 m/s in sim time.
    expect(travel(moving([1, 0, 0], 1 / 60), 1 / 400, 0.1)).toBeCloseTo(0.1, 3);
  });

  it('damping bleeds the same per second at any step', () => {
    const o = { ...OPTS, damping: 0.06 };
    const run = (dt: number) => {
      let r = moving([1, 0, 0], dt);
      for (let t = 0; t < 0.5 - 1e-9; t += dt) r = stepRig(r, dt, o);
      return r.points[0]!.pos[0];
    };
    expect(run(1 / 400)).toBeCloseTo(run(1 / 60), 1);
  });
});

describe('impulseAt is a 60 Hz shove', () => {
  const bound = (dt: number): BoundRig => ({ rig: moving([0, 0, 0], dt) } as unknown as BoundRig);
  it('gives the same speed at 0.15x as at 1x', () => {
    const speed = (dt: number) => {
      const r = impulseAt(bound(dt), [0, 0, 0], [0.05, 0, 0]).rig;
      return (r.points[0]!.pos[0] - r.points[0]!.prev[0]) / dt;
    };
    expect(speed(1 / 400)).toBeCloseTo(speed(1 / 60), 6);
    expect(speed(1 / 60)).toBeCloseTo(3, 6); // 5 cm per 1/60 s
  });
});

describe('a keep-out adds no speed (stepRig KEEP-OUTS ADD NO SPEED)', () => {
  // An arm whose shoulder end sits inside its torso guard, as authored: the guard pushes the hand out, the bone
  // pulls it back, every pass of every step. The push used to move `prev` with the hand, so each pass the bone undid
  // left the hand a little faster into the guard; at a bullet-time step nothing bled it and the speed ran away.
  const arm = (dt: number): RigState => ({
    points: [
      { pos: [0, 0, 0], prev: [0, 0, 0], pinned: true },
      { pos: [0.3, 0, 0], prev: [0.3, 0, 0], pinned: false },
      { pos: [0.03, 0.02, 0], prev: [0.03, 0.02, 0], pinned: true },
    ],
    constraints: [{ a: 0, b: 1, rest: 0.3, stiffness: 1 }],
    restPose: [[0, 0, 0], [0.3, 0, 0], [0.03, 0.02, 0]],
    torsoGuards: [{ point: 2, offset: [0, 0, 0], limbs: [{ a: 0, b: 1, samples: [{ s: 0.1, clearance: 0.1 }] }] }],
    stepDt: dt,
  });
  /** The hand's top speed (m/s) in the last 0.2 s of a second of steps. */
  const speedAtRest = (dt: number): number => {
    let rig = arm(dt), most = 0;
    const n = Math.round(1 / dt);
    for (let i = 0; i < n; i++) {
      rig = stepRig(rig, dt, { ...OPTS, iterations: 4, damping: 0.06 });
      const p = rig.points[1]!;
      if (i >= n * 0.8) most = Math.max(most, Math.hypot(p.pos[0] - p.prev[0], p.pos[1] - p.prev[1], p.pos[2] - p.prev[2]) / dt);
    }
    return most;
  };

  it('a limb its bone holds inside a guard comes to rest, at 1/60 and at a bullet-time step', () => {
    // Before: 46 m/s for ever at 1/60, 202 m/s at 1/300.
    expect(speedAtRest(1 / 60)).toBeLessThan(0.1);
    expect(speedAtRest(1 / 400)).toBeLessThan(0.1);
  });
});
