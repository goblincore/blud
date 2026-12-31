// src/lab/sdf-zombie/webgpu/actors/corpse.ts
//
// Track fixed corpse steps, interpolated poses, sleep, wall contacts and collisions with other bodies.

import type { BoundRig } from '../../rig-bind';
import type { RigPoint } from '../../rig';
import { CORPSE_POINT_R } from '../../collapse';
import type { Vec3 } from '../../types';
import { planSubSteps, SUBSTEP_TUNING, type MotionJoints, type MotionState } from '../../motion';
import {
  CORPSE_CONTACT, clearOfBoxes, clearOfSegs, pushOutOfBodies, pushOutOfBoxes, pushOutOfSegs, type BodyHit,
  type BodyObstacle, type ContactSeg,
} from '../../corpse-contact';
import type { ActorOptions } from './contract';

/**
 * A THROWN CORPSE KNOCKS THE BODY IT HITS (owner playtest 2026-11-12: "a thrown body cant like knock or displace
 * another body"). A corpse joint that meets a standing body at `minSpeed` (m/s into it) or faster gives that body the
 * blast-class reaction (stagger.ts lurch; a soldier's medium stagger) and a root knock along the blow of `knockPerMps`
 * of the joint's speed, capped at `knockMax` (m/s; it decays at BLAST_KNOCK_DECAY, so 3 m/s is 43 cm of travel).
 * `gain` scales the stagger from `minSpeed` to `fullSpeed`. One knock a `cooldown` (sim s), and a corpse strikes a
 * body only in the step it arrives (`arrival`, s: noteBodyHit). No wound, no meter: it staggers, it does not hurt.
 * Probe (a zombie shot dead by double-barrel volleys 0.6-1.6 m in front of another, ragdoll and authored fall, 60 Hz
 * and bullet time): the first joints arrive at 3-7 m/s, one knock of 1-2.4 m/s a throw (15-35 cm of travel), the
 * same at both step sizes; a corpse settling against a body's shins is under 2 m/s.
 */
export const BODY_KNOCK = {
  minSpeed: 3, fullSpeed: 12, gain: [0.6, 1.2], knockPerMps: 0.35, knockMax: 3, cooldown: 0.6, arrival: 0.3,
} as const;

// FIXED CORPSE STEPS (owner playtest 2026-11-03, "breakdancing": a corpse
// kicking itself upright, worst in bullet time). The ragdoll's limits (bone
// lengths, the knee and hip stops, the floor) are position shoves of a fixed
// size per STEP, and the floor turns a shove into the floor into a bounce. A
// short step makes the same shove a faster speed: at quarter speed the probe
// corpses hit 145-465 m/s and threw their legs 4-16 m up (at full speed under
// 0.4 m/s, 1.3 m); half speed, which a 120 Hz screen gives every frame, was
// already 72-133 m/s. The hit-stop is worse again: stepRig carries a step's
// displacement scaled by dt / stepDt (up to 20x), so the first step after a
// near-zero one multiplied the shoves into a kick. So once the body is down
// it always steps 1/60 s (the rate it was tuned at), banking the frame time
// for the next step, and repose() draws it between its last two steps.
const CORPSE_STEP = 1 / 60;

export function createCorpsePhysics(opts: ActorOptions, joints: MotionJoints) {
  const { ground } = opts;
  /** This frame's bodies round this one (setBodyObstacles). */
  let nearBodies: readonly BodyObstacle[] = [];
  /** Where each of the corpse's rig points last was clear of the level's boxes (corpse-contact.ts pushOutOfBoxes):
   *  the side of a wall a point inside it goes back out on. Empty while the body stands. */
  let corpseSafe: (Vec3 | undefined)[] = [];
  // CORPSE SLEEP (owner playtest 2026-11-03: corpses that never stop crawling). A corpse's constraints never quite
  // agree: the bones, the stops, the hip cones, the ankles and the floor each nudge it a little every step, and a
  // body lying still drifted 2-7 cm a second at 7 s (the hip cones and the solver's own loop carried it sideways). So
  // a corpse whose every joint has moved under `speed` for `time` falls asleep: its rig keeps its pose, with no
  // speed, until something stirs it (a shot, a blast, a sever: the damage revision; or any impulse: a point whose
  // pos and prev part). 24 probe deaths each way: 21-24 asleep a median 2.7-3.1 s after the blow, at 60 Hz and in full
  // bullet time; at 0.2 m/s the feet still buzzing kept 2-5 of them awake.
  //
  // GOING NOWHERE (owner 2026-11-14: "the ragdoll corpses that never fall asleep"). The speed test alone left 45 of
  // 180 shotgun deaths awake at 10 s (a quarter, the same on main), all but six of them going nowhere: a toe, a head
  // or the pelvis lifted a centimetre a step by one pass and dropped again by gravity (0.4-1 m/s, 3 cm of travel), a
  // leg swung 10 cm to and fro by the ankle springs and the braces against the rig step's bones. So a corpse also
  // sleeps when every joint has stayed within `stray` (m) of where it was for `time`. The speed test already lets a
  // joint travel 26 cm in that time; a body that is falling or thrown leaves 12 cm in a sixth of a second. Awake at
  // 10 s of 180 (90 on open floor, 90 beside a wall), by `stray`: none 45, 4 cm 7, 8 cm 3, 12 cm 2, 16 cm 2; the
  // last two went round on the floor (collapse.ts THE FLOOR STOPS A CONE: with that, 1). Median asleep 2.6-2.8 s
  // after the death throughout.
  const CORPSE_SLEEP = { speed: 0.35, time: 0.75, stray: 0.12 };
  let corpseAnchor: Vec3[] | null = null, corpseNearT = 0;
  // THE FALL GOES LIMP (found 2026-11-14 probing sector walls). An authored fall (death-fall.ts) carries its pose
  // 1.6-2.4 m along the shot whatever is in the way, and holds every joint to it. A wall in the way stops the joints
  // and the pose goes on: every joint ends flat against the wall's face, the corpse re-anchors to that crushed shape,
  // and its bones fight the hold for good (shoulders at 12-15 m/s nine seconds after the death, never asleep). So
  // once a step's contacts (walls, bodies) move one joint more than `joint` or all of them more than `body` (m)
  // against the pose, the fall lets go (MotionConfig.releaseFall) and the body drops from there as a ragdoll.
  // A corpse lying with a hand against a wall is moved under a millimetre a step.
  const FALL_WALLED = { joint: 0.03, body: 0.1 };
  let fallWalled = false;
  /** A corpse's wall lines are asked once per this much height (m): corpseContacts SECTOR WALLS. */
  const CORPSE_WALL_BUCKET_M = 0.1;
  const NO_CONTACT_SEGS: readonly ContactSeg[] = [];
  let corpseStillT = 0, corpseSleeping = false, corpseSleepRevision = -1;
  function contacts(state: MotionState, points: RigPoint[], pointR: readonly number[] | undefined): RigPoint[] {
    const rad = (i: number) => pointR?.[i] ?? CORPSE_POINT_R;
    const arrived = points;
    corpseStepN++;
    const boxes = opts.colliders?.() ?? [];
    if (boxes.length || ground) {
      // Only the boxes and wall lines near the body (a level has hundreds).
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
      for (const p of points) for (const q of [p.pos, p.prev]) {
        x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); z0 = Math.min(z0, q[2]);
        x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]); z1 = Math.max(z1, q[2]);
      }
      const m = 0.3;
      const near = boxes.filter(b => b.max[0] > x0 - m && b.min[0] < x1 + m && b.max[1] > y0 - m && b.min[1] < y1 + m
        && b.max[2] > z0 - m && b.min[2] < z1 + m);
      // SECTOR WALLS: the lines that block at each point's own height (a line is a wall to a point below the floor
      // behind it and open to one above it: an arm over a ledge hangs down its face, a body thrown onto a ledge
      // lands on it), asked once per CORPSE_WALL_BUCKET_M of height for the whole body.
      const segsAt = new Map<number, readonly ContactSeg[]>();
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, reach = Math.hypot(x1 - x0, z1 - z0) / 2 + m;
      const segsFor = (i: number): readonly ContactSeg[] => {
        if (!ground) return NO_CONTACT_SEGS;
        const k = Math.floor((points[i]!.pos[1] - rad(i)) / CORPSE_WALL_BUCKET_M);
        let segs = segsAt.get(k);
        if (!segs) segsAt.set(k, segs = ground.blockingNear(cx, cz, reach, k * CORPSE_WALL_BUCKET_M));
        return segs;
      };
      const clear = (q: Vec3, i: number) => clearOfBoxes(q, rad(i), near) && clearOfSegs(q, rad(i), segsFor(i));
      if (near.length || ground) {
        // The corpse's first step: each point's clear place is where it was. One with none (the body died with it
        // in a wall) takes the root, at the point's height: the root only ever stands where a body can.
        points.forEach((p, i) => { if (!corpseSafe[i] && clear(p.prev, i)) corpseSafe[i] = p.prev; });
        const root = state.wander.pos;
        const safe = (i: number): Vec3 => corpseSafe[i] ?? [root[0], points[i]!.pos[1], root[2]];
        if (near.length) points = pushOutOfBoxes(points, near, rad, undefined, safe);
        if (ground) points = pushOutOfSegs(points, segsFor, rad, undefined, safe);
        points.forEach((p, i) => { if (clear(p.pos, i)) corpseSafe[i] = p.pos; });
      } else points.forEach((p, i) => { corpseSafe[i] = p.pos; });
    }
    if (nearBodies.length) points = pushOutOfBodies(points, nearBodies, opts.id, rad, undefined, undefined, undefined, noteBodyHit);
    if (points !== arrived && !fallWalled && state.fallKind) {
      let most = 0, sum = 0;
      for (let i = 0; i < points.length; i++) {
        const a = arrived[i]!.pos, b = points[i]!.pos, d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
        most = Math.max(most, d); sum += d;
      }
      if (most > FALL_WALLED.joint || sum > FALL_WALLED.body) fallWalled = true;
    }
    return points;
  }
  /** The standing bodies this corpse struck (BODY_KNOCK), by actor id: the fastest blow each. A blow counts only on
   *  ARRIVAL: an authored fall's pose pulls its joints at a body in the way 17 cm a step for as long as it stands
   *  there (10 m/s "into" it, every step, with the corpse not moving at all), so a body this corpse was already
   *  pressing within `BODY_KNOCK.arrival` is not struck again. */
  const bodyHits = new Map<number, { dir: Vec3; speed: number }>();
  const bodyPressT = new Map<number, number>(), bodyArrivedN = new Map<number, number>();
  let corpseStepN = 0;
  const noteBodyHit: BodyHit = (o, n, into) => {
    if (o.kind !== 'upright') return;
    const speed = into / CORPSE_STEP;
    if (speed < BODY_KNOCK.minSpeed) return;
    const last = bodyPressT.get(o.id);
    bodyPressT.set(o.id, corpseStepN);
    if (last === undefined || (corpseStepN - last) * CORPSE_STEP >= BODY_KNOCK.arrival) bodyArrivedN.set(o.id, corpseStepN);
    // Only the step it arrived in strikes (the fastest joint of that step).
    if (bodyArrivedN.get(o.id) !== corpseStepN) return;
    if (speed > (bodyHits.get(o.id)?.speed ?? 0)) bodyHits.set(o.id, { dir: [-n[0], 0, -n[2]], speed });
  };

  function wake(): void {
    corpseSleeping = false;
    corpseStillT = 0;
    corpseAnchor = null;
    corpseNearT = 0;
  }

  function asleep(bound: BoundRig, damageRevision: number): boolean {
    if (!corpseSleeping) return false;
    const stirred = damageRevision !== corpseSleepRevision || bound.rig.points.some(p =>
      p.pos[0] !== p.prev[0] || p.pos[1] !== p.prev[1] || p.pos[2] !== p.prev[2]);
    if (stirred) wake();
    return corpseSleeping;
  }
  /** After a corpse step: counts the time every joint has stayed slow, and puts the body to sleep once it is enough. */
  function settle(bound: BoundRig, damageRevision: number, before: readonly RigPoint[], dt: number): BoundRig {
    const now = bound.rig.points;
    let most = 0;
    for (let i = 0; i < now.length; i++) {
      const a = now[i]!.pos, b = before[i]?.pos ?? a;
      most = Math.max(most, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
    }
    corpseStillT = most <= CORPSE_SLEEP.speed * dt ? corpseStillT + dt : 0;
    // GOING NOWHERE: every joint within `stray` of where it was when the clock started.
    let strayed = !corpseAnchor || corpseAnchor.length !== now.length;
    for (let i = 0; !strayed && i < now.length; i++) {
      const a = now[i]!.pos, b = corpseAnchor![i]!;
      strayed = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) > CORPSE_SLEEP.stray;
    }
    if (strayed) { corpseAnchor = now.map(p => p.pos); corpseNearT = 0; } else corpseNearT += dt;
    if (corpseStillT < CORPSE_SLEEP.time && corpseNearT < CORPSE_SLEEP.time) return bound;
    corpseSleeping = true;
    corpseSleepRevision = damageRevision;
    return { ...bound, rig: { ...bound.rig, points: now.map(p => ({ ...p, prev: p.pos })) } };
  }

  let corpseBank = 0;
  /** The corpse's points one fixed step back, and how far on toward the latest the drawn pose sits. */
  let corpseBefore: readonly RigPoint[] | null = null;
  let corpseBlend = 1;
  function drawn(bound: BoundRig): BoundRig {
    const before = corpseBefore, now = bound.rig.points;
    if (!before || corpseBlend >= 1 || before.length !== now.length) return bound;
    const t = corpseBlend;
    const points = now.map((p, i) => {
      const b = before[i]!.pos;
      return { ...p, pos: [b[0] + (p.pos[0] - b[0]) * t, b[1] + (p.pos[1] - b[1]) * t, b[2] + (p.pos[2] - b[2]) * t] as Vec3 };
    });
    return { ...bound, rig: { ...bound.rig, points } };
  }

  /** Asleep, with nothing left to draw between: `drawn` gives the pose of the last step, whatever the time. */
  function still(bound: BoundRig): boolean {
    return corpseSleeping && corpseBefore === bound.rig.points;
  }

  function subSteps(dt: number, collapsed: boolean): number[] {
    if (!collapsed) {
      corpseBank = 0;
      corpseBefore = null;
      corpseBlend = 1;
      if (corpseSafe.length) corpseSafe = [];
      fallWalled = false;
      return planSubSteps(dt);
    }
    corpseBank = Math.min(corpseBank + Math.max(0, dt), SUBSTEP_TUNING.maxCatchup);
    const n = Math.floor(corpseBank / CORPSE_STEP + 1e-9);
    corpseBank = Math.max(0, corpseBank - n * CORPSE_STEP);
    // Draw one step behind the simulation, interpolated by the remaining fraction.
    corpseBlend = corpseBank / CORPSE_STEP;
    return Array.from({ length: n }, () => CORPSE_STEP);
  }

  function obstacles(bound: BoundRig, state: MotionState, collapsed: boolean): BodyObstacle[] {
    const pts = bound.rig.points, ix = joints.index;
    if (!collapsed) {
      let lo = Infinity, hi = -Infinity;
      for (const p of pts) { lo = Math.min(lo, p.pos[1]); hi = Math.max(hi, p.pos[1]); }
      const at = state.wander.pos;
      return [{ id: opts.id, kind: 'upright', x: at[0], z: at[2], r: CORPSE_CONTACT.uprightR, y0: lo + CORPSE_CONTACT.kneeY, y1: hi }];
    }
    return (['pelvis', 'chest', 'head'] as const).flatMap(n => {
      const k = ix[n];
      return k === undefined || !pts[k] ? [] : [{ id: opts.id, kind: 'sphere' as const, c: pts[k]!.pos, r: CORPSE_CONTACT.trunkR }];
    });
  }

  return {
    contacts, wake, asleep, settle, still, drawn, subSteps, obstacles,
    rememberPose(bound: BoundRig) { corpseBefore = bound.rig.points; },
    get releaseFall() { return fallWalled; },
    setBodyObstacles: (obstacles: readonly BodyObstacle[]) => { nearBodies = obstacles; },
    takeBodyHits: () => {
      if (!bodyHits.size) return [];
      const hits = [...bodyHits].map(([id, h]) => ({ id, ...h }));
      bodyHits.clear();
      return hits;
    },
  };
}
