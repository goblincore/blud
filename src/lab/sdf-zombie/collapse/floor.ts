// src/lab/sdf-zombie/collapse/floor.ts
//
// Resist sliding at resting contacts on the floor.

import type { Vec3 } from '../types';
import type { RigPoint } from '../rig';

// THE FLOOR GRIPS (owner playtest 2026-11-05: corpses "slide around a lot and spin in circles and never stop once they
// hit the ground"). The floor's friction (motion.ts applyFloorContact) bleeds the SPEED of a point pushed below it,
// but most of a lying corpse's motion is not speed: its limits (braces, cones, contacts, ankles) disagree by a few
// millimetres and each moves points with no speed added, so the body crept: the pelvis slid 20-27 cm and the hips
// turned 30-46 deg between 2 and 6 s after landing, in every probe build since before the joint work.
// The grip takes the step's move of the points resting on their floor as ONE body (their mean slide, and their mean
// turn about the vertical through their middle) and takes it back off EVERY point: under `stick` (`stickTurn` for the
// turn) all of it, over it that much (sliding friction), with the speed it carried. The shape's own corrections pass
// through: gripping each contact point on its own at the slide's 3 mm also held a leg lying out of range where the hip
// cone could not move it (crossed legs at rest went from 8 to 13 of 48). Each point still gets a weaker grip of its own
// (`pointStick`), under the cones' passes. Pinned points are the foot plant's.
export const FLOOR_GRIP = {
  /** The body slide per step it sticks under, and loses when it slides (m). 3 mm a step is 0.18 m/s: a creep sticks,
   *  a thrown body drags to a stop (about 11 m/s^2, a hard floor). */
  stick: 0.003,
  /** The same for its turn about the vertical (rad per step): 0.5 deg, 30 deg/s. */
  stickTurn: 0.5 * Math.PI / 180,
  /** A point this close above its floor (its lift included) is resting on it (m). */
  contact: 0.01,
  /** Fewer resting points than this is not a body on the floor (a thrown one touching down). */
  minContacts: 3,
  /** Then each resting point on its own: a move under this sticks, over it loses this (m). Small, under the hip
   *  cone's 5 mm passes, so a limb lying out of range can still be moved back. Probe, 96 deaths, 2-6 s after landing:
   *  the whole-body grip alone left the pelvis sliding 3-13 cm and 8/48 resting crossed-legged; with this, 0-3 cm and
   *  14/48 (each point gripped on its own at 3 mm: 1-3 cm and 13/48, plus 4 jumps over 15 cm). */
  pointStick: 0.0015,
};

export function floorGrip(
  before: readonly RigPoint[], after: readonly RigPoint[], floor: (i: number, p: RigPoint) => number,
  limits: typeof FLOOR_GRIP = FLOOR_GRIP,
): RigPoint[] {
  const on: number[] = [];
  for (let i = 0; i < after.length; i++) {
    const a = after[i]!;
    if (before[i] && !a.pinned && a.pos[1] <= floor(i, a) + limits.contact) on.push(i);
  }
  if (on.length < limits.minContacts) return after as RigPoint[];
  const body = gripBody(before, after, on, limits);
  return limits.pointStick > 0 ? gripPoints(before, body, on, limits.pointStick) : body;
}

/** Each resting point's own leftover move under `stick` is undone; over it, it loses `stick`. */
function gripPoints(before: readonly RigPoint[], after: RigPoint[], on: readonly number[], stick: number): RigPoint[] {
  const out = after.slice();
  for (const i of on) {
    const a = out[i]!, b = before[i]!;
    const dx = a.pos[0] - b.pos[0], dz = a.pos[2] - b.pos[2], m = Math.hypot(dx, dz);
    const keep = m <= stick ? 0 : (m - stick) / m;
    out[i] = { ...a, pos: [b.pos[0] + dx * keep, a.pos[1], b.pos[2] + dz * keep] };
  }
  return out;
}

function gripBody(before: readonly RigPoint[], after: readonly RigPoint[], on: readonly number[], limits: typeof FLOOR_GRIP): RigPoint[] {
  // The contacts' middle (where they ended) and their mean slide.
  let cx = 0, cz = 0, mx = 0, mz = 0;
  for (const i of on) { const a = after[i]!.pos, b = before[i]!.pos; cx += a[0]; cz += a[2]; mx += a[0] - b[0]; mz += a[2] - b[2]; }
  cx /= on.length; cz /= on.length; mx /= on.length; mz /= on.length;
  // Their mean turn about the vertical through the middle (least squares: sum r x d / sum r^2).
  let num = 0, den = 0;
  for (const i of on) {
    const a = after[i]!.pos, b = before[i]!.pos;
    const rx = b[0] - (cx - mx), rz = b[2] - (cz - mz), dx = a[0] - b[0] - mx, dz = a[2] - b[2] - mz;
    num += rz * dx - rx * dz; den += rx * rx + rz * rz;
  }
  const turn = den > 1e-9 ? num / den : 0;
  const slide = Math.hypot(mx, mz);
  const keepSlide = slide <= limits.stick ? 0 : (slide - limits.stick) / slide;
  const keepTurn = Math.abs(turn) <= limits.stickTurn ? 0 : (Math.abs(turn) - limits.stickTurn) / Math.abs(turn);
  const bx = mx * (1 - keepSlide), bz = mz * (1 - keepSlide), bt = turn * (1 - keepTurn);
  if (Math.abs(bx) < 1e-12 && Math.abs(bz) < 1e-12 && Math.abs(bt) < 1e-12) return after as RigPoint[];
  // Take back the slide, then the turn about the middle, from every free point (pos only: the speed goes with it).
  const c = Math.cos(-bt), s = Math.sin(-bt);
  return after.map(p => {
    if (p.pinned) return p;
    const x = p.pos[0] - bx - cx, z = p.pos[2] - bz - cz;
    // Turning about +y by angle t: x' = x cos t + z sin t, z' = -x sin t + z cos t.
    return { ...p, pos: [cx + x * c + z * s, p.pos[1], cz - x * s + z * c] as Vec3 };
  });
}
