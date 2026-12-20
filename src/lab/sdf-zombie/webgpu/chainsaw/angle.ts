// src/lab/sdf-zombie/webgpu/chainsaw/angle.ts
//
// Chooses a chainsaw blade plane from meaningful changes in the player's aim, without reacting to tiny jitter.
import type { Vec3 } from '../../types';
import { levelNormal } from './contact';

const dot = (a: Vec3, b: Vec3) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
const wrapPlane = (a: number) => { while (a > Math.PI/2) a -= Math.PI; while (a < -Math.PI/2) a += Math.PI; return a; };

export interface SawAngle { angle: number; previousAim: Vec3 | null }
export function makeSawAngle(): SawAngle { return { angle: 0, previousAim: null }; }
/** Angle measured from a level cut; moving aim in either direction on a line chooses the same plane. */
export function stepSawAngle(s: SawAngle, aim: Vec3, dt: number): SawAngle {
  if (!s.previousAim || !(dt > 0)) return { ...s, previousAim: aim };
  const up = levelNormal(aim), right = cross(aim, up);
  const d: Vec3 = [aim[0]-s.previousAim[0], aim[1]-s.previousAim[1], aim[2]-s.previousAim[2]];
  const x = dot(d, right), y = dot(d, up);
  if (Math.hypot(x, y) / dt < 0.06) return { ...s, previousAim: aim };
  const target = Math.atan2(y, x);
  const change = wrapPlane(target - s.angle);
  return { angle: wrapPlane(s.angle + change * (1 - Math.exp(-dt / 0.12))), previousAim: aim };
}
/** Unit plane normal, perpendicular to the aim. */
export function sawAngleNormal(aim: Vec3, angle: number): Vec3 {
  const up = levelNormal(aim), right = cross(aim, up), c = Math.cos(angle), s = Math.sin(angle);
  return [up[0]*c-right[0]*s, up[1]*c-right[1]*s, up[2]*c-right[2]*s];
}

/** Roll of a local blade face about its local bar to match a world plane. Parent matrix is column-major, including
 *  any non-uniform view-model FOV scale. A normal is pulled back with its transpose, not a world quaternion. */
export function bladeRollForWorldPlane(face: Vec3, axis: Vec3, normal: Vec3, matrix: ArrayLike<number>): number | null {
  const worldAxis: Vec3 = [matrix[0]! * axis[0] + matrix[4]! * axis[1] + matrix[8]! * axis[2],
    matrix[1]! * axis[0] + matrix[5]! * axis[1] + matrix[9]! * axis[2],
    matrix[2]! * axis[0] + matrix[6]! * axis[1] + matrix[10]! * axis[2]];
  const axisLen = Math.hypot(...worldAxis);
  if (axisLen < 1e-9) return null;
  const worldUnit: Vec3 = [worldAxis[0]/axisLen, worldAxis[1]/axisLen, worldAxis[2]/axisLen];
  const k = dot(normal, worldUnit);
  const n: Vec3 = [normal[0]-k*worldUnit[0], normal[1]-k*worldUnit[1], normal[2]-k*worldUnit[2]];
  const local: Vec3 = [matrix[0]!*n[0]+matrix[1]!*n[1]+matrix[2]!*n[2],
    matrix[4]!*n[0]+matrix[5]!*n[1]+matrix[6]!*n[2], matrix[8]!*n[0]+matrix[9]!*n[1]+matrix[10]!*n[2]];
  if (Math.hypot(...local) < 1e-9) return null;
  return Math.atan2(dot(axis, cross(face, local)), dot(face, local));
}

/** Roll of the complete tool about local +Z, with a preferred side of the blade.
 * Keep a little overlap at the ends of the arc. Aim jitter at that boundary must
 * not make the user repeatedly turn the saw over. */
export interface SawRoll { angle: number; goal: number }
export const GRIP_MIN = -0.85, GRIP_MAX = 2.48;
export function stepSawRoll(
  previous: SawRoll, target: number | null, carry: number, rev: number, held: boolean, dt: number,
): SawRoll {
  if (rev <= 0) return { angle: carry, goal: carry };
  if (!(dt > 0)) return previous;
  let goal = previous.goal;
  if (held && target !== null) {
    // Follow the same side of the plane until it would put the handles out of
    // reach. Then roll back through the available arc to the equivalent side.
    goal += wrapPlane(target - goal);
    if (goal < GRIP_MIN) goal += Math.PI;
    if (goal > GRIP_MAX) goal -= Math.PI;
  }
  const lean = rev * rev * (3 - 2 * rev);
  const delta = carry + (goal - carry) * lean - previous.angle;
  const limit = 12 * dt;
  return { angle: previous.angle + Math.max(-limit, Math.min(limit, delta)), goal };
}
