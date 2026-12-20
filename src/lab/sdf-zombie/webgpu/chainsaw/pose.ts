// src/lab/sdf-zombie/webgpu/chainsaw/pose.ts
//
// Advance the rev, bite and kickback clocks and derive the pose and chain speed.
//
// THE CHAINSAW'S STATE AND POSE (spec docs/superpowers/specs/2026-12-06-chainsaw-design.md section 3). Pure: no three,
// no wall clock, no random. game-chainsaw.ts steps it on the tick's fireDt (so bullet time slows it) and poses the
// model from sawPose.
//
// Hold fire: `rev` runs 0 -> 1 and the saw goes from its rest carry to pushed out along the aim, rolled flat (the bar
// is a vertical plate at rest; a saw held still cuts level, so pushed out the plate lies near level). In flesh `bite`
// eases to 1 and the shake grows. A cut going through (milestone 3 raises it) kicks the saw back for throughSec.
import type { Vec3 } from '../../types';
import { FREE_CHAIN, biteDrive, type BoneResponse } from './drift';

export type SawPhase = 'idle' | 'rev' | 'bite' | 'through';

export const SAW_POSE = {
  /** View-space carry at rest and pushed out: the rear grip's position (m; -z is forward) and XYZ Euler (rad). */
  // The saw is carried low on the right and its bar CONVERGES on the aim: seen from the eye along the bar it is a
  // stub. Moving the grip inward also needs less yaw so the running tip still sits below the reticle.
  rest: { grip: [0.205, -0.26, -0.29] as Vec3, rot: [0.36, 0.52, 0.16] as Vec3 },
  out: { grip: [0.16, -0.30, -0.40] as Vec3, rot: [0.44, 0.255, 1.40] as Vec3 },
  /** Seconds from rest to out while held, and back once released. */
  revUpSec: 0.18,
  revDownSec: 0.30,
  /** The bite's ease time constant (s). */
  biteTau: 0.05,
  /** Engine shake: frequency (Hz) and amplitude (m) at idle and at full rev; the extra amplitude (m) and roll (rad) in flesh. */
  idleHz: 11, idleAmp: 0.0016,
  revHz: 23, revAmp: 0.0032,
  biteAmp: 0.009, biteRot: 0.035,
  /** A cut going through: seconds of kickback, how far back (m) and how far the nose drops (rad). */
  throughSec: 0.35, kick: 0.07, lurch: 0.10,
  /** Chain speed (m/s) at idle and at full rev, and the share lost in flesh. */
  // At 14 m/s the larger links advance almost exactly five pitches per 60 Hz frame,
  // freezing the pattern at 30 Hz. Keep the ground edges visibly travelling at both rates.
  chainIdle: 1.5, chainFull: 12.5, chainBog: 0.25,
} as const;

export interface SawState {
  /** 0 at rest .. 1 pushed out. */
  rev: number;
  /** 0 .. 1: the bar is in flesh (eased). */
  bite: number;
  /** Seconds of kickback left. */
  through: number;
  /** The engine shake's phase (rad). Carried, not derived from a clock: the shake's rate changes with rev, and a
   *  rate times elapsed time would jump the phase by thousands of turns during every rev change. */
  phase: number;
}

export interface SawInput { held: boolean; biting: boolean; through?: boolean }

export function makeSaw(): SawState {
  return { rev: 0, bite: 0, through: 0, phase: 0 };
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const smooth = (x: number) => x * x * (3 - 2 * x);
const mix = (a: number, b: number, k: number) => a + (b - a) * k;

export function stepSaw(s: SawState, input: SawInput, dt: number): SawState {
  const rev = clamp01(s.rev + (input.held ? dt / SAW_POSE.revUpSec : -dt / SAW_POSE.revDownSec));
  const target = input.held && input.biting ? 1 : 0;
  const bite = s.bite + (target - s.bite) * (1 - Math.exp(-dt / SAW_POSE.biteTau));
  const through = input.through ? SAW_POSE.throughSec : Math.max(0, s.through - dt);
  const phase = s.phase + 2 * Math.PI * mix(SAW_POSE.idleHz, SAW_POSE.revHz, rev) * dt;
  return { rev, bite, through, phase };
}

export function sawPhase(s: SawState): SawPhase {
  if (s.through > 0) return 'through';
  if (s.bite > 0.5) return 'bite';
  return s.rev > 0 ? 'rev' : 'idle';
}


/** The rear grip's view-space position and XYZ Euler. */
export function sawPose(s: SawState, bone: BoneResponse = FREE_CHAIN): { grip: Vec3; rot: Vec3 } {
  const k = smooth(s.rev);
  const lerp3 = (a: Vec3, b: Vec3): [number, number, number] => [mix(a[0], b[0], k), mix(a[1], b[1], k), mix(a[2], b[2], k)];
  const grip = lerp3(SAW_POSE.rest.grip, SAW_POSE.out.grip);
  const rot = lerp3(SAW_POSE.rest.rot, SAW_POSE.out.rot);
  // The engine's shake: two sines at unrelated rates per axis, so it never loops visibly.
  const amp = mix(SAW_POSE.idleAmp, SAW_POSE.revAmp, s.rev) + SAW_POSE.biteAmp * s.bite;
  const w = s.phase;
  grip[0] += amp * 0.6 * Math.sin(w * 1.31 + 1.7);
  grip[1] += amp * Math.sin(w);
  grip[2] += amp * 0.4 * Math.sin(w * 0.77 + 0.4);
  rot[2] += SAW_POSE.biteRot * s.bite * Math.sin(w * 1.13 + 2.1);
  // The catch drives the whole motor back into the hands. When it frees,
  // the nose dips into the cut again, independently of the final kickback.
  const bind = bone.brake - 0.65 * bone.run;
  grip[2] += 0.032 * bind;
  rot[0] += 0.045 * bind;
  // The kickback: sharp at the start, eased out.
  if (s.through > 0) {
    const u = s.through / SAW_POSE.throughSec;
    const e = u * u;
    grip[2] += SAW_POSE.kick * e;
    rot[0] -= SAW_POSE.lurch * e;
  }
  return { grip, rot };
}

/** The chain's speed along the bar (m/s). */
export function chainSpeed(s: SawState, bone: BoneResponse = FREE_CHAIN): number {
  return mix(SAW_POSE.chainIdle, SAW_POSE.chainFull, s.rev) * (1 - SAW_POSE.chainBog * s.bite)
    * (biteDrive(bone) + 0.25 * bone.run);
}
