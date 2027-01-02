// src/lab/sdf-zombie/webgpu/ccd-glow.ts
//
// How an old camera sees a light that is too strong for it (owner, 2027-01-01, on the floater's fireball: "shimmering or
// flickering and maybe also induce some sort of visual distortion maybe like how certain old CCD camera sensors responded
// to too intense lights"). Three parts, for any glowing thing; the floater's fire (spit-fire.ts) is the first to use them:
//
//   flicker   plasma never burns steady: brightness and size waver, out of step with each other
//   smear     a CCD's overloaded column bleeds into the whole column: a thin vertical line through the bright core
//   burn-in   a camera tube keeps what was too bright for a moment: dimming copies where the light has just been
//
// Pure: no three.js, no clock of its own.

import type { Vec3 } from '../types';

export const CCD = {
  /** How deep the brightness dips and the width wavers (0 = steady). */
  flicker: 0.3, shimmer: 0.14,
  /** The smear begins at this brightness (0..1); at full it is this tall each way and this thin (m). */
  smearFrom: 0.45, smearM: 2.6, smearWidthM: 0.09,
  /** Copies left behind, this many seconds apart; each keeps this share of the one before. */
  ghosts: 4, ghostSec: 0.045, ghostKeep: 0.62,
} as const;

/** Brightness and width factors at `t` seconds. `phase` keeps two lights from flickering in step. Sines whose periods never
 *  line up, so no beat shows. */
export function plasmaFlicker(t: number, phase: number): { level: number; width: number } {
  const wave = (a: number, b: number, c: number) =>
    0.5 + (Math.sin(t * a + phase) + 0.7 * Math.sin(t * b + phase * 2.3) + 0.5 * Math.sin(t * c + phase * 4.1)) / 4.4;
  return { level: 1 - CCD.flicker * wave(41, 67.3, 103.9), width: 1 + CCD.shimmer * (2 * wave(53.7, 88.1, 29.3) - 1) };
}

/** The smear of a light at `level` (0..1), or null when the sensor can take it. */
export function ccdSmear(level: number): { level: number; reachM: number; widthM: number } | null {
  const over = (Math.min(1, level) - CCD.smearFrom) / (1 - CCD.smearFrom);
  return over > 0 ? { level: over, reachM: CCD.smearM * (0.4 + 0.6 * over), widthM: CCD.smearWidthM } : null;
}

/** Where a light flying straight at `vel` has just been, newest first. None lies behind where it set out. */
export function burnInTrail(pos: Vec3, vel: Vec3, ageSec: number): { at: Vec3; level: number }[] {
  const out: { at: Vec3; level: number }[] = [];
  for (let i = 1; i <= CCD.ghosts; i++) {
    const back = i * CCD.ghostSec;
    if (back > ageSec) break;
    out.push({ at: [pos[0] - vel[0] * back, pos[1] - vel[1] * back, pos[2] - vel[2] * back], level: CCD.ghostKeep ** i });
  }
  return out;
}
