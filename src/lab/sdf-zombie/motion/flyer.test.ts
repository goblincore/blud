import { describe, expect, it } from 'vitest';
import type { FlyCommand } from '../flyer-brain';
import type { Vec3 } from '../types';
import type { MotionJoints } from './joints';
import { FLYER_BODY, makeFlyerBody, stepFlyerBody } from './flyer';

const names = ['pelvis', 'hips', 'head', 'hem', 'hem2', 'hem3'];
const joints = {
  names, index: Object.fromEntries(names.map((n, i) => [n, i])),
  base: [[0, 1.4, 0], [0, 1.47, 0], [0, 1.5, 0.1], [0, 1.25, -0.14], [0, 1.1, -0.3], [0, 1.05, -0.45]],
} as unknown as MotionJoints;
const command = (c: Partial<FlyCommand>): FlyCommand => ({ mode: 'drift', phase: 0, y: 1.6, vel: [0, 0, 0], face: null, aim: 0, glow: 0.5, ...c });
function run(cmd: (t: number) => Partial<FlyCommand>, sec: number, hit: { dirWorld: Vec3; heavy: boolean } | null = null) {
  let state = makeFlyerBody(), targets: Vec3[] = [];
  for (let i = 0; i < sec * 60; i++) ({ state, targets } = stepFlyerBody(state, { dt: 1 / 60, root: [0, 0, 0], yaw: 0, joints, cmd: command(cmd(i / 60)), hit: i === 0 ? hit : null }));
  return { state, targets, at: (n: string) => targets[names.indexOf(n)]! };
}

describe('the flyer’s body', () => {
  it('rides at the height its mind flies at', () => {
    expect(run(() => ({ y: 2.1 }), 0.5).at('pelvis')[1]).toBeCloseTo(2.1);
  });

  it('rears back in the windup and drops its brow to charge', () => {
    expect(run(t => ({ mode: 'windup', phase: t / 0.7 }), 0.7).state.pitch).toBeLessThan(-FLYER_BODY.rear * 0.8);
    expect(run(() => ({ mode: 'charge', vel: [0, 0, 10] }), 0.3).state.pitch).toBeGreaterThan(FLYER_BODY.lunge * 0.8);
  });

  it('drags its spine behind it, never stretched', () => {
    const still = run(() => ({}), 1), fast = run(() => ({ mode: 'charge', vel: [0, 0, 10] }), 1);
    expect(fast.at('hem3')[2]).toBeLessThan(still.at('hem3')[2] - 0.05);
    const link = Math.hypot(...fast.at('hem2').map((v, k) => v - fast.at('hem')[k]!));
    expect(link).toBeCloseTo(Math.hypot(0.15, 0.16), 2);
  });

  it('ends its tumble level', () => {
    const { at } = run(t => ({ mode: 'stunned', phase: Math.min(1, t / 1.35) }), 1.4);
    expect(at('head')[1]).toBeGreaterThan(at('pelvis')[1]);
    expect(Math.abs(at('head')[0])).toBeLessThan(0.02);
  });
});
