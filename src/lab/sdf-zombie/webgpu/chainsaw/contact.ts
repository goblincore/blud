// src/lab/sdf-zombie/webgpu/chainsaw/contact.ts
//
// Trace the bar from the eye through the aim point and orient the chain along the contact plane.
//
// WHAT THE CHAINSAW'S BAR TOUCHES (spec docs/superpowers/specs/2026-12-06-chainsaw-design.md section 3). Pure. The bar
// bites along the aim ray from the eye (free aim: the caller passes game-weapon-rig aimDir, never the camera forward),
// within the bar's reach, once the saw is pushed out past SAW.biteRev (pose.ts rev). The trace is injected: the game
// passes game-hit-trace.ts traceMeleeHitFrom, which ignores level geometry, as the rod's does.
import type { Vec3 } from '../../types';

export const SAW = {
  /** Level reach from the eye (m). */
  reach: 0.9,
  /** The saw must be pushed out this far (pose.ts rev, 0..1) before it can bite. */
  biteRev: 0.6,
  /** A bite survives this long without contact (s): the aim riding a limb's edge flickers hit and miss, and that is
   *  one bite, not thirty a second. */
  biteGrace: 0.15,
} as const;

/** The revved grip sits 30 cm below the eye. Project that drop onto a downward aim ray:
 * otherwise an approaching enemy can backpedal at its melee spacing just beyond a waist cut.
 * On a deeper downward swing the player leans into it. A standing shin is ~1.27 m below
 * the eye before allowing for spacing. Keep the level reach, aim ray and first surface hit. */
function gripAllowance(aim: Vec3): number {
  const down = Math.max(0, -aim[1]);
  const lean = Math.max(0, Math.min(1, (down - 0.45) / 0.44));
  return Math.min(0.14, 0.30 * down) + 0.49 * lean * lean * (3 - 2 * lean);
}

export type SawTrace = (origin: Vec3, dir: Vec3, reach: number) => { actorId: number; hit: Vec3 | null };

export interface SawContact {
  actorId: number;
  /** World point on the skin. */
  point: Vec3;
  /** The bar's direction (world, unit): the aim. */
  bar: Vec3;
  /** The cut plane's normal (world, unit, perpendicular to the bar). */
  normal: Vec3;
  /** The chain's direction of travel at the contact (world, unit): in the cut plane, across the bar. Flesh is thrown this way. */
  chain: Vec3;
  /** Eye to point (m). */
  dist: number;
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
/** `v` with its component along unit `axis` removed, or null when nothing is left. */
function perp(v: Vec3, axis: Vec3): Vec3 | null {
  const k = dot(v, axis);
  const r: Vec3 = [v[0] - axis[0] * k, v[1] - axis[1] * k, v[2] - axis[2] * k];
  return Math.hypot(r[0], r[1], r[2]) > 1e-4 ? unit(r) : null;
}

/** The level cut's normal for a bar: world up made perpendicular to it. A vertical bar has no level plane: any normal across it. */
export function levelNormal(bar: Vec3): Vec3 {
  return perp([0, 1, 0], bar) ?? perp([1, 0, 0], bar) ?? [0, 0, 1];
}

/** Chain direction for the neutral level plane, used for the first body flinch before a drag establishes its path. */
export function levelChain(bar: Vec3): Vec3 { return unit(cross(bar, levelNormal(bar))); }

/** The bar's contact with a body this tick, or null. `aim` must be unit length. `planeNormal` (milestone 2: the fitted cut plane) defaults to the level cut. */
export function sawContact(eye: Vec3, aim: Vec3, rev: number, trace: SawTrace, planeNormal?: Vec3): SawContact | null {
  if (rev < SAW.biteRev) return null;
  const h = trace(eye, aim, SAW.reach + gripAllowance(aim));
  if (h.actorId < 0 || !h.hit) return null;
  const normal = (planeNormal && perp(planeNormal, aim)) ?? levelNormal(aim);
  const chain = unit(cross(aim, normal));
  const dist = Math.hypot(h.hit[0] - eye[0], h.hit[1] - eye[1], h.hit[2] - eye[2]);
  return { actorId: h.actorId, point: h.hit, bar: aim, normal, chain, dist };
}
