// src/lab/sdf-zombie/collapse.ts
//
// Public collapse state machine and ragdoll constraints for the motion and actor solvers.

export { COLLAPSE_TUNING } from './collapse/tuning';
export {
  type CollapsePhase, type CollapseToughness, toughnessFor, woundMeterScale,
  type MissingLimbs, type CollapseState, makeCollapseState, type CollapseSignal,
  type CollapseStep, stepCollapse,
} from './collapse/state';
export { type RopeLimit, relaxRopeConstraints, collapseRopes } from './collapse/ropes';
export {
  type BraceGroup, type BraceLimit, CORPSE_INTEGRITY, setCorpseIntegrity,
  BRACE_TOLERANCE, braceTolerance, collapseBraces, relaxBraces,
} from './collapse/braces';
export {
  type HipCone, type AnkleRest, HIP_LIMITS, HIP_SPLIT,
  collapseHipCones, relaxHipCones,
} from './collapse/hips';
export { ANKLE_LIMITS, FOOT_CARRY, carryFeet, relaxAnkles } from './collapse/ankles';
export { FOOT_PLANT, type FootPlant, collapseFootPlants, plantFeet, releaseFeet } from './collapse/feet';
export {
  type BodyCapsule, type BodyPair, type CorpseBody, CORPSE_POINT_R,
  BODY_COLLIDE, collapseBody, bodyPairOverlap, relaxBodyCollisions,
} from './collapse/collisions';
export { type SpineCone, SPINE_CONES, relaxSpineCones } from './collapse/spine';
export { FLOOR_GRIP, floorGrip } from './collapse/floor';
