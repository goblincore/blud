// src/lab/sdf-zombie/soldier-temperament.ts
//
// One lean per soldier: he rushes, he works round your side, or he plants himself and fires.
//
// A temperament is only tuning over SOLDIER_TUNING (soldier-brain.ts) plus where the encounter director sends him while
// another man has the firing lane. Same states, same half-second aim warning. Pure.
import { SOLDIER_TUNING, type SoldierTuning } from './soldier-brain';

export type Temperament = 'rush' | 'flank' | 'plant';
const ALL: readonly Temperament[] = ['rush', 'flank', 'plant'];

export const TEMPERAMENT_TUNING: Record<Temperament, SoldierTuning> = {
  // Comes straight in, fires on the walk, and does not give ground.
  rush: {
    ...SOLDIER_TUNING, preferredRange: 1.9, rangeSlack: 0.5, moveDistance: 3.8, retreat: false, minCooldownSec: 0.3, refireRoll: 0.55,
    poseBias: { stand: 1, low: 0.4, kneel: 0, hip: 3 },
  },
  // Never twice from the same spot: a burst, then a run round the player's side.
  flank: {
    ...SOLDIER_TUNING, preferredRange: 3.1, flankArc: 1.25, moveDistance: 3.6, moveSec: 2, refireRoll: 0.2, arriveFire: 0.95,
    poseBias: { stand: 1.5, low: 1, kneel: 0.3, hip: 1 },
  },
  // Stands off, gets low, and fires longer bursts with a longer pause to punish. Gives ground if you walk in on him.
  plant: {
    ...SOLDIER_TUNING, preferredRange: 5, rangeSlack: 0.9, tooClose: 2.2, moveDistance: 2.6, strafe: false,
    burstMin: 3, burstMax: 4, settleSec: 0.35, minCooldownSec: 0.9, refireRoll: 0.95, poseBias: { stand: 0.6, low: 1.5, kneel: 2, hip: 0 },
  },
};

/** Where the director posts a man who has no firing lane (encounter-director.ts). */
export interface FiringSpots {
  /** Distance from the player (m), and the distance past which he is moved in at all. */
  range: number;
  stay: number;
  /** Bearings off his own, seen from the player (rad). */
  angles: readonly number[];
  /** Take the first open bearing in the order given, not the nearest spot; mirrored for even ids, so each man keeps to
   *  his own side. */
  wide?: boolean;
}

export const TEMPERAMENT_SPOTS: Record<Temperament, FiringSpots> = {
  rush: { range: 2.4, stay: 3, angles: [0, -0.5, 0.5, -1, 1] },
  flank: { range: 3.2, stay: 4.5, angles: [-1.3, 1.3, -0.9, 0.9, -0.5, 0.5, 0], wide: true },
  plant: { range: 5, stay: 5.9, angles: [0, -0.4, 0.4, -0.8, 0.8] },
};

const debug = { only: null as Temperament | null };

/** Judging one: every soldier takes this lean at once (`__sdfGame.setTemperament`). null = each his own. */
export function setTemperament(name: string | null = null): Temperament | null {
  if (name !== null && !ALL.includes(name as Temperament)) throw new Error(`temperament: ${ALL.join(', ')} or null`);
  return debug.only = name as Temperament | null;
}

/** A soldier's lean, from his actor id: three men spawned together are one of each. */
export const temperamentOf = (id: number): Temperament => debug.only ?? ALL[((id % 3) + 3) % 3]!;
