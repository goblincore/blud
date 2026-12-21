// src/lab/sdf-zombie/gait.ts
//
// Generate deterministic body-local rest targets and foot contacts for the Verlet rig.
// See gait/README.md for profiles and the motion pipeline.
//
// +x is body right, +y up, +z forward. Motion rotates offsets by body yaw.
// The solver integrates toward these targets. Only the gait clock and seed carry across steps.

export type { GaitLimbs, GaitState, GaitSkew, ReachPose, GaitPose, GaitStep } from './gait/contract';
export { type GaitJointName, GAIT_JOINTS, jointForBoneEnd, jointNamesForBody, rotateYaw } from './gait/joints';
export { type ArmStyle, GAIT_TUNING, type GaitProfile, SHAMBLE, blendProfiles } from './gait/profile';
export { MARCH, RUN } from './gait/march';
export { STOMP, TALLOW_STOMP, GLIDE, GLIDE_CARRY, HOVER } from './gait/heavy';
export { SHAMBLE_CARRY, GOBLIN_WALK, GOBLIN_RUN, PROWL, PROWL_QUICK, IMP_PROWL, PROWL_CARRY } from './gait/prowl';
export { STALK } from './gait/march';
export { GOREHOUND, CRAWL_DRAG, GIBBET_STALK, CEREBRAX_STRIDE, CHAIR_WADDLE } from './gait/quadrupeds';
export { makeGaitState } from './gait/phase';
export { stepGait } from './gait/step';
