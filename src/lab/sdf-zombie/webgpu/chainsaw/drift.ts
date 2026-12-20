// src/lab/sdf-zombie/webgpu/chainsaw/drift.ts
//
// A loaded chain walks along the cut, pulling the shot off the player's aim without turning the camera.
import type { AimPoint, Frustum } from '../free-aim';
import type { Vec3 } from '../../types';
import { dot } from '../../vec';

export const NO_PULL: AimPoint = { x: 0, y: 0 };

/** Offset the actual trace, weapon and crosshair together. The player's original
 * mouse intent stays available for camera steering and for counter-steering. */
export function pulledAim(aim: AimPoint, drift: AimPoint): AimPoint {
  const clamp = (v: number) => Math.max(-1, Math.min(1, v));
  return { x: clamp(aim.x + drift.x), y: clamp(aim.y + drift.y) };
}

export interface BoneResponse { brake: number; run: number }
export const FREE_CHAIN: BoneResponse = { brake: 0, run: 0 };

/** The depth advanced per second falls with the chain speed under load. */
export const biteDrive = (bone: BoneResponse) => 1 - 0.74 * bone.brake;

/** Time since the first tooth hit bone during this bite, on the same clock as
 * penetration. Catch for a few frames, break loose, then ease off the pull. */
export function boneResponse(age: number | null): BoneResponse {
  if (age === null || age <= 0 || age >= 0.55) return FREE_CHAIN;
  const ramp = (start: number, end: number) => {
    const x = Math.max(0, Math.min(1, (age - start) / (end - start)));
    return x * x * (3 - 2 * x);
  };
  return {
    brake: ramp(0, 0.023) * (1 - ramp(0.075, 0.115)),
    run: ramp(0.085, 0.145) * (1 - ramp(0.19, 0.55)),
  };
}

export interface SawLoad {
  bone?: BoneResponse;
  chain: Vec3;
  age: number;
  near: number;
  smallTarget: boolean;
  /** Eye to cutting surface (m). */
  distance: number;
  yaw: number;
  pitch: number;
  frustum: Frustum;
}

/** Smooth spring toward a bounded angular displacement. Teeth grab in short pulses,
 * building into the release. The narrower target must stay steerable with one hand. */
export function stepSawDrift(last: AimPoint, load: SawLoad | null, dt: number): AimPoint {
  if (!(dt > 0)) return last;
  let x = 0, y = 0;
  if (load) {
    const { chain, age, near, smallTarget, yaw, pitch, frustum } = load;
    const cy = Math.cos(yaw), sy = Math.sin(yaw), sp = Math.sin(pitch);
    x = dot(chain, [cy, 0, sy]);
    y = dot(chain, [-sy * sp, Math.cos(pitch), cy * sp]);
    // A nearly vertical blade has two numerically equivalent normals. Don't
    // reverse a running chain just because the fitted plane crossed vertical.
    const reverse = x * last.x * frustum.tanH + y * last.y * frustum.tanV < -0.003;
    const ramp = 1 - Math.exp(-age / (smallTarget ? 0.14 : 0.35));
    const grab = 0.82 + 0.18 * Math.sin(age * 29) + 0.3 * near;
    const { brake, run } = load.bone ?? FREE_CHAIN;
    // While bound, pull drops toward zero. On release the chain surges even
    // when it caught just under the skin, before the normal load has built.
    const walk = (smallTarget ? 0.026 : 0.070) * ramp * grab;
    const surge = (smallTarget ? 0.042 : 0.107) * run;
    // A kick at the tip of the extended reach should still leave a centred
    // shin under the teeth. Limit lateral travel there, not torso torque.
    const pull = walk * (1 - 0.9 * brake) + surge;
    const extent = smallTarget ? Math.min(pull, 0.033 / Math.max(0.01, load.distance)) : pull;
    const force = extent * (reverse ? -1 : 1);
    x *= force / frustum.tanH;
    y *= force / frustum.tanV;
  }
  const { brake, run } = load?.bone ?? FREE_CHAIN;
  const k = 1 - Math.exp(-dt * (load ? 21 + 18 * (brake + run) : 25));
  const result = { x: last.x + (x - last.x) * k, y: last.y + (y - last.y) * k };
  return !load && Math.hypot(result.x, result.y) < 0.0001 ? NO_PULL : result;
}
