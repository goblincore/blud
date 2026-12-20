// src/lab/sdf-zombie/webgpu/explosion/burst.ts
//
// Position air and ground bursts, recycle slots and derive repeatable particle seeds.

import type { Vec3 } from '../../types';

/** Ground-burst fireball centre above the floor, × half-height. */
const GROUND_CENTRE_FRAC = 0.5;
const TAU = Math.PI * 2;

/** Where a burst's fireball sits, and how its shockwave ring is oriented. */
export interface BurstAnchor {
  /** Detonation point, verbatim. */
  at: Vec3;
  /** Y of the plume's bottom. Air: `at.y − halfHeightM`. Ground: `at.y`. */
  baseY: number;
  /** Y of the fireball's centre. Air: `at.y`. Ground: `baseY + halfHeightM/2`. */
  centreY: number;
  /** Fireball half-height (m) — `fireScale × heightM`. */
  halfHeightM: number;
  /** `flat` = the ring lies on the floor at `at.y` (a ground-burst dome);
   *  `billboard` = the ring faces the camera at the burst centre (an airburst
   *  shell, whose silhouette is a circle). */
  ring: 'flat' | 'billboard';
  /** `plume` billboards lock their up axis to world +Y, so a column of smoke
   *  climbs the screen instead of leaning with the camera; `ball` billboards
   *  take the camera's full basis, which is what makes a fireball a ball. */
  orient: 'plume' | 'ball';
}

/**
 * Air vs ground anchoring, as plain numbers.
 *
 * AIR    — the blast has room, so the fireball is CENTRED on the detonation
 *          point and grows in every direction.
 * GROUND — the floor is in the way, so the fireball's BOTTOM is pinned at
 *          `at.y` and the plume blooms upward out of the crater; the ring lies
 *          flat on the floor. That is the brief's rule: `kind === 'ground'`
 *          → the ring/dome sits at `at.y` and the plume rises.
 */
export function burstAnchor(
  kind: 'air' | 'ground',
  at: Vec3,
  halfHeightM: number,
): BurstAnchor {
  const ground = kind === 'ground';
  return {
    at: [at[0], at[1], at[2]],
    baseY: ground ? at[1] : at[1] - halfHeightM,
    centreY: ground ? at[1] + halfHeightM * GROUND_CENTRE_FRAC : at[1],
    halfHeightM,
    ring: ground ? 'flat' : 'billboard',
    orient: ground ? 'plume' : 'ball',
  };
}

/**
 * Slot-ring allocator: the first retired slot, or the OLDEST live one when
 * every slot is busy (a rapid-fire stream must recycle, never refuse). An age
 * of `Infinity` means "never used" and is always taken first. The free test is
 * a plain `>=` so a NaN age counts as LIVE, never as free — a corrupt age must
 * not silently steal a slot another burst is still using.
 */
export function findFreeSlot(ages: ArrayLike<number>, lifeSec: number): number {
  let oldest = 0;
  let oldestAge = -Infinity;
  for (let i = 0; i < ages.length; i++) {
    const age = ages[i]!;
    if (age >= lifeSec) return i;
    if (age > oldestAge) { oldestAge = age; oldest = i; }
  }
  return oldest;
}

/** The seed one burst's per-billboard randomness is drawn from. A caller that
 *  pins `seed` gets a reproducible burst regardless of how many bursts came
 *  before it — that is the hook a capture driver uses. */
export function burstSeed(pinned: number | undefined, sequence: number, base: number): number {
  return (pinned === undefined ? base + sequence : Math.floor(pinned)) >>> 0;
}

/** Uniform-ish sample inside the unit ball. Cube-root radius keeps the points
 *  EVEN through the volume rather than clumped at the centre — the difference
 *  between a fireball and a bright dot with stray licks. */
export function randomInUnitSphere(rng: () => number): [number, number, number] {
  const z = rng() * 2 - 1;
  const theta = rng() * TAU;
  const r = Math.cbrt(rng());
  const s = Math.sqrt(Math.max(0, 1 - z * z));
  return [r * s * Math.cos(theta), r * z, r * s * Math.sin(theta)];
}
