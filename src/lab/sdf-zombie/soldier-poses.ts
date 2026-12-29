// src/lab/sdf-zombie/soldier-poses.ts
//
// How an agile soldier fires a burst: shouldered, low, kneeling, or walking with the gun at his ribs.
//
// The brain picks one as he takes aim (soldier-brain.ts) and keeps it for the burst. The body side is motion/agile.ts
// (hips, trunk, feet) and the `hipFire` carry. Pure.

export type FirePose = 'stand' | 'low' | 'kneel' | 'hip';

/** Closer to the player than this he fights on his feet (m): low down he is only an easy target. */
export const UPRIGHT_WITHIN = 2.6;

/** The pose he should be in now: down low, he comes up as the player gets close, and stays up for that burst. */
export const heldPose = (pose: FirePose | null, dist: number): FirePose | null =>
  (pose === 'low' || pose === 'kneel') && dist < UPRIGHT_WITHIN ? 'stand' : pose;

/** How likely each is by distance to the player (m). Far off he makes himself small; up close he stays on his feet. */
const WEIGHTS: readonly { within: number; of: Record<FirePose, number> }[] = [
  { within: UPRIGHT_WITHIN, of: { stand: 3, low: 0, kneel: 0, hip: 2 } },
  { within: 4.4, of: { stand: 2, low: 2, kneel: 1, hip: 1.6 } },
  { within: Infinity, of: { stand: 0.7, low: 2, kneel: 2.6, hip: 2 } },
];

export const FIRE_POSES = {
  /** The pose he used last is this much less likely. */
  repeat: 0.3,
  /** Firing on the move: how far he means to walk (m), and the closest he walks up to the player. */
  walk: 2.4,
  walkUntil: 2,
  /** Judging one pose: every soldier uses this (`__sdfGame.setFirePose`). null = pick. */
  only: null as FirePose | null,
};

export function setFirePose(pose: string | null = null): FirePose | null {
  if (pose !== null && !Object.hasOwn(WEIGHTS[0]!.of, pose)) throw new Error(`fire pose: ${Object.keys(WEIGHTS[0]!.of).join(', ')} or null`);
  return FIRE_POSES.only = pose as FirePose | null;
}

/** A temperament's taste: each pose's odds times this (soldier-temperament.ts). */
export type PoseBias = Readonly<Record<FirePose, number>>;

export function pickFirePose(dist: number, roll: number, last: FirePose | null, bias: PoseBias | null = null, only: FirePose | null = FIRE_POSES.only): FirePose {
  if (only) return only;
  const { of } = WEIGHTS.find(w => dist < w.within) ?? WEIGHTS.at(-1)!;
  const odds = (Object.keys(of) as FirePose[]).map(p => [p, of[p] * (bias?.[p] ?? 1) * (p === last ? FIRE_POSES.repeat : 1)] as const);
  let left = roll * odds.reduce((sum, [, w]) => sum + w, 0);
  for (const [pose, w] of odds) if ((left -= w) < 0) return pose;
  return 'stand';
}

/** Which way a firing walk goes, along (+1 = at the player) and across the line to them. `tooClose` 0 = he never backs off. */
export function firingWalk(dist: number, tooClose: number, drift: -1 | 1, until: number = FIRE_POSES.walkUntil): { along: number; across: number; metres: number } {
  if (tooClose > 0 && dist < tooClose + 0.6) return { along: -1, across: 0, metres: FIRE_POSES.walk };
  const room = dist - until;
  return room > 0.9 ? { along: 1, across: 0, metres: Math.min(FIRE_POSES.walk, room) } : { along: 0, across: drift, metres: FIRE_POSES.walk };
}
