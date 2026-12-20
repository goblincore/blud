// src/lab/sdf-zombie/collapse/rotation.ts
//
// Rotate a limb around a joint axis or along the shortest arc between two poses.

import type { Vec3 } from '../types';
import { cross, dot as dot3, len, scale } from '../vec';

/** Rotate v about unit axis k by angle (Rodrigues). */
export function rotateAbout(v: Vec3, k: Vec3, angle: number): Vec3 {
  const c = Math.cos(angle), s = Math.sin(angle), kv = cross(k, v), kd = dot3(k, v) * (1 - c);
  return [v[0] * c + kv[0] * s + k[0] * kd, v[1] * c + kv[1] * s + k[1] * kd, v[2] * c + kv[2] * s + k[2] * kd];
}

/** Rotate v by the shortest arc taking unit a to unit b. */
export function arcRotate(v: Vec3, a: Vec3, b: Vec3): Vec3 {
  const c = dot3(a, b);
  if (c > 1 - 1e-9) return v;
  let k = cross(a, b), kl = len(k);
  if (kl < 1e-9) { k = cross(a, Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1]); kl = len(k); return rotateAbout(v, scale(k, 1 / kl), Math.PI); }
  return rotateAbout(v, scale(k, 1 / kl), Math.atan2(kl, c));
}
