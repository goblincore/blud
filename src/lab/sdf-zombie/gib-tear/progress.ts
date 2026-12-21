// src/lab/sdf-zombie/gib-tear/progress.ts
//
// Advance the rupture and its surface gore to the release pose without relaxing back.

import { TEAR_TUNING } from './tuning';

/**
 * The window's progress, 0..1. Monotonic, and it reaches exactly 1 at `sec` and
 * STAYS there — the old envelope's return to 0 was the "there is no tear, the
 * body just becomes chunks" bug. The shape is ease-out: a blast arrives as an
 * impulse, so most of the separation is present early (0.31 by 35 ms on a
 * 200 ms window) and the rest is spent opening seams and finishing the pull.
 *
 * `t` is seconds since the rupture began; anything at or outside the window is
 * clamped, so a caller that keeps calling past the end is inert, not wrong.
 */
export function ruptureProgress(t: number, sec: number = TEAR_TUNING.sec): number {
  if (!(sec > 0) || !(t > 0)) return 0;
  if (t >= sec) return 1;
  const u = t / sec;
  return 1 - (1 - u) * (1 - u);
}

/**
 * THE MATERIAL RAMP (body-to-gib task 3). A spawned flesh chunk renders with
 * `lodCfg.w` (goreStrength) 1; a standing body renders with 0, and that single
 * value was the whole "smooth flesh → mottled chunks" pop at the release
 * frame (see march.wgsl.ts's gore block). This is the doomed body's value over
 * the window: EXACTLY 0 through the recoil phase so the intact silhouette is
 * untouched, then rising to EXACTLY 1 at release, so the frame before the
 * pieces spawn already wears the surface they spawn with. View-wide by
 * necessity — the channel is a per-view scalar — which is why it is gated on
 * progress rather than switched on.
 */
export function ruptureGore(p: number): number {
  const u = Math.max(0, Math.min(1, (p - 0.1) / 0.75));
  return u * u * (3 - 2 * u);
}
