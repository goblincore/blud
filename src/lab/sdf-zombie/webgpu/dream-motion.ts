// src/lab/sdf-zombie/webgpu/dream-motion.ts
//
// Snapshot posed body regions for the dream renderer and map them back to the same actor at capture.

import type { Vec3, ClusterInfo } from '../types';
import { qFromAxisAngle, qMul, type Quat } from '../vec';

export const MAX_ACTORS = 10;
export const MAX_REGIONS = MAX_ACTORS * 6;
// Two matrices, blend/count/clip, then three vec4s per region. See Frame in dream.wgsl.ts.
export const FRAME_FLOATS = 36 + MAX_REGIONS * 12;

export interface DreamActor {
  id: number;
  zombie?: boolean;
  regions: { limb: ClusterInfo['limb']; center: Vec3; radius: number; orientation: Quat }[];
}

export function snapshotActor(id: number, clusters: readonly ClusterInfo[], yaw: number, head: Quat | null): DreamActor {
  const body = qFromAxisAngle([0, 1, 0], yaw);
  // The simulation updates pose arrays in place during inference.
  return { id, regions: clusters.filter(c => c.alive).map(c => ({
    limb: c.limb, center: [...c.center], radius: c.radius + 0.025,
    orientation: c.limb === 'head' && head ? [...head] : body,
  })) };
}

export function packMotion(out: Float32Array, current: DreamActor[], captured: DreamActor[], tagParts = false) {
  let count = 0;
  for (const actor of current.slice(0, MAX_ACTORS)) {
    const slot = captured.findIndex(a => a.id === actor.id);
    const previous = captured[slot];
    for (const part of actor.regions) {
      const before = previous?.regions.find(p => p.limb === part.limb);
      const at = 36 + count++ * 12;
      out.set(part.center, at);
      out[at + 3] = part.radius;
      // Zero belongs to static geometry. A new limb has no valid source pixel.
      // High nibble identifies the captured limb for reusable projections.
      const tag = tagParts && before ? 16 * (previous!.regions.indexOf(before) + 1) : 0;
      out[at + 7] = before ? tag + slot + 1 : -1;
      if (!before) continue;
      out.set(before.center, at + 4);
      const [x, y, z, w] = part.orientation;
      out.set(qMul(before.orientation, [-x, -y, -z, w]), at + 8);
    }
  }
  out[33] = count;
}
