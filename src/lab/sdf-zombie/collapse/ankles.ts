// src/lab/sdf-zombie/collapse/ankles.ts
//
// Carry toes with the shin and relax ankle springs against the floor.

import type { Vec3 } from '../types';
import type { RigPoint } from '../rig';
import { add as add3, dot as dot3, len, scale, sub } from '../vec';
import { arcRotate } from './rotation';
import { FLOOR_GRIP } from './floor';
import type { HipCone } from './hips';

// THE ANKLE SPRING (owner playtest 2026-11-03: the ankle "is very floppy").
// The game never pins the toe (rig-bind.ts pinTips runs only in the lab), so
// on a corpse the foot hangs off the ankle by its bone length alone: a ball
// joint with no range. A hard stop in constrainRigBends (knee-ankle-toe, the
// knee's hinge machinery) fought the floor and the feet thrashed 10-100 mm a
// frame (2026-11-03, reverted). This is soft instead: the toe is pulled a
// fraction of the way back into a human range each frame, moving pos and prev
// together so the pull adds no speed, and its speed against the foot heading
// further out is dropped. Inside the range nothing acts. The floor wins
// outright: a toe on the floor that the pull would drive into it is left
// alone (pulled anyway, the floor lifted it back every frame and the fight
// leaked up the leg as a 3 mm/frame slide of the whole corpse).
// Tried and dropped (16 seeds, toes unpinned as in the game): a pull toward the
// rest aim inside the range (a resting foot held off rest fought it forever: a
// 3 mm/frame creep in the arena); a swing damper on the toe against the foot
// (whole-leg flips of 110-480 mm); a rigid foot at its rest aim (most settling
// time and late jumps). This one cut feet left over 40 deg off rest from 12/32
// to 4/32 with every corpse settling.
export const ANKLE_LIMITS = {
  /** Toe down along the shin past rest (plantarflexion, rad). */
  plantar: 40 * Math.PI / 180,
  /** Toe up toward the knee past rest (dorsiflexion). */
  dorsi: 20 * Math.PI / 180,
  /** Either way about the shin: stands in for the hip rotation the rig cannot hold. */
  twist: 30 * Math.PI / 180,
  /** Share of the way back into range per frame. */
  outside: 0.5,
  /** Share of a blocked toe's pull the ankle takes instead (0 = none). */
  lift: 1,
  /** Most the toe (or the ankle under it) moves in one step (m). The game corpse caps it (game-actor.ts CORPSE_STEP_CAPS). */
  maxStep: Infinity,
};

/** A toe this close above its floor is on it (m). */
const ANKLE_CONTACT_M = 0.005;


/** The shin frame: s down the shin, r the pelvis's right axis made square to the thigh and then to the shin, f = r x s
 *  (sign fixed by the caller). Square to the thigh first because the shin alone can lie along the hip line (a leg folded
 *  across the body: measured 0.84-0.99 cosine) and its frame then spun, whipping the toe 110-160 mm a frame; the thigh
 *  cannot (the hip cone holds it within 45 deg of straight down sideways), and the knee hinges about that axis. */
export function ankleFrame(hip: Vec3, knee: Vec3, foot: Vec3, otherHip: Vec3, right: boolean) {
  const unit = (v: Vec3): Vec3 | null => { const l = len(v); return l < 1e-6 ? null : [v[0] / l, v[1] / l, v[2] / l]; };
  const square = (v: Vec3, to: Vec3): Vec3 => { const k = dot3(v, to); return [v[0] - to[0] * k, v[1] - to[1] * k, v[2] - to[2] * k]; };
  const s = unit(sub(foot, knee)), th = unit(sub(knee, hip));
  const ac = sub(hip, otherHip);
  if (!s || !th) return null;
  const r = unit(square(square(right ? ac : [-ac[0], -ac[1], -ac[2]], th), s));
  if (!r) return null;
  const f: Vec3 = [r[1] * s[2] - r[2] * s[1], r[2] * s[0] - r[0] * s[2], r[0] * s[1] - r[1] * s[0]];
  return { s, r, f };
}

export function ankleAngles(t: Vec3, lt: number, s: Vec3, r: Vec3, f: Vec3, fwdSign: number) {
  const ts = dot3(t, s) / lt, tf = dot3(t, f) * fwdSign / lt, tr = dot3(t, r) / lt;
  return { pitch: Math.atan2(tf, ts), yaw: Math.asin(Math.max(-1, Math.min(1, tr))) };
}

// THE FOOT TURNS WITH THE SHIN (owner playtest 2026-11-05: "the ankle seems way too floppy still"). The toe was a
// free point hung off the ankle by the foot bone: when a tumbling body swung its shin round, the ankle went with it
// and the toe kept its own way, so the foot lagged and flipped. Traced stage by stage over 24 deaths, the rig step
// itself turned the foot against the shin 7.4 deg a step (496 steps over 15 deg), and neither a hold toward the rest
// aim nor damping inside the ankle's range (relaxAnkles: even a rigid hold) changed it, as the next step undid them.
// (A pull toward the rest aim and damping inside the range, tried at 0.05-1 hold and 0.3-1 damping, barely moved it,
// and the stronger settings kept 7-12 of 36 corpses from settling.) So after the rig step each toe is turned about its ankle by the shin's own turn that step (the shortest arc from
// the shin before to the shin after), `share` of the way: the foot rides the shin as a child bone rides its parent,
// and the ankle springs then flex it within its range. Moves prev with pos (no speed added). A toe on its floor, or
// pinned, is left alone: the floor props it.
export const FOOT_CARRY = {
  share: 0.85,
  /** Only a shin turning more than this in the step (rad; 2 deg, 120 deg/s) carries its foot: the carry is for a
   *  tumbling body. On a resting leg propped up it fought the ankle springs and the knee stop and the corpse never
   *  fell asleep. */
  minTurn: 2 * Math.PI / 180,
};

export function carryFeet(
  before: readonly RigPoint[], after: readonly RigPoint[], cones: readonly HipCone[],
  floor: (i: number, p: RigPoint) => number, limits: { share: number; minTurn: number } = FOOT_CARRY,
): RigPoint[] {
  if (limits.share <= 0) return after as RigPoint[];
  let out: RigPoint[] | null = null;
  for (const c of cones) {
    const a = c.ankle;
    if (!a) continue;
    const k0 = before[c.knee], f0 = before[c.foot], t0 = before[a.toe];
    const k1 = (out ?? after)[c.knee], f1 = (out ?? after)[c.foot], t1 = (out ?? after)[a.toe];
    if (!k0 || !f0 || !t0 || !k1 || !f1 || !t1 || t1.pinned) continue;
    // Resting on its floor by the grip's own measure (FLOOR_GRIP.contact): a toe carried by this and held by the grip
    // was turned and put back every step, and the corpse never fell asleep.
    if (t1.pos[1] <= floor(a.toe, t1) + FLOOR_GRIP.contact) continue;
    const s0 = sub(f0.pos, k0.pos), s1 = sub(f1.pos, k1.pos), l0 = len(s0), l1 = len(s1);
    if (l0 < 1e-6 || l1 < 1e-6) continue;
    // Eased in from minTurn to twice it, so a shin turning about that fast is not carried one step and left the next.
    const shinTurn = Math.acos(Math.max(-1, Math.min(1, dot3(s0, s1) / (l0 * l1))));
    const ramp = limits.minTurn <= 0 ? 1 : Math.max(0, Math.min(1, (shinTurn - limits.minTurn) / limits.minTurn));
    if (ramp <= 0) continue;
    // Where the toe would be had the foot kept its angle to the shin, at its current length.
    const off0 = sub(t0.pos, f0.pos), lt = len(sub(t1.pos, f1.pos));
    const turned = arcRotate(off0, scale(s0, 1 / l0), scale(s1, 1 / l1)), lturn = len(turned);
    if (lturn < 1e-6) continue;
    const want = add3(f1.pos, scale(turned, lt / lturn));
    let d = scale(sub(want, t1.pos), limits.share * ramp);
    // Never into the floor.
    const g = floor(a.toe, t1);
    if (t1.pos[1] + d[1] < g) d = [d[0], g - t1.pos[1], d[2]];
    out ??= after.slice();
    out[a.toe] = { ...t1, pos: add3(t1.pos, d), prev: add3(t1.prev, d) };
  }
  return out ?? (after as RigPoint[]);
}

/** One soft pass of the ankle springs (and swing dampers) on the cones that carry one. */
export function relaxAnkles(
  points: readonly RigPoint[],
  cones: readonly HipCone[],
  /** The contact height under point `i` (the corpse floor plus its lift). */
  floor: (i: number, p: RigPoint) => number,
  limits: typeof ANKLE_LIMITS = ANKLE_LIMITS,
): RigPoint[] {
  if (!cones.some(c => c.ankle)) return points as RigPoint[];
  const out = points.slice() as RigPoint[];
  for (const c of cones) {
    const a = c.ankle;
    const knee = out[c.knee], foot = out[c.foot], hip = out[c.hip], other = out[c.otherHip], toe = a && out[a.toe];
    if (!a || !knee || !foot || !hip || !other || !toe || toe.pinned) continue;
    const fr = ankleFrame(hip.pos, knee.pos, foot.pos, other.pos, c.right);
    const t = sub(toe.pos, foot.pos), lt = len(t);
    if (!fr || lt < 1e-6) continue;
    const { pitch, yaw } = ankleAngles(t, lt, fr.s, fr.r, fr.f, a.fwdSign);
    const pc = Math.max(a.pitch - limits.plantar, Math.min(a.pitch + limits.dorsi, pitch));
    const yc = Math.max(a.yaw - limits.twist, Math.min(a.yaw + limits.twist, yaw));
    if (pc === pitch && yc === yaw) continue;
    const k = limits.outside;
    const cp = Math.cos(pc), sp = Math.sin(pc), cy = Math.cos(yc), sy = Math.sin(yc);
    const fs = a.fwdSign;
    const want: Vec3 = [
      (fr.s[0] * cp + fr.f[0] * fs * sp) * cy + fr.r[0] * sy,
      (fr.s[1] * cp + fr.f[1] * fs * sp) * cy + fr.r[1] * sy,
      (fr.s[2] * cp + fr.f[2] * fs * sp) * cy + fr.r[2] * sy];
    // Toward the range: the edge's toe less the toe.
    const e: Vec3 = [want[0] * lt - t[0], want[1] * lt - t[1], want[2] * lt - t[2]], le = len(e);
    if (le < 1e-9) continue;
    const n: Vec3 = [e[0] / le, e[1] / le, e[2] / le];
    // Part of the way along the chord, then back out to the foot's length (a swing, not a shortening).
    const m: Vec3 = [t[0] + e[0] * k, t[1] + e[1] * k, t[2] + e[2] * k];
    const lm = len(m);
    let d: Vec3 = lm < 1e-6 ? [0, 0, 0] : [m[0] * lt / lm - t[0], m[1] * lt / lm - t[1], m[2] * lt / lm - t[2]];
    const ld = len(d);
    if (ld > limits.maxStep) d = scale(d, limits.maxStep / ld);
    // The floor wins: a toe on it is not pulled into it (the speed below still goes). The ankle takes the correction
    // instead (toes dug in prop the foot up), as a distance constraint gives it to the free end, and its speed heading
    // back is dropped as the toe's is. ANKLE_LIMITS.lift scales it. (Straight up only, it fought gravity and the knee
    // and no corpse of 16 settled.)
    const g = floor(a.toe, toe);
    if (toe.pos[1] <= g + ANKLE_CONTACT_M && toe.pos[1] + d[1] < g) {
      const l = limits.lift;
      if (l > 0 && !foot.pinned) {
        const fpos: Vec3 = [foot.pos[0] - d[0] * l, foot.pos[1] - d[1] * l, foot.pos[2] - d[2] * l];
        let fprev: Vec3 = [foot.prev[0] - d[0] * l, foot.prev[1] - d[1] * l, foot.prev[2] - d[2] * l];
        const fv = -((fpos[0] - fprev[0]) * n[0] + (fpos[1] - fprev[1]) * n[1] + (fpos[2] - fprev[2]) * n[2]);
        if (fv < 0) fprev = [fprev[0] - n[0] * fv, fprev[1] - n[1] * fv, fprev[2] - n[2] * fv];
        out[c.foot] = { ...foot, pos: fpos, prev: fprev };
      }
      d = [0, 0, 0];
    }
    const pos: Vec3 = [toe.pos[0] + d[0], toe.pos[1] + d[1], toe.pos[2] + d[2]];
    let prev: Vec3 = [toe.prev[0] + d[0], toe.prev[1] + d[1], toe.prev[2] + d[2]];
    // As the hip cone's `move`: drop the toe's speed against the foot still swinging it out of range.
    const vn = (pos[0] - prev[0] - (foot.pos[0] - foot.prev[0])) * n[0]
      + (pos[1] - prev[1] - (foot.pos[1] - foot.prev[1])) * n[1]
      + (pos[2] - prev[2] - (foot.pos[2] - foot.prev[2])) * n[2];
    if (vn < 0) prev = [prev[0] + n[0] * vn, prev[1] + n[1] * vn, prev[2] + n[2] * vn];
    out[a.toe] = { ...toe, pos, prev };
  }
  return out;
}
