// src/lab/sdf-zombie/webgpu/game-actor-navigation.ts
//
// Ground-plane chase routing, sight checks and collision against furniture.

import type { Vec3 } from '../types';
import type { Aabb } from './game-level';

/** How far outside a furniture AABB a wanderer's centre must stay. */
export const FURNITURE_MARGIN = 0.55;

/** Does the ground-plane segment p→q cross this furniture box, fattened by
 *  `margin` (the same fattening insideFurniture rejects at)? 2D slab test on
 *  x/z; y is ignored — bodies walk on the plane. Conservative: a segment
 *  that only TOUCHES the fattened boundary counts as crossing, so routing
 *  keeps a step of slack instead of shaving the corner. */
export function segmentCrossesBox(
  p: Vec3, q: Vec3, box: Aabb, margin = FURNITURE_MARGIN,
): boolean {
  let t0 = 0;
  let t1 = 1;
  const axes: [number, number, number, number][] = [
    [p[0], q[0] - p[0], box.min[0] - margin, box.max[0] + margin],
    [p[2], q[2] - p[2], box.min[2] - margin, box.max[2] + margin],
  ];
  for (const [a, d, lo, hi] of axes) {
    if (Math.abs(d) < 1e-9) {
      if (a < lo || a > hi) return false;   // parallel, outside the slab
      continue;
    }
    let ta = (lo - a) / d;
    let tb = (hi - a) / d;
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
    if (t0 > t1) return false;
  }
  return true;
}

/** Swept-body clearance for a short directed combat move. */
export function clearCombatMove(from: Vec3, target: Vec3, furniture: readonly Aabb[]): boolean {
  // The push-out solver can leave the centre exactly on the padded face.
  // A tenth-mm tolerance permits tangential/away motion from that contact.
  return firstBlockingBox(from, target, furniture, FURNITURE_MARGIN - 1e-4) === null;
}

/** Segment versus solid level geometry, including vertical clearance. */
export function segmentHitsBox(from: Vec3, to: Vec3, box: Aabb): boolean {
  let enter = 0, leave = 1;
  for (let axis = 0; axis < 3; axis++) {
    const d = to[axis]! - from[axis]!;
    if (Math.abs(d) < 1e-9) {
      if (from[axis]! < box.min[axis]! || from[axis]! > box.max[axis]!) return false;
    } else {
      const a = (box.min[axis]! - from[axis]!) / d;
      const b = (box.max[axis]! - from[axis]!) / d;
      enter = Math.max(enter, Math.min(a, b));
      leave = Math.min(leave, Math.max(a, b));
      if (enter > leave) return false;
    }
  }
  return true;
}

/** Push a position that ended up inside a fattened furniture box back out
 *  along its shallowest axis, per box in injection order. Depths here are
 *  sub-step-sized (the rejection fires per 1/60 s step), so this is a
 *  slide-to-the-face, not a teleport — which is the point: a body pressing
 *  a face keeps the TANGENTIAL component of its step and slides along it,
 *  and that slide is what lets the chase router round a corner. */
export function pushOutOfFurniture(
  p: Vec3, furniture: readonly Aabb[], margin = FURNITURE_MARGIN,
): Vec3 {
  let x = p[0]!;
  let z = p[2]!;
  for (const f of furniture) {
    const minX = f.min[0] - margin, maxX = f.max[0] + margin;
    const minZ = f.min[2] - margin, maxZ = f.max[2] + margin;
    if (x <= minX || x >= maxX || z <= minZ || z >= maxZ) continue;
    const west = x - minX, east = maxX - x;
    const north = maxZ - z, south = z - minZ;
    const min = Math.min(west, east, north, south);
    if (min === west) x = minX;
    else if (min === east) x = maxX;
    else if (min === north) z = maxZ;
    else z = minZ;
  }
  return [x, p[1], z];
}

/** The first furniture box the segment p→q crosses (injection order), or
 *  null when the way is clear. */
export function firstBlockingBox(
  p: Vec3, q: Vec3, furniture: readonly Aabb[], margin = FURNITURE_MARGIN,
): Aabb | null {
  for (const f of furniture) {
    if (segmentCrossesBox(p, q, f, margin)) return f;
  }
  return null;
}

/** How far to the side of the goal the avoid way-point aims (m). Must exceed
 *  the level's widest furniture half-extent (room 2's crate: 0.9) plus the
 *  body margin (0.55), so the way-point sits outside the box's shadow along
 *  the avoid axis and the arc can actually round the blocker. */
const AVOID_OFFSET = 2.5;

/** The avoid way-point: `goal` pushed `offset` to `side`, along the
 *  perpendicular of (goal − p). Re-aimed every sub-step — it rotates with
 *  the body, which is what makes the chase ARC around the blocker instead of
 *  pressing into it. Not a parking spot: the wander's arrival branch cannot
 *  trap the body here because the point moves as the body moves. */
export function avoidPoint(
  p: Vec3, goal: Vec3, side: -1 | 1, offset = AVOID_OFFSET,
): Vec3 {
  const dx = goal[0] - p[0];
  const dz = goal[2] - p[2];
  const d = Math.hypot(dx, dz) || 1;
  // (goal − p) rotated ±90°: side +1 → (dz, −dx), side −1 → (−dz, dx).
  // y: the body's own floor (a way-point is a ground-plane goal; 0 on room levels).
  return [goal[0] + side * (dz / d) * offset, p[1], goal[2] + side * (-dx / d) * offset];
}

/** Committed avoid side for a blocked chase line: prefer the side whose
 *  way-point gives a clear first leg, tie-broken by the shorter total path
 *  (first leg + side-hop); +1 when everything ties. Computed ONCE per
 *  blocked episode (the caller keeps the answer) — re-picking every sub-step
 *  would flip sides as the body moves and jitter in place. */
export function pickAvoidSide(
  p: Vec3, goal: Vec3, furniture: readonly Aabb[], offset = AVOID_OFFSET,
): -1 | 1 {
  const scores = ([-1, 1] as const).map((side) => {
    const w = avoidPoint(p, goal, side, offset);
    const clear = firstBlockingBox(p, w, furniture) === null;
    const cost = Math.hypot(w[0] - p[0], w[2] - p[2])
      + Math.hypot(goal[0] - w[0], goal[2] - w[2]);
    return { side, clear, cost };
  });
  const clear = scores.filter(s => s.clear);
  const pool = clear.length ? clear : scores;
  pool.sort((a, b) => a.cost - b.cost);
  return pool[0]!.side;   // pool is non-empty by construction
}
