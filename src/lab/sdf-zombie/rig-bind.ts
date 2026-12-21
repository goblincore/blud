// src/lab/sdf-zombie/rig-bind.ts
//
// Bind a built body to a Verlet rig and apply its pose to flesh, bones and kit frames.
// See rig-bind/README.md for binding and posing paths.

export type { HeadRigid, BoneFrame, BoundRig, RigidTip } from './rig-bind/contract';
export { HEM_REST_SCALE, HEM_HELD_SCALE } from './rig-bind/joints';
export { KNEE_PLANE_SLACK } from './rig-bind/bends';
export { pinTips } from './rig-bind/tips';
export { bindRig } from './rig-bind/bind';
export { applyRig } from './rig-bind/apply';
export { refitClusters } from './rig-bind/bounds';
export { HEAD_RIGID_TUNING, headQuatOf } from './rig-bind/head-pose';
export { kitFrames } from './rig-bind/kit';
export { morphedRest } from './rig-bind/morphed-rest';
export { kickHem, impulseAt } from './rig-bind/impulses';
