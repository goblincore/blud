// src/lab/sdf-zombie/motion.ts
//
// Expose the character motion API. Follow stepMotion in motion/step.ts and see motion/README.md for tests.

export {
  MOTION_TUNING, FLOOR_EASE_MPS, FALL_DROP_M, FALL_GRAVITY, LEDGE_RELEASE_M, FIRE, STANDING_RIG,
  SUBSTEP_TUNING, planSubSteps,
} from './motion/tuning';
export { type MotionJoints, makeMotionJoints } from './motion/joints';
export {
  type RecoilState, type MotionState, makeMotionState, type MotionConfig, type MotionSignals,
  type MotionFrame,
} from './motion/contract';
export { judderLevel } from './motion/reaction';
export { stepMotion } from './motion/step';
export { corpseLift, applyFloorContact, releasedRestScale } from './motion/floor-contact';
