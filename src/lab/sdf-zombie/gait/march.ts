// src/lab/sdf-zombie/gait/march.ts
//
// Soldier patrol and run profiles with sampled leg curves, plus the stalking walk.

import { SOLDIER_WALK } from '../gait-curves/soldier-walk';
import { SOLDIER_RUN } from '../gait-curves/soldier-run';
import { type GaitProfile, SHAMBLE } from './profile';

// CURVE MODE: MARCH and RUN carry a sampled reference clip (curves), and
// when the caller passes the body's rest leg vectors the knee/foot offsets
// and hip bob are rebuilt from those curves — strideLen, footLift, kneeBend,
// kneeLift, kneeTrack, footPush, stanceDuty and bobAmp are then UNUSED for
// the legs and root (they only remain as the no-limbs fallback).

/** An upright patrol walk: gun carried low, short quiet steps. */
export const MARCH: GaitProfile = {
  ...SHAMBLE,
  name: 'march',
  strideFreq: SOLDIER_WALK.freq,
  curves: SOLDIER_WALK,
  // 0.34, not the 0.45 first shipped: on 0.84 m legs a 0.45 reach nearly
  // straightens the swing leg (same lesson as RUN's strideLen).
  strideLen: 0.34,
  footLift: 0.10,
  footPush: 0.06,
  stanceDuty: 0.58,
  bobAmp: 0.02,
  rockAmp: 0.01,
  swayAmp: 0.03,
  shoulderSway: 0.35,
  armSwing: 0.06,
  asymJitter: 0.08,
  armStyle: 'carry',
  torsoLean: 0,
};

/** A run: long stride, real foot lift, a flight phase in the bob, a lean. */
export const RUN: GaitProfile = {
  ...SHAMBLE,
  name: 'run',
  strideFreq: SOLDIER_RUN.freq,
  curves: SOLDIER_RUN,
  // The first cut ran 0.75 m strides on 0.84 m legs, so the swing leg had to
  // STRAIGHTEN to reach and the run read as stiff-legged stretching (owner,
  // 2026-09-05: "he doesn't bend his knees"). A runner's reach is well under
  // half the leg; the speed reads from cadence and the lean, not the reach.
  strideLen: 0.42,
  // Knees high and well FORWARD of the hip->ankle line: the bow is what the
  // verlet folds the leg around, so it has to be big enough to be seen.
  footLift: 0.28,
  footPush: 0.10,
  stanceDuty: 0.45,
  kneeBend: 0.26,
  kneeLift: 0.14,
  kneeTrack: 0.35,
  bobAmp: 0.04,
  rockAmp: 0.02,
  swayAmp: 0.03,
  shoulderSway: 0.5,
  armSwing: 0.10,
  asymJitter: 0.06,
  armStyle: 'carry',
  torsoLean: 12,
};

/** The bride's STALK: the soldier's march clip slowed and lengthened for her
 *  long legs, with a hip sway the `hem` pendulum picks up and a slight
 *  forward lean. Carry-style arms (the sword owns them). */
export const STALK: GaitProfile = {
  ...MARCH,
  name: 'stalk',
  strideFreq: MARCH.strideFreq * 0.8,
  strideLen: 0.42,
  swayAmp: 0.06,
  shoulderSway: 0.2,
  bobAmp: 0.015,
  torsoLean: 2.3, // degrees (gait.ts converts); ~0.04 rad
  armSwing: 0.02,
};
