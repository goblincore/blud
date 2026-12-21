// src/lab/sdf-zombie/gait/prowl.ts
//
// Goblin walks, runs, prowls and weapon-carrying variants.

import { SOLDIER_WALK } from '../gait-curves/soldier-walk';
import { SOLDIER_RUN } from '../gait-curves/soldier-run';
import { type GaitProfile, SHAMBLE } from './profile';

/** The zombie SHAMBLE with the arms on a HELD GUN: the goblin's INTERIM gait while it carries the player's shotgun
 *  (goblin refinement phase 3, 2026-10-02). Phase 4 gives the goblin its own gait; until then the legs are still the
 *  zombie's shamble and only the arms change. motion.ts takes the arm style from the GAIT (pickArmStyle), never from
 *  MotionProfile.armStyle (see GLIDE_CARRY), so a gun carrier needs a carry-style gait. armSwing 0.03: the carry table
 *  owns the arms and the swing is only the sway the hands pick up from the body. */
export const SHAMBLE_CARRY: GaitProfile = { ...SHAMBLE, name: 'shamble-carry', armStyle: 'carry', armSwing: 0.03 };

/** The goblin's SCAMPER (owner, 2026-10-02: "scheming scamper"; goblin refinement phase 4a, spec
 *  docs/superpowers/specs/2026-10-02-goblin-gait-design.md): quick short light steps on a stooped body. CURVE MODE on the
 *  soldier's sampled walk, whose stride shape (thigh and knee angles per phase, hip bob) is normalised by leg length, so
 *  the goblin's 0.73 m legs (thigh 0.379 + shin 0.353, against the soldier's 0.84) just work. In curve mode strideLen,
 *  footLift, kneeBend, kneeLift, kneeTrack, footPush, stanceDuty and bobAmp are UNUSED for the legs and root (see CURVE
 *  MODE in march.ts), so the character is cadence, lean, sway and arms. To use a hand-authored goblin walk instead, run a
 *  skinned clip through `npm run gait:curves` and put it in `curves`; nothing else changes. */
export const GOBLIN_WALK: GaitProfile = {
  ...SHAMBLE,
  name: 'goblin-walk',
  // 1.31 Hz: the soldier's 0.9375 x 1.4. A pendulum's period goes with sqrt(length), so 0.73/0.84 alone gives x1.07; the
  // scamper is the rest. At the clip's travel 0.888 leg-lengths and duty 0.625 this implies 0.888 x 0.7323 x 1.31 / 0.625 =
  // 1.36 m/s (motion-profile.ts takes its cruise from it). Eyeballed starting value: tune in the turntable.
  // 2026-10-11: the goblin grew 1.3077x (1.30 m to 1.70 m, legs 0.56 m to 0.7323 m); cadence is x0.874 (a pendulum's period
  // goes with the root of its length), eyeballed, tune in the turntable. It was 1.5 Hz at 1.30 m.
  strideFreq: 1.31,
  curves: SOLDIER_WALK,
  // The stoop. The .blob already hunches at rest, so this is commitment toward the heading. 8 read as an upright soldier
  // in the first walk frames (2026-10-02, walk-40/55/70 side): 12 is eyeballed from them, the owner's "scheming" is a
  // forward-hunched creature.
  torsoLean: 12,
  // 0.033 and 0.039 below are the metre figures of the 1.30 m goblin (0.025, 0.03) x 1.3077 (2026-10-11): both are metres, not angles.
  swayAmp: 0.033,
  shoulderSway: 0.45,
  // The carry table owns the arms (the shotgun); this only rides the shoulders.
  armSwing: 0.039,
  asymJitter: 0.08,
  // 0.4 (owner, 2026-10-02: "his head leans a bit too much to the side"). Measured by the ear-line in the held walk and
  // run (every 4 frames over a cycle): at 1 the head rolled +-9.5 / +-11 degrees, at 0.3 +-2.3 / +-2.9, so 0.4 should be
  // about +-3 / +-4 (roll is linear in it) with a little life left. The hips keep their full sway.
  upperSway: 0.4,
  armStyle: 'carry',
};

/** The goblin's run: the soldier's run curves at a higher cadence and a deeper lean. 1.84 Hz on the clip's travel 0.663
 *  and duty 0.281 implies 0.663 x 0.7323 x 1.84 / 0.281 = 3.18 m/s (the soldier's run is 2.97 on a 2.04 m body: a small
 *  creature's legs are quick). Eyeballed starting values. 2026-10-11: the goblin grew 1.3077x; cadence is x0.874 (a
 *  pendulum's period goes with the root of its length), eyeballed, tune in the turntable. It was 2.1 Hz at 1.30 m. */
export const GOBLIN_RUN: GaitProfile = {
  ...GOBLIN_WALK,
  name: 'goblin-run',
  strideFreq: 1.84,
  curves: SOLDIER_RUN,
  torsoLean: 18,
  shoulderSway: 0.5,
  armSwing: 0.04,
};

/** The butcher's prowl (characters/butcher.blob): the shamble's reaching zombie arms on a QUICK digitigrade step.
 *  WHY ITS OWN CADENCE: a planted foot holds while the body travels cruise x stance time. The shamble at the
 *  butcher's 1.45 m/s (1.05 Hz, duty 0.62) travels 0.86 m per stance, past what the leg can sweep (hip-to-hock
 *  0.75 m at rest, 0.90 m straight: about 0.54 m of floor at hock height), so every stride dragged the leg dead
 *  straight and the zigzag went flat (butcher-blob.test.ts measured it). 1.8 Hz at duty 0.55 is 0.44 m per
 *  stance: a quick, springy, animal step that keeps the knee bowed. */
export const PROWL: GaitProfile = {
  ...SHAMBLE,
  name: 'prowl',
  strideFreq: 1.8,
  stanceDuty: 0.55,
  strideLen: 0.36,
  // A high, clear lift: the hock and the long metatarsal come up together (the gait drives `toe` with the foot).
  footLift: 0.20,
  footPush: 0.05,
  kneeBend: 0.12,
  kneeLift: 0.06,
  bobAmp: 0.03,
  swayAmp: 0.035,
};

/** The flayer's prowl: PROWL at 2.0 Hz for its faster 1.55 m/s cruise (0.43 m per stance; at PROWL's 1.8 Hz the
 *  knee flattened to 27 mm off the hip-to-hock line, butcher-blob.test.ts). */
export const PROWL_QUICK: GaitProfile = { ...PROWL, name: 'prowl-quick', strideFreq: 2.0 };

/** The imp's prowl: PROWL_QUICK with LOOSE arms (2026-11-02, owner: the zombie's stiff outstretched arms were wrong
 *  for him, "less stiff and lower arms and more fluid"). The upper arm hangs a little forward (0.30 rad, not the
 *  mummy's 1.42 at the horizon) with the forearm cocked 45 deg forward and down, talons ready by the thighs (at 0.55
 *  and -0.65 the forearms still stood level at the chest and read as the reach), and each arm swings 0.42 rad
 *  against its leg as he walks; a deeper bob and sway carry them. Still the reach style, so the throw's and the
 *  claw's arcs add to it as they do to the zombie's. */
export const IMP_PROWL: GaitProfile = {
  ...PROWL_QUICK,
  name: 'imp-prowl',
  reachPitch: 0.30,
  reachElbowDrop: -0.50,
  reachShoulderUp: 0,
  reachBobAmp: 0.045,
  reachSwayAmp: 0.035,
  reachSwing: 0.42,
};

/** The deadeye's prowl: PROWL with CARRY arms (motion.ts takes the arm style from the gait, so a gunner needs a
 *  carry gait; the pistol's carry owns the right arm and the left swings). */
export const PROWL_CARRY: GaitProfile = { ...PROWL, name: 'prowl-carry', armStyle: 'carry', armSwing: 0.03 };
