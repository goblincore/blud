// src/lab/sdf-zombie/webgpu/dream-motion.ts
//
// Snapshot posed body regions for the dream renderer and map them back to the same actor at capture.

import { MAX_WOUNDS, woundDirToWorld, woundWorldPos, type Wound } from '../damage';
import type { Primitive } from '../types';
import { segmentQuat } from '../rig-frames';
import { jointForBoneEnd } from '../gait/joints';
import type { Vec3, ClusterInfo, ResolvedBone } from '../types';
import { add, len, scale, sub, qFromAxisAngle, qMul, type Quat } from '../vec';

export const MAX_ACTORS = 10;
export const MAX_REGIONS = MAX_ACTORS * 10;
// Two matrices, blend/count/clip, then four vec4s per region. See Frame in dream.wgsl.ts.
// Each region indexes its actor's live wounds. Only the current pose supplies
// these, so replaying an archived look never restores the old actor's injuries.
export const WOUND_RANGES = 36 + MAX_REGIONS * 16;
export const WOUND_DATA = WOUND_RANGES + MAX_REGIONS * 4;
export const MAX_DREAM_WOUNDS = MAX_ACTORS * MAX_WOUNDS;
export const LIGHT_DATA = WOUND_DATA + MAX_DREAM_WOUNDS * 8;
export const CURVE_DATA = LIGHT_DATA + 16; // spot position, axis, color, gate/cone/range
export const SOURCE_EYE = CURVE_DATA + 12; // curve, trim, blood gain + vec4 alignment
export const FRAME_FLOATS = SOURCE_EYE + 4;

interface DreamWound { center: Vec3; halfAxis?: Vec3; radius: number }

export function poseWounds(prims: Primitive[], wounds: readonly Wound[], yaw: number): DreamWound[] {
  const masks: DreamWound[] = [];
  for (const wound of wounds.slice(-MAX_WOUNDS)) {
    if (!prims[wound.primIdx] || wound.radius <= 0) continue;
    const center = woundWorldPos(prims, wound, yaw);
    // On a blade wound radius means half-length. Keep the paint alongside
    // the slot instead of exposing a disk as wide as the whole slash.
    if (wound.shape === 'cut' && wound.cutDir) {
      const halfAxis = scale(woundDirToWorld(prims, wound, wound.cutDir, yaw), wound.radius);
      masks.push({ center, halfAxis, radius: (wound.kerf ?? 0) + 0.012 });
    } else {
      // Leave room for the splash round's flared lip and the wet edge.
      masks.push({ center, radius: wound.radius * (wound.crown ? 1.4 : 1.08) + 0.005 });
    }
  }
  return masks;
}

export interface DreamActor {
  id: number;
  zombie?: boolean;
  wounds?: DreamWound[];
  articulated?: boolean;
  regions: { bone?: string; halfAxis?: Vec3; limb: ClusterInfo['limb']; center: Vec3; radius: number; orientation: Quat }[];
}

export function snapshotActor(id: number, clusters: readonly ClusterInfo[], yaw: number, head: Quat | null): DreamActor {
  const body = qFromAxisAngle([0, 1, 0], yaw);
  // The simulation updates pose arrays in place during inference.
  return { id, regions: clusters.filter(c => c.alive).map(c => ({
    limb: c.limb, center: [...c.center], radius: c.radius + 0.025,
    orientation: c.limb === 'head' && head ? [...head] : body,
  })) };
}

// One transform per long bone keeps the paint attached across bent elbows
// and knees. Ten regions still fit in the high nibble of a saved sample.
const chains = {
  armL: ['upperArm.l', 'foreArm.l'], armR: ['upperArm.r', 'foreArm.r'],
  legL: ['thigh.l', 'shin.l'], legR: ['thigh.r', 'shin.r'],
};

export function poseZombieLimbs(actor: DreamActor, bones: ReadonlyMap<string, ResolvedBone>,
                                joints: { names: readonly string[]; points: Vec3[] }, yaw: number) {
  const regions: DreamActor['regions'] = [];
  for (const part of actor.regions) {
    const limb = part.limb;
    if (limb === 'head' || limb === 'torso') { regions.push(part); continue; }
    const start = regions.length;
    for (const bone of chains[limb]) {
      const rest = bones.get(bone);
      const from = joints.points[joints.names.indexOf(jointForBoneEnd(bone, 'head')!)];
      const to = joints.points[joints.names.indexOf(jointForBoneEnd(bone, 'tail')!)];
      if (!rest || !from || !to) continue;
      const axis = sub(to, from);
      if (len(axis) < 0.001) continue;
      regions.push({ limb, bone, center: scale(add(from, to), 0.5), halfAxis: scale(axis, 0.5),
        radius: limb.startsWith('arm') ? 0.105 : bone.startsWith('shin') ? 0.19 : 0.115,
        orientation: segmentQuat(sub(rest.tail, rest.head), axis, yaw) });
    }
    if (regions.length === start) regions.push(part);
  }
  actor.articulated = true;
  actor.regions = regions;
}

export function packMotion(out: Float32Array, current: DreamActor[], captured: DreamActor[], tagParts = false) {
  let count = 0, woundCount = 0;
  for (const actor of current.slice(0, MAX_ACTORS)) {
    const first = woundCount;
    for (const wound of actor.wounds ?? []) {
      if (woundCount - first === MAX_WOUNDS) break;
      const base = WOUND_DATA + 8 * woundCount++;
      out.set(wound.center, base);
      out[base + 3] = wound.radius;
      out.set(wound.halfAxis ?? [0, 0, 0], base + 4);
    }
    const slot = captured.findIndex(a => a.id === actor.id);
    const previous = captured[slot];
    for (const part of actor.regions) {
      const before = previous?.regions.find(p => p.limb === part.limb && p.bone === part.bone);
      const range = WOUND_RANGES + count * 4;
      out[range] = first;
      out[range + 1] = woundCount;
      const at = 36 + count++ * 16;
      out.set(part.halfAxis ?? [0, 0, 0], at + 12);
      out[at + 15] = actor.articulated ? 1 : 0;
      out.set(part.center, at);
      out[at + 3] = part.radius;
      // Zero belongs to static geometry. A new limb has no valid source pixel.
      // High nibble identifies the captured limb for reusable projections.
      const tag = (tagParts || actor.articulated) && before ? 16 * (previous!.regions.indexOf(before) + 1) : 0;
      out[at + 7] = before ? tag + slot + 1 : -1;
      if (!before) continue;
      out.set(before.center, at + 4);
      const [x, y, z, w] = part.orientation;
      out.set(qMul(before.orientation, [-x, -y, -z, w]), at + 8);
    }
  }
  out[33] = count;
}
