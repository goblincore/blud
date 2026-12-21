// src/lab/sdf-zombie/rig-bind/bends.ts
//
// Install elbow and knee stops only on intact limb chains.

import type { BuildResult } from '../build-body';
import type { Vec3 } from '../types';
import type { RigState } from '../rig';
import { cross, dot, len, normalize, scale as vscale, sub } from '../vec';
import type { JointIndex } from './contract';
import { armBoneName, KEY_EPS } from './joints';

/** ZOMBIE KNEE SPIKE (2026-11-02, owner: the free-ragdoll knee "always looks weird"). How far (rad) a shin may leave
 *  its knee's hinge plane: the rig has no twist, so this stands in for the hip's rotation. Measured before it: knees
 *  buckled 60-80° sideways. */
export const KNEE_PLANE_SLACK = 20 * Math.PI / 180;

export function bindBends(body: BuildResult, rig: RigState, indexOf: JointIndex): void {
  // Only intact upper-arm/forearm chains get an elbow stop. Dead distal
  // prims retain bone metadata for wound anchoring, so bone names alone
  // cannot tell us whether the joint is still attached.
  rig.bends = [];
  const live = (name: string) => body.prims.some(p => p.bone === name && !p.dead &&
    (p.op === undefined || p.op === 'add') && len(sub(p.b, p.a)) > KEY_EPS &&
    body.clusters[p.cluster]?.alive);
  // The mirrored shoulders establish the authored body's lateral axis.
  // Flexion is toward body-forward, not toward the rest forearm: its inward
  // carrying angle otherwise lets sideways motion mask backward extension.
  const leftShoulderName = armBoneName(body, 'upper', 'l');
  const rightShoulderName = armBoneName(body, 'upper', 'r');
  const leftShoulder = leftShoulderName ? body.bones.get(leftShoulderName)?.head : undefined;
  const rightShoulder = rightShoulderName ? body.bones.get(rightShoulderName)?.head : undefined;
  const bodyForward = leftShoulder && rightShoulder
    ? normalize(cross(sub(leftShoulder, rightShoulder), [0, 1, 0])) : [0, 0, 1] as Vec3;
  for (const side of ['l', 'r'] as const) {
    const upperName = armBoneName(body, 'upper', side), foreName = armBoneName(body, 'fore', side);
    if (!upperName || !foreName) continue;
    const upper = body.bones.get(upperName), fore = body.bones.get(foreName);
    if (!upper || !fore || !live(upperName) || !live(foreName)) continue;
    const restUpper = normalize(sub(upper.tail, upper.head));
    const restPole = normalize(sub(bodyForward, vscale(restUpper, dot(bodyForward, restUpper))));
    if (len(restPole) < 1e-8) continue; // no forward flexion axis for this rest arm
    // The live hinge (joint audit 2026-11-05), as the knee's: the shoulder-to-shoulder line, so the stop rolls with
    // the chest. The pole carried by the yaw alone pointed off the true front on a corpse lying or twisted, and the
    // stop let elbows fold backward (in 44-48 of 48 probe deaths for a moment). No plane limit: the upper arm rolls
    // far. Corpses only (axisWhenDown): the live arm's swings and grips were tuned on the yaw pole.
    const sl = leftShoulder, sr = rightShoulder;
    const hinge = sl && sr && indexOf(sl) !== indexOf(sr) ? { axis: [indexOf(sl), indexOf(sr)] as const,
      axisSign: dot(cross(restUpper, sub(sr, sl)), restPole) < 0 ? -1 : 1, axisWhenDown: true } : {};
    rig.bends.push({ root: indexOf(upper.head), mid: indexOf(upper.tail),
      end: indexOf(fore.tail), restUpper, restPole, maxFlex: 150 * Math.PI / 180, ...hinge });
  }
  // Knee stops — the same hinge, but the shin folds BACKWARD (pole =
  // -bodyForward). Without it the collapse's hip↔foot rope only caps the
  // length, so a falling corpse's knees could snap through the wrong way.
  for (const side of ['l', 'r'] as const) {
    const thighName = `thigh.${side}`, shinName = `shin.${side}`;
    const thigh = body.bones.get(thighName), shin = body.bones.get(shinName);
    if (!thigh || !shin || !live(thighName) || !live(shinName)) continue;
    const restUpper = normalize(sub(thigh.tail, thigh.head));
    const back = vscale(bodyForward, -1);
    const restPole = normalize(sub(back, vscale(restUpper, dot(back, restUpper))));
    if (len(restPole) < 1e-8) continue;
    // The live hinge: the hip-to-hip line, so the stop rolls with the pelvis (rig.ts RigBendConstraint.axis).
    const hips = [body.bones.get('thigh.l')?.head, body.bones.get('thigh.r')?.head];
    const hinge = hips[0] && hips[1] ? { axis: [indexOf(hips[0]), indexOf(hips[1])] as const,
      axisSign: dot(cross(restUpper, sub(hips[1], hips[0])), restPole) < 0 ? -1 : 1, planeSlack: KNEE_PLANE_SLACK, plants: true } : {};
    rig.bends.push({ root: indexOf(thigh.head), mid: indexOf(thigh.tail),
      end: indexOf(shin.tail), restUpper, restPole, maxFlex: 150 * Math.PI / 180, ...hinge });
  }
}
