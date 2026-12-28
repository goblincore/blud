// src/lab/sdf-zombie/soldier-pace.ts
//
// How fast an agile soldier takes the move he has been given, and which way he faces while he makes it.
//
// The brain and the encounter director both hand out destinations; this is the one place that turns either into a
// run or a combat walk. Running, he faces where he is going: a man does not sprint sideways. Pure.
import type { Vec3 } from './types';

export const PACE = {
  /** A move at least this long is worth a run, and he drops out of it this close to its end (m). */
  runFrom: 1.7,
  runUntil: 0.55,
  /** Closer to the player than this he keeps his eyes and gun on them (m). */
  faceOffRange: 1.5,
  /** Out of a run, he does not break into the next for this long (s): running he faces his way, walking the player. */
  dwell: 0.5,
  /** Into a run, he turns his way only after this long (s): a start cut short does not swing him round and back. */
  turnAfter: 0.15,
  /** Share of his walking speed while he fires on the move. */
  firingWalk: 0.8,
} as const;

export interface PaceInput {
  self: { x: number; z: number };
  target: Vec3 | null;
  /** The end of the route, when `target` is only its next corner. */
  goal?: Vec3 | null;
  /** Seconds since he last broke into or out of a run. */
  sinceTurn?: number;
  halt: boolean;
  weaponUp: boolean;
  player: { x: number; z: number } | null;
  /** Hunting a player he cannot see: always at a run, however short the leg to the next corner. */
  hunting: boolean;
  /** Walking home or stepping out of a comrade's way: never a run. */
  easy: boolean;
}

export interface PaceOutput { running: boolean; runSpeed?: number; faceHeading?: number }

export function soldierPace(wasRunning: boolean, input: PaceInput, speeds: { walkSpeed: number; runSpeed: number }): PaceOutput {
  const { self, target } = input;
  if (!target || input.halt || input.easy) return { running: false };
  if (input.weaponUp) return { running: false, runSpeed: speeds.walkSpeed * PACE.firingWalk };
  const dx = target[0] - self.x, dz = target[2] - self.z, dist = Math.hypot(dx, dz);
  const left = input.goal ? Math.max(dist, Math.hypot(input.goal[0] - self.x, input.goal[2] - self.z)) : dist;
  const near = !!input.player && Math.hypot(input.player.x - self.x, input.player.z - self.z) < PACE.faceOffRange;
  const rested = wasRunning || (input.sinceTurn ?? Infinity) >= PACE.dwell;
  const running = !near && rested && (input.hunting || left > (wasRunning ? PACE.runUntil : PACE.runFrom));
  if (!running) return { running: false, runSpeed: speeds.walkSpeed };
  return { running, runSpeed: speeds.runSpeed, ...(dist > 0.1 && (input.hunting || !input.player || (wasRunning && (input.sinceTurn ?? Infinity) >= PACE.turnAfter)) ? { faceHeading: Math.atan2(dx, dz) } : {}) };
}
