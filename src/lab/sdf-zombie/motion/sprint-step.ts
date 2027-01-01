// src/lab/sdf-zombie/motion/sprint-step.ts
//
// Longer, quicker planted steps for a body that outruns its own run gait (the Mauler hunting and charging).
//
// A support is a fixed point on the floor and the body waits when it outruns one (soldier-footwork.ts). At the Mauler's
// authored 0.2 s step and 0.64 m stance that caps it near 3 m/s, and it stutters. So past its run speed the step gets
// longer first, then shorter in time, and lands further ahead, which keeps the support inside the leg's reach.

import type { MotionProfile } from '../motion-profile';

const SPRINT = {
  /** The most ground one step covers (m), about what the Mauler's 0.84 m legs allow. */
  stride: 0.75,
  /** The slowest a step may take (s): the run gait's own. */
  most: 0.2,
  /** How far ahead of the body's travel it lands (steps), and the widest it stands (m), at full sprint. */
  scale: 1.5, span: 1.02,
  /** The most further ahead it lands while he picks up speed. */
  gain: 1.55,
} as const;

/** Step length (s), landing scale and stance span for a body going `speed` and picking up to `wanted`, or undefined when
 *  neither is past the run gait's own speed. */
export function sprintStep(profile: MotionProfile, speed: number, wanted: number): { sec: number; scale: number; span: number } | undefined {
  const top = Math.max(speed, wanted), over = top - Math.max(profile.cruise, profile.runBand.to);
  if (!(over > 0.05)) return undefined;
  const k = Math.min(1, over);
  // Picking up speed, the foot has to land where the faster body will need it.
  const gain = Math.min(SPRINT.gain, top / Math.max(speed, 0.5));
  return { sec: Math.min(SPRINT.most, SPRINT.stride / top), scale: (1.28 + (SPRINT.scale - 1.28) * k) * gain, span: 0.64 + (SPRINT.span - 0.64) * k };
}
