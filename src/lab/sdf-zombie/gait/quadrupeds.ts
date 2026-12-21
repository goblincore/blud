// src/lab/sdf-zombie/gait/quadrupeds.ts
//
// Four-limb profiles for walking, dragging, stalking and waddling.

import { type GaitProfile, SHAMBLE } from './profile';

/** The GOREHOUND's walk (characters/gorehound.blob): a heavy QUADRUPED. The
 *  arms are its front legs ('foreleg': walked like legs on the hind clock a
 *  quarter-stride later, a dog's lateral-sequence walk, LH LF RH RF), and
 *  motion.ts plants both pairs. Quick, short steps (2.0 Hz): every stance is
 *  locked to the floor while the root travels, so at 1.3 m/s a stance covers
 *  1.3 x 0.55 / 2.0 = 0.36 m, which the near-vertical foreleg (0.59 m drop,
 *  0.65 m chain) only survives because each swing LANDS 0.18 m ahead
 *  (landAhead) and the stance straddles the shoulder. The weight is in the
 *  root: a deep bob and a forward rock at each footfall, little side sway
 *  (four legs do not waddle). */
export const GOREHOUND: GaitProfile = {
  ...SHAMBLE,
  name: 'gorehound',
  strideFreq: 2.0,
  stanceDuty: 0.55,
  strideLen: 0.30,
  landAhead: 0.6,
  footLift: 0.13,
  footPush: 0.05,
  kneeBend: 0.08,
  kneeLift: 0.05,
  kneeTrack: 0.5,
  elbowBow: 0.07,
  swayAmp: 0.022,
  shoulderSway: 0.6,
  bobAmp: 0.03,
  rockAmp: 0.018,
  headBob: 0.4,
  armSwing: 0,
  elbowFlex: 0,
  asymJitter: 0.08,
  armStyle: 'foreleg',
  forePhase: 0.25,
  torsoLean: 0,
};

/** The GUTCRAWLER's drag (characters/gutcrawler.blob): no legs, two arms, a grub body behind. The arms are
 *  'foreleg's on the L/R clocks with forePhase 0, so they alternate: one lifts high (footLift 0.16) and reaches,
 *  lands a little ahead (landAhead 0.35: further and the planted arm started each haul at full stretch, a straight
 *  stick), plants, and the body is hauled past it until the elbow folds right up (0.57 -> 0.23 m shoulder-to-fist)
 *  while the other reaches. Slow (0.9 Hz) and long in the stance: each pull is a haul. Judge it travelling
 *  (blob-turntable BLOB_WALK_TRAVEL=1): on the treadmill a planted fist is never hauled past and the arms read
 *  straight. Owner, 2026-10-23: "so stiff" -> the elbow pole, the chest roll, the surge and the body wave below. */
export const CRAWL_DRAG: GaitProfile = {
  ...SHAMBLE,
  name: 'crawl-drag',
  strideFreq: 0.9,
  stanceDuty: 0.6,
  strideLen: 0.30,
  landAhead: 0.35,
  footLift: 0.16,
  footPush: 0.06,
  kneeBend: 0.06,
  kneeLift: 0.04,
  kneeTrack: 0.5,
  elbowBow: -0.06,
  // Elbows up and out over the shoulders while the paw hauls (motion.ts poles the planted arm's IK this way).
  elbowPole: [0.7, 0.7, -0.15],
  crawlRoll: 0.06,
  swayAmp: 0.02,
  shoulderSway: 0,
  bobAmp: 0.008,
  // The SURGE: the root runs ahead and falls back twice a cycle, once per haul, so the body lurches forward on each
  // pull instead of gliding at a constant speed.
  rockAmp: 0.05,
  headBob: 0.8,
  armSwing: 0,
  elbowFlex: 0,
  asymJitter: 0.12,
  armStyle: 'foreleg',
  forePhase: 0,
  torsoLean: 0,
  // The body wave (owner, 2026-10-23: "so stiff"): the chest swings toward the hauling arm, the hips counter-swing,
  // and the three tail segments whip after them (gait.ts undulate). It replaces the gibbet-style hemSwing lash, which
  // swung the one-bone tail as a rigid needle.
  undulate: 0.07,
};

/** The GIBBET's stalk (characters/gibbet.blob): the gorehound's four-beat
 *  'foreleg' walk on long spindly legs, slower and higher-stepping, a cage
 *  carried at the hip line. The frame barely bobs; the meat does the moving
 *  (the sac is the `hem` pendulum and lags every step on its own). */
export const GIBBET_STALK: GaitProfile = {
  ...GOREHOUND,
  name: 'gibbet-stalk',
  // 0.11: the first pass's 0.08 swung the cage ~9 cm, which read in numbers
  // and not in the frames (owner: "animation will be important for this one").
  hemSwing: 0.11,
  strideFreq: 1.5,
  stanceDuty: 0.6,
  strideLen: 0.36,
  landAhead: 0.6,
  // Spider steps: each foot lifted high and set down on its point.
  footLift: 0.22,
  kneeBend: 0.12,
  kneeLift: 0.10,
  elbowBow: 0.12,
  swayAmp: 0.03,
  bobAmp: 0.025,
  rockAmp: 0.02,
};

/** The CEREBRAX's stride (characters/cerebrax.blob): a boss brain carried on four long spider legs. The gibbet's
 *  four-beat stalk on legs four times its size, so slower (a big body takes big, unhurried steps) and longer, each
 *  foot lifted high and set down on its point. Its knees ride HIGH: both pairs are poled up and out (the arms'
 *  `elbowPole`, the legs' `kneePole`), so a planted leg folds like a spider's, never like a dog's. The frame barely
 *  bobs; the brain does the moving (it pulses, and turns in its ring to aim). */
export const CEREBRAX_STRIDE: GaitProfile = {
  ...GIBBET_STALK,
  name: 'cerebrax-stride',
  hemSwing: 0,
  strideFreq: 0.9,
  stanceDuty: 0.65,
  strideLen: 0.55,
  landAhead: 0.6,
  footLift: 0.40,
  footPush: 0.05,
  kneeBend: 0.0,
  kneeLift: 0.25,
  elbowBow: 0.0,
  swayAmp: 0.03,
  bobAmp: 0.03,
  // No roll: the frame is rigid (MotionProfile.rigidFrame drops the trunk's per-joint offsets anyway).
  rockAmp: 0,
  headBob: 0.2,
  elbowPole: [0.6, 0.8, 0.15],
  kneePole: [0.6, 0.8, -0.15],
};

/** THE CHAIR's waddle (characters/chair.blob): how you walk a heavy chair
 *  across a floor, by rocking it corner to corner. A PACE (forePhase 0): the
 *  two legs on one side lift together while the chair tips onto the other
 *  pair, so the whole throne rolls side to side and the sitter's head lolls
 *  with it. Short legs, short low steps; the sway and rock are the read. */
export const CHAIR_WADDLE: GaitProfile = {
  ...GOREHOUND,
  name: 'chair-waddle',
  forePhase: 0,
  strideFreq: 1.6,
  stanceDuty: 0.6,
  strideLen: 0.22,
  landAhead: 0.5,
  footLift: 0.09,
  footPush: 0.03,
  kneeBend: 0.05,
  kneeLift: 0.04,
  elbowBow: 0.05,
  swayAmp: 0.045,
  shoulderSway: 0.3,
  bobAmp: 0.02,
  rockAmp: 0.05,
  headBob: 0.8,
};
