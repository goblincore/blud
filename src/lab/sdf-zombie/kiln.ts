// src/lab/sdf-zombie/kiln.ts
//
// THE KILN's measurements and temper (characters/kiln.blob): the imp's stalker body and brain, stood upright.
//
// He shares every line of motion/stalker.ts and stalk-brain.ts with the thin imp; only these numbers differ. He walks at
// you on his hind legs, and goes down on his hands for a short rush, to load a leap, and when he is knocked down.
import { STALKER, type StalkerForm } from './motion/stalker';
import { STALK, type StalkTuning } from './stalk-brain';

/** The throw's length (s) and the phase the ball leaves his hand: a 0.77 s tell against the imp's 0.56 s. */
const THROW = { sec: 1.5, fireAt: 0.51 } as const;

export const KILN_FORM: StalkerForm = {
  ...STALKER,
  // Heavier: slower to start, to stop and to turn.
  accel: 11, brake: 12, turnRate: 6,
  fours: { hips: 0.80, chest: 0.75, back: -0.32 },
  reared: { hips: 0.955, back: -0.07, pitch: 0.26 },
  lane: { feet: 0.165, hands: 0.43 },
  reach: { feet: 0.06, hands: 0.10, lowFeet: 0.24, lowHands: 0.16 },
  crouch: { hips: 0.28, chest: 0.32 },
  reel: { hit: 0.36, other: 0.68, belly: 0.36 },
  blow: { up: 1.4, limb: 0.26, wrench: 1.6 },
  stride: { walk: 1.16, run: 1.6 },
  upright: {
    // Elbows out and bent, claws carried at the height of his belly: hands ready, not hanging.
    hang: [0.45, -0.50, 0.30],
    swing: 0.17, sway: 0.045, bob: 0.022, counter: 0.17, heel: 0.27,
    // The tell has two beats. Both claws go to the burning split in his belly and he folds over them (0.16); then the
    // right one comes out with the fire, up and back behind his head, his chest thrown open and the left arm pointing
    // at you (0.42). The whip is short (0.53), and carries him forward and across.
    throwR: [[0, [-0.45, -0.50, 0.30]], [0.14, [-0.07, -0.40, 0.42]], [0.21, [-0.07, -0.40, 0.42]], [0.42, [-0.46, 0.50, -0.24]],
      [0.45, [-0.47, 0.51, -0.26]], [0.53, [-0.12, 0.34, 0.62]], [0.62, [0.18, -0.26, 0.60]], [0.76, [0.10, -0.50, 0.36]], [1, [-0.45, -0.50, 0.30]]],
    throwL: [[0, [0.45, -0.50, 0.30]], [0.14, [0.09, -0.42, 0.40]], [0.21, [0.10, -0.42, 0.40]], [0.42, [0.40, 0.14, 0.60]],
      [0.53, [0.60, -0.16, 0.04]], [0.70, [0.52, -0.42, 0.02]], [1, [0.45, -0.50, 0.30]]],
    pitch: [[0, 0], [0.14, 0.24], [0.20, 0.24], [0.42, -0.36], [0.45, -0.38], [0.54, 0.40], [0.66, 0.46], [1, 0]],
    turn: [[0, 0], [0.16, 0.05], [0.42, -0.72], [0.45, -0.75], [0.54, 0.45], [0.66, 0.58], [1, 0]],
  },
};

export const KILN_STALK: StalkTuning = {
  ...STALK,
  // He keeps to the floor: the walls are the thin one's.
  crawl: undefined,
  walk: 1.1, run: 5.2,
  // He comes closer than the imp and waits less: he leans on you.
  range: { near: 2.6, far: 5 },
  watch: { least: 0.2, most: 0.55 },
  upright: { pace: 1.85, burst: { sec: 0.8, cooldown: 4.5, chance: 0.5, beyond: 3.6 } },
  leap: { ...STALK.leap, min: 2.6, max: 6, loadSec: 0.55, speed: 7.6, cooldown: 4.2, first: 2, touch: 1.1, missSec: 0.7 },
  throw: { min: 3, sec: THROW.sec, fireAt: THROW.fireAt, cooldown: 2.1, first: 0.7 },
  claw: { reach: 1.75, sec: 0.72, hitAt: 0.5, cooldown: 0.9 },
};

/** A direct hit from his fireball (the imp's is FIREBALL.playerDamage, 14): a bigger ball, easier to see coming. */
export const KILN_BALL = { damage: 18, size: 1.45 } as const;
