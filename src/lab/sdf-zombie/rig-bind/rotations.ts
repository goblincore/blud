// src/lab/sdf-zombie/rig-bind/rotations.ts
//
// Compute and cache segment rotations for one pose, including trunk roll during collapse.

import type { Vec3 } from '../types';
import type { Quat } from '../vec';
import type { RigPoint } from '../rig';
import { segmentQuat } from '../rig-frames';
import { cross, dot, len, normalize, scale as vscale, sub } from '../vec';
import type { PrimBind } from './contract';

/** The rotation taking the rest frame (bone direction, width line) to the live one, or null when either width line
 *  runs along its bone. The width line only fixes the roll about the bone. */
function frameRotation(restDir: Vec3, restLat: Vec3, dir: Vec3, lat: Vec3): Quat | null {
  const basis = (d: Vec3, l: Vec3): [Vec3, Vec3, Vec3] | null => {
    const x = normalize(d), k = dot(l, x), y0 = sub(l, vscale(x, k)), ly = len(y0);
    if (len(d) < 1e-9 || ly < 1e-6) return null;
    const y = vscale(y0, 1 / ly);
    return [x, y, cross(x, y)];
  };
  const r = basis(restDir, restLat), w = basis(dir, lat);
  if (!r || !w) return null;
  // M = W R^T, as rows m[i][j] = sum_k W_k[i] R_k[j].
  const m = [0, 1, 2].map(i => [0, 1, 2].map(j => w[0][i]! * r[0][j]! + w[1][i]! * r[1][j]! + w[2][i]! * r[2][j]!));
  const tr = m[0]![0]! + m[1]![1]! + m[2]![2]!;
  let q: Quat;
  if (tr > 0) {
    const sq = Math.sqrt(tr + 1) * 2;
    q = [(m[2]![1]! - m[1]![2]!) / sq, (m[0]![2]! - m[2]![0]!) / sq, (m[1]![0]! - m[0]![1]!) / sq, 0.25 * sq];
  } else if (m[0]![0]! > m[1]![1]! && m[0]![0]! > m[2]![2]!) {
    const sq = Math.sqrt(1 + m[0]![0]! - m[1]![1]! - m[2]![2]!) * 2;
    q = [0.25 * sq, (m[0]![1]! + m[1]![0]!) / sq, (m[0]![2]! + m[2]![0]!) / sq, (m[2]![1]! - m[1]![2]!) / sq];
  } else if (m[1]![1]! > m[2]![2]!) {
    const sq = Math.sqrt(1 + m[1]![1]! - m[0]![0]! - m[2]![2]!) * 2;
    q = [(m[0]![1]! + m[1]![0]!) / sq, 0.25 * sq, (m[1]![2]! + m[2]![1]!) / sq, (m[0]![2]! - m[2]![0]!) / sq];
  } else {
    const sq = Math.sqrt(1 + m[2]![2]! - m[0]![0]! - m[1]![1]!) * 2;
    q = [(m[0]![2]! + m[2]![0]!) / sq, (m[1]![2]! + m[2]![1]!) / sq, 0.25 * sq, (m[1]![0]! - m[0]![1]!) / sq];
  }
  const l = Math.hypot(q[0], q[1], q[2], q[3]);
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}

export function poseRotations(pos: readonly RigPoint[], bodyYaw: number, trunkFollow: number) {
  // Every rib/vertebra on an axial segment uses the same rotation. Derive it
  // once per applyRig call; a cache lasting across calls would retain a stale
  // pose after Verlet, yaw changes, or a collapse. Check restDir too because
  // callers can supply custom bindings for the same pair of rig points.
  const rotations = new Map<number, { restDir: Vec3; q: Quat }>();
  const rotationOf = (frame: { head: number; tail: number; restDir: Vec3 }): Quat => {
    const key = frame.head * pos.length + frame.tail;
    const cached = rotations.get(key);
    const r = frame.restDir;
    if (cached && cached.restDir[0] === r[0] && cached.restDir[1] === r[1] && cached.restDir[2] === r[2]) return cached.q;
    const dir = normalize(sub(pos[frame.tail]!.pos, pos[frame.head]!.pos));
    const q = segmentQuat(r, dir, bodyYaw);
    rotations.set(key, { restDir: r, q });
    return q;
  };
  const yawRotation: Quat = [0, Math.sin(bodyYaw / 2), 0, Math.cos(bodyYaw / 2)];
  // THE LYING TRUNK (owner playtest 2026-11-02: "an orb around his midsection"): torso flesh turned only with the
  // yaw, so on a corpse lying flat each ellipsoid kept standing up and its offset kept pointing at the sky — a ball
  // of flesh above the belly. As the corpse's head lets go (headFollow) the trunk prims turn with their bone instead.
  // A hand's orb had the same fault: it hung off the tip in the standing frame and drifted 15 cm off a dead soldier's
  // wrist ("his orb hands seem detached").
  const trunkRotation = (frame: NonNullable<PrimBind['lieFrame']>): Quat => {
    const b = (frame.lat && frame.restLat && frameRotation(frame.restDir, frame.restLat,
      sub(pos[frame.tail]!.pos, pos[frame.head]!.pos), sub(pos[frame.lat[1]]!.pos, pos[frame.lat[0]]!.pos))) || rotationOf(frame);
    if (trunkFollow >= 1) return b;
    const a = yawRotation, sgn = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1;
    const m: Quat = [0, 1, 2, 3].map(k => a[k]! * (1 - trunkFollow) + b[k]! * sgn * trunkFollow) as unknown as Quat;
    const l = Math.hypot(m[0], m[1], m[2], m[3]);
    return [m[0] / l, m[1] / l, m[2] / l, m[3] / l];
  };
  return { rotationOf, trunkRotation, yawRotation };
}
