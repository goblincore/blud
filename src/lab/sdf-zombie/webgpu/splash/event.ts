// src/lab/sdf-zombie/webgpu/splash/event.ts
//
// Snapshot the hit profile, orient the splash and advance its lifetime and dissolve ramp.

import { impactSplashProfiles, resolveImpactSplashProfile, type ImpactSplashProfile } from '../impact-splash-profiles';
import type { BloodMixSplashLayers } from '../../blood-mix';
import { basisFromAxis } from '../../vec';
import type { Vec3 } from '../../types';
import { clamp01, smooth01 } from './sampling';
import { IMPACT_SPLASH_TUNING } from './tuning';

/**
 * One impact event. `direction` is the OUTWARD surface normal at the wound
 * (the side the blood leaves); it is normalised when the frame is built, so
 * callers may hand in an unnormalised direction. `time` is advanced by
 * `stepImpactSplashEvent`, never read from the wall clock, so hand-stepped
 * captures and CPU tests are deterministic.
 */
export interface ImpactSplashEvent {
  readonly origin: Vec3;
  readonly direction: Vec3;
  readonly seed: number;
  readonly lifetime: number;
  readonly profile?: ImpactSplashProfile;
  /** World height of the floor under the hit, if the caller knows one. In sheet mode, sheets and spray
   *  fall to this height. Sheets can leave landing marks. */
  readonly floorY?: number;
  /** Which of the layer's parts this event plays, for a host mixing blood looks (blood-mix.ts). Absent: all
   *  of them as the sprite mode says, and no mist cloud, exactly as before the key existed. */
  readonly layers?: BloodMixSplashLayers;
  time: number;
}

/**
 * Monotonic dissolve control points [progress, dissolve]. The ramp is
 * back-loaded: the reference keeps a connected, mostly solid burst through
 * the crown window and only then loses continuity into fragments. Each
 * segment is a smoothstep, so the threshold that carves the material-space
 * holes moves continuously. Per-strand/per-sheet staggers multiply the
 * perceived fragmentation on top of this shared ramp.
 */
export const IMPACT_SPLASH_DISSOLVE_POINTS: readonly (readonly [number, number])[] = [
  [0.10, 0.00], [0.24, 0.10], [0.38, 0.22], [0.52, 0.40],
  [0.68, 0.62], [0.86, 0.94], [1.00, 1.00],
];

/** Smooth, monotonic dissolve ramp for a normalized lifetime progress. */
export function impactSplashDissolveAt(progress: number): number {
  const p = clamp01(progress);
  const pts = IMPACT_SPLASH_DISSOLVE_POINTS;
  if (p <= pts[0]![0]) return pts[0]![1];
  for (let i = 1; i < pts.length; i++) {
    const p0 = pts[i - 1]!; const p1 = pts[i]!;
    if (p <= p1[0]) {
      const u = clamp01((p - p0[0]) / Math.max(1e-6, p1[0] - p0[0]));
      return p0[1] + (p1[1] - p0[1]) * smooth01(u);
    }
  }
  return pts[pts.length - 1]![1];
}

/** Normalised outward axis, degeneracy-guarded to straight up. Exported for
 *  the direction-transform tests. */
export function impactSplashBasis(direction: Vec3): { u: Vec3; v: Vec3; w: Vec3 } {
  const l = Math.hypot(direction[0], direction[1], direction[2]);
  const safe: Vec3 = l < 1e-9 ? [0, 1, 0] : [direction[0] / l, direction[1] / l, direction[2] / l];
  return basisFromAxis(safe);
}

export interface ImpactSplashEventOptions {
  /** Override the bounded lifetime (seconds). A non-finite/absent value falls
   *  back to the tuning default; a non-positive value creates an already-dead
   *  event (step returns false, the frame is null). */
  lifetime?: number;
  profile?: Partial<ImpactSplashProfile>;
  /** World height of the floor under the hit. Absent or non-finite: none (the default). */
  floorY?: number;
  /** A mix recipe's part for this layer (bloodMixSplashLayers). Absent: the event is what it always was. */
  layers?: BloodMixSplashLayers;
}

export function createImpactSplashEvent(
  origin: Vec3, direction: Vec3, seed: number, options: ImpactSplashEventOptions = {},
): ImpactSplashEvent {
  const requested = options.lifetime;
  // A non-finite (or absent) lifetime falls back to the tuning default; an
  // explicitly non-positive one creates an ALREADY-DEAD event (step returns
  // false immediately and the frame builder yields null), never a full-life
  // event — a caller asking for zero lifetime must not get 1.15 s.
  const lifetime = (typeof requested === 'number' && Number.isFinite(requested))
    ? Math.max(0, requested)
    : IMPACT_SPLASH_TUNING.lifetimeSec;
  const ev: ImpactSplashEvent = { origin, direction, seed: seed | 0, lifetime, time: 0, profile: resolveImpactSplashProfile(options.profile ?? impactSplashProfiles.slug) };
  // the key exists only when a floor was given, so an event without one is exactly what it always was
  const floored: ImpactSplashEvent = typeof options.floorY === 'number' && Number.isFinite(options.floorY) ? { ...ev, floorY: options.floorY } : ev;
  return options.layers ? { ...floored, layers: { ...options.layers } } : floored;
}

/** Advance one event; returns false once it is at/over its lifetime (the
 *  caller should then drop it, which is the only cleanup path). `dt` is
 *  clamped to the remaining life so a huge step can never overshoot the
 *  bound; the event itself owns `time`, so hand-stepped captures stay exact. */
export function stepImpactSplashEvent(ev: ImpactSplashEvent, dt: number): boolean {
  if (!(ev.lifetime > 0)) return false;
  if (dt > 0) ev.time = Math.min(ev.lifetime, ev.time + dt);
  return ev.time < ev.lifetime;
}
