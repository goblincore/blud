// src/lab/sdf-zombie/gait/heavy.ts
//
// Stomping, gliding and hovering profiles for heavy or robed characters.

import { type GaitProfile, SHAMBLE } from './profile';

/** The ogre's heavy stomp: a 2.2 m brute carrying a chainsaw. PROCEDURAL
 *  (no clip curves) — the shamble's machinery re-tuned for weight rather than
 *  decay. Slower cadence and longer stance than the shamble (each step is a
 *  commitment), a high knee and a clear lift-and-plant, a deep footfall bob and a wide side-to-side roll — the weight
 *  swinging over each planted leg is what reads as HEAVY. Arms are 'carry':
 *  the saw's carry pose owns them, so armSwing only rides the shoulders. */
export const STOMP: GaitProfile = {
  ...SHAMBLE,
  name: 'stomp',
  // 0.80, not the shamble's 1.05: a heavier body's natural cadence is slower,
  // and at 0.8 Hz every footfall lands on its own beat of the bob.
  strideFreq: 0.80,
  stanceDuty: 0.64,
  // 0.42 on 1.0 m legs. 0.30 was the first cut and in a side-on strip the
  // feet never visibly left the hips' footprint (2026-09-22): a heavy walk
  // reads through a CLEAR lift-and-plant, not a shuffle.
  strideLen: 0.42,
  // The knee comes UP and forward before the foot comes down — the stomp.
  // Push-back drag stays small because he is not shuffling.
  footLift: 0.17,
  footPush: 0.05,
  kneeBend: 0.14,
  kneeLift: 0.09,
  // The roll: wider hip sway than the shamble with the shoulders following
  // most of it (0.75) rather than counter-rotating, so the whole mass lurches
  // onto the planted leg.
  swayAmp: 0.075,
  shoulderSway: 0.75,
  // Deep bob and a forward rock at each footfall: the impact.
  bobAmp: 0.055,
  rockAmp: 0.035,
  headBob: 0.35,
  armSwing: 0.04,
  asymJitter: 0.10,
  armStyle: 'carry',
  // The hunch is authored in the .blob's rest pose; the lean adds only a
  // little more commitment toward the heading.
  torsoLean: 6,
};

/** The tallow's stomp (characters/tallow.blob): STOMP's heavy lift-and-plant with REACH arms at a zero rest pitch.
 *  STOMP carries its arms ('carry'), and the swing's arm pivot runs only for the reach style (motion.ts), so on STOMP
 *  the tallow's arms ignored every attack: the imp's throw and the volley's brace both rendered as a statue
 *  (2026-11-14). Pitch 0 is the authored hang (his gorilla arms, the cannons low and ahead); each arm swings 0.16 rad
 *  against its leg as he walks, a heavy ape's sway, and the brace (attack.ts) raises them on top. The legs WADDLE:
 *  short steps and a wide side-to-side rock, for 0.54 m stumps. */
export const TALLOW_STOMP: GaitProfile = {
  ...STOMP,
  name: 'tallow-stomp',
  armStyle: 'reach',
  reachPitch: 0,
  reachElbowDrop: 0,
  reachShoulderUp: 0,
  reachBobAmp: 0.030,
  reachSwayAmp: 0.030,
  reachSwing: 0.16,
  // THE WADDLE on stumps (owner, fifth look: shorter legs). STOMP's 0.42 m stride and 0.17 lift are for 1.0 m legs;
  // his are 0.54. Short steps, a low lift, and the whole mass rocking from side to side onto each planted leg.
  strideLen: 0.24,
  footLift: 0.09,
  kneeBend: 0.08,
  kneeLift: 0.04,
  swayAmp: 0.10,
  shoulderSway: 0.85,
  rockAmp: 0.025,
};

/** The cultist's GLIDE: the shamble with the legs hidden. Under a floor-length
 *  robe the shamble's stride pushed the knees up to 14 cm outside the skirt
 *  cone (cultist-blob.test.ts measures it) and a thigh broke the cloth in
 *  side-on frames. Short, quick, low steps keep the legs inside the robe, and
 *  a figure that moves without visibly walking is the creepier read anyway.
 *  The upper body (reach arms, sway, bob) is the shamble's, untouched. */
export const GLIDE: GaitProfile = {
  ...SHAMBLE,
  name: 'glide',
  strideFreq: 1.25,
  strideLen: 0.18,
  footLift: 0.06,
  footPush: 0.04,
  kneeBend: 0.05,
  kneeLift: 0,
};

/** GLIDE with the arms on a HELD GUN (the cultist's tommy gun): the carry
 *  table owns the arms, as STOMP does for the ogre's saw. motion.ts takes the
 *  arm style from the GAIT (pickArmStyle), never from MotionProfile.armStyle,
 *  so a gunner needs a carry-style gait. */
export const GLIDE_CARRY: GaitProfile = { ...GLIDE, name: 'glide-carry', armStyle: 'carry', armSwing: 0.03 };

/** HOVER: a legless floater (the teratoma, teratoma.blob) drifting on nothing. There are no legs to drive (gait.ts's
 *  leg() gives a missing chain zero offsets, and motion.ts skips plants without feet), so the gait is all ROOT: a slow
 *  deep heave (one bob per stride at 0.35 strides/s, ~3 s a breath), a lazy sideways drift and a forward nod, with
 *  the little arms dangling on a weak swing. The step fields are zeroed so nothing reads as walking. */
export const HOVER: GaitProfile = {
  ...SHAMBLE,
  name: 'hover',
  strideFreq: 0.35,
  bobPerStride: 1,
  swayPerStride: 0.5,
  bobAmp: 0.08,
  swayAmp: 0.06,
  rockAmp: 0.025,
  strideLen: 0,
  footLift: 0,
  footPush: 0,
  kneeBend: 0,
  kneeLift: 0,
  armStyle: 'swing',
  armSwing: 0.05,
  elbowFlex: 0.03,
  headBob: 0,
};
