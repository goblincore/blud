// src/lab/sdf-zombie/rig-bind/tilt.ts
//
// A body on a wall or a ceiling (RigState.tilt). Everything that poses flesh, bones and kit takes a body's turn as one yaw
// about the vertical. So such a body is first stood up, its points turned back by the tilt about the world's origin, then
// posed as always, and the posed body is turned onto its surface. Without a tilt nothing here runs.

import type { BuildResult } from '../build-body';
import type { Primitive, Vec3 } from '../types';
import type { BoneFrame3 } from '../rig-frames';
import type { BoundRig } from './contract';
import { refitClusters } from './bounds';
import { qMul, qRotate, type Quat } from '../vec';

/** The same rig stood up: no tilt left on it. */
export function uprightRig(bound: BoundRig, tilt: Quat): BoundRig {
  const back: Quat = [-tilt[0], -tilt[1], -tilt[2], tilt[3]];
  const { tilt: _t, ...rig } = bound.rig;
  return { ...bound, rig: { ...rig, points: rig.points.map(p => ({ ...p, pos: qRotate(back, p.pos) })) } };
}

function tiltPrim(p: Primitive, q: Quat, skin: boolean): Primitive {
  const turn = (v: Vec3) => qRotate(q, v);
  return { ...p, a: turn(p.a), b: turn(p.b), stance: q,
    ...(p.bend ? { bend: turn(p.bend) } : {}),
    // A turn about the origin leaves a plane's distance from it alone.
    ...(p.shell ? { shell: { ...p.shell, clipNormal: turn(p.shell.clipNormal) } } : {}),
    // A plain limb carries no turn standing (restPoint swings it from its axis); here it must carry the tilt, or its skin
    // would roll round it as he leaves the floor.
    ...(p.orient ? { orient: qMul(q, p.orient) } : skin ? { orient: q, poseOrient: true } : {}) };
}

export function tiltBody(body: BuildResult, q: Quat): BuildResult {
  const prims = body.prims.map(p => tiltPrim(p, q, true));
  return { ...body, prims, bonePrims: body.bonePrims.map(p => tiltPrim(p, q, false)), clusters: refitClusters(prims, body.clusters) };
}

export function tiltFrames(frames: Map<string, BoneFrame3>, q: Quat): Map<string, BoneFrame3> {
  return new Map([...frames].map(([name, f]) => [name, { pos: qRotate(q, f.pos), quat: qMul(q, f.quat) }]));
}
