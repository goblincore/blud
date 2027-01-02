// src/lab/sdf-zombie/rig.ts
//
// The verlet rig solver: points, constraints, bend limits, head and guard keep-outs, and stepRig.

import type { Vec3 } from './types';
import type { MorphWeights } from './morph';
import { add, cross, dot, len, lerp, normalize, qFromAxisAngle, qMul, qFromTo, qRotate, scale, sub } from './vec';

export interface RigPoint { pos: Vec3; prev: Vec3; pinned: boolean }
export interface RigConstraint { a: number; b: number; rest: number; stiffness: number }

/** Elbow limits expressed in the authored upper-arm frame. */
export interface RigBendConstraint {
  root: number;
  mid: number;
  end: number;
  restUpper: Vec3;
  restPole: Vec3;
  /** Optional forward-fold limit in radians, in [π/2, π); 150° for zombies. */
  maxFlex?: number;
  /** THE LIVE HINGE (zombie knee spike 2026-11-02): two rig points whose a -> b direction is the joint's hinge axis
   *  in the body (hipL -> hipR for a knee, shoulderL -> shoulderR for an elbow). Present, the pole is
   *  `axisSign * cross(upper, axis)`, so it rolls with the trunk. Absent, the pole is restPole carried by the body yaw
   *  and the upper bone's shortest swing, which ignores a roll: on every face-down free-ragdoll corpse it pointed
   *  130-165° from the true back, so the stop let the knee fold the wrong way and blocked the right one. */
  axis?: readonly [number, number];
  /** +1 or -1: fixes the cross product's sign so the live pole matches restPole at rest. */
  axisSign?: number;
  /** With `axis`: how far (rad) the lower bone may leave the hinge plane. The rig has no twist, so this stands in for
   *  the hip's (shoulder's) rotation; absent = no plane limit (only the half-plane stops). */
  planeSlack?: number;
  /** The end may be planted (a foot, collapse.ts plantFeet): a pinned end moves the mid instead (plantedKnee) and
   *  lets go when it cannot. Absent, a pinned end skips the stop (a held hand). */
  plants?: boolean;
  /** Use `axis` only while the body is down (RigState.collapsed): an elbow's stop rolls with a corpse's chest, and a
   *  live arm keeps the stop its swings were tuned on. */
  axisWhenDown?: boolean;
}

/** A limb segment (two rig points) the head capsule keeps out. */
export interface RigKeepOutLimb {
  a: number;
  b: number;
  /** Required distance between this segment's axis and the head capsule's axis
   *  (m): the head radius plus the limb's, capped at the REST distance so a
   *  body authored with an arm already touching its head keeps its rest pose. */
  clearance: number;
}

/**
 * THE HEAD KEEP-OUT: a capsule along the live skull axis (pivot -> tip) that
 * the arms may not enter. The rig had distance constraints and an elbow stop
 * and nothing between a limb and the head, so a swinging forearm passed
 * straight through the face (zombie hook/sweep: 7-9 cm deep; a flail hit's
 * stagger shoves the hands up through it too). The limbs yield; the head never
 * does -- it is placed by the neck and its own cone clamp.
 */
export interface RigHeadKeepOut {
  /** Rig point of the neck pivot and of the skull tip: the capsule's axis. */
  pivot: number;
  tip: number;
  /** The capsule's end CENTRES, metres along pivot -> tip from the pivot. */
  t0: number;
  t1: number;
  radius: number;
  limbs: RigKeepOutLimb[];
}

export interface RigState {
  points: RigPoint[];
  constraints: RigConstraint[];
  /** Authored pose. Points are pulled back toward this every step. */
  restPose: Vec3[];
  /** Animated weight-bearing joints that must not spring away from contact. */
  posePins?: readonly number[];
  /** Most one bend-stop pass moves a bone's end (m); absent, the stop puts it straight back in range. A corpse sets
   *  it (game-actor.ts CORPSE_BEND_STEP_M): see constrainRigBends. */
  bendStepCap?: number;
  /** The body is down (a corpse): the bends marked axisWhenDown use their live hinge. */
  collapsed?: boolean;
  bends?: RigBendConstraint[];
  /** Heading of the authored body frame; independent of flinch/rest targets. */
  bodyYaw?: number;
  /** Fallen structural actors rotate the skull with the full rig, not an upright gaze cone. */
  headFollowsRig?: boolean;
  /** The dt of the last stepRig (s). Verlet keeps velocity as last step's displacement, so the next step
   *  rescales it by dt / stepDt, and impulseAt reads it to turn a 60 Hz shove into this step's
   *  displacement. Absent = 1/60. Without it a bullet-time step (0.2x) carried 5x the speed. */
  stepDt?: number;
  /** A corpse's skull letting go of its look cone (0..1, MotionFrame.headFollow):
   *  0 clamps it as standing, 1 lies it with the neck. headFollowsRig wins. */
  headFollow?: number;
  /** A LIVING body whose trunk leaves the upright (MotionProfile.stalker, on all fours): its trunk flesh turns with the
   *  spine and pelvis bones as a corpse's does, while its head keeps its look cone. */
  trunkFollows?: boolean;
  /** THE SURFACE a living body is on, when it is not a floor (the imp on a wall or a ceiling, wall-crawl.ts): the turn from
   *  standing to lying along it, over `bodyYaw`. rig-bind/tilt.ts poses him standing and turns the result. Absent = a floor. */
  tilt?: [number, number, number, number];
  /** THE JAW's gape (rad, jaw.ts), from MotionFrame.jawGape: rig-bind opens
   *  the `on jaw` prims by it. Absent = shut. An explicit scalar rather than
   *  a read of the jaw point: the pivot moves ~2.5 cm a step at a walk, and
   *  an angle measured off a point one step stale is off by ~0.2 rad. */
  jawGape?: number;
  /** PER-PRIM MORPH weights by face channel (morph.ts; goblin expressions Task 12), from expression.ts `actuate`: applyRig moves
   *  every prim that declares a morph by its channel's weight. Absent, or every weight 0, changes nothing. */
  morphs?: MorphWeights;
  /** Per-point multiplier on the rest pull (absent = 1 everywhere). A CLOTH
   *  pendulum point (the cultist's `hem`) springs to its target far more
   *  loosely than a joint, so it lags and overshoots instead of snapping. */
  restScale?: readonly number[];
  /** WIND on cloth: an acceleration (m/s^2, world) added to every point whose
   *  restScale is below 1 — the cloth pendulums, never a joint. Absent = no
   *  wind. The host modulates it (gusts); the rig just integrates it. */
  clothForce?: Vec3;
  /** Arms stay out of the head (absent = no collision). */
  headKeepOut?: RigHeadKeepOut;
  /** Arms stay out of the torso: one guard sphere per torso ellipsoid, each
   *  riding the joint and offset its prim is bound to. A hit moves the lower torso
   *  at full strength and the arms at a share of it, and a swing can carry an arm
   *  across the body; nothing stopped either. */
  torsoGuards?: RigGuardSphere[];
}

/** A sphere that follows a rig point (`offset` is in the rest frame and turns with
 *  the body yaw, exactly as a bound prim's endpoint offset does) and keeps limb
 *  segments out. Each limb's `clearance` is centre-to-axis distance for THIS sphere. */
export interface RigGuardSphere {
  point: number;
  offset: Vec3;
  limbs: RigGuardLimb[];
}

/** A limb segment guarded at several points along its length. A single
 *  closest-point test cannot ask for more clearance mid-arm than at the shoulder
 *  end (which sits at the torso by design), so each sample carries its own. */
export interface RigGuardLimb {
  a: number;
  b: number;
  /** Fractions along a -> b, each with the centre distance it must keep. */
  samples: { s: number; clearance: number }[];
}

/**
 * Stop forbidden extension and excessive flexion while retaining forearm
 * length and permitted recoil. The wrist slides to the allowed boundaries;
 * shoulder and elbow remain where physics put them.
 * Pure so both the impulse path and post-integration callers can use it.
 * `floorY` is the floor fallback's plane; `floorAt` (sector levels) replaces it with the floor
 * under the wrist (`from`: the wrist before this stop, for the caller to judge its rise), so a forearm over a ledge hangs down it instead of being held level.
 */
export function constrainRigBends(
  state: RigState, floorY?: number, floorAt?: (x: number, z: number, from: Vec3) => number,
): RigState {
  let points = state.points;
  for (const bend of state.bends ?? []) {
    const root = points[bend.root]!, mid = points[bend.mid]!, end = points[bend.end]!;
    if (end.pinned && !(bend.plants && bend.axis)) continue;
    const upper = sub(mid.pos, root.pos), fore = sub(end.pos, mid.pos);
    const foreLength = len(fore);
    if (len(upper) < 1e-8 || foreLength < 1e-8) continue;
    // Recoil can move the animation target itself through the wrong side.
    // The stop belongs to the authored arm, never to that transient target.
    // Carry its pole through body yaw and then the upper arm's residual swing.
    const pole = livePole(points, bend, upper, state.collapsed) ?? (() => {
      const turn = qFromAxisAngle([0, 1, 0], state.bodyYaw ?? 0);
      // On a wall or a ceiling his elbows and knees fold his way, not the floor's.
      const yaw = state.tilt ? qMul(state.tilt, turn) : turn;
      return normalize(qRotate(qFromTo(qRotate(yaw, bend.restUpper), normalize(upper)), qRotate(yaw, bend.restPole)));
    })();
    const normals = [pole];
    if (bend.maxFlex !== undefined) normals.push(sub(scale(normalize(upper), Math.sin(bend.maxFlex)),
      scale(pole, Math.cos(bend.maxFlex))));
    // The hinge plane holds upper and pole; `hinge` is its normal. The BEND (the lower bone's share off the upper's
    // line) may point within planeSlack of the plane: measured on the whole bone instead, a 20° slack let a knee
    // bent under 20° point straight sideways, the buckle that read as broken.
    const hinge = bend.axis && bend.planeSlack !== undefined ? normalize(cross(normalize(upper), pole)) : null;
    const uHat = normalize(upper);
    const offPlane = (d: Vec3) => hinge
      ? Math.abs(dot(d, hinge)) - Math.sin(bend.planeSlack!) * len(sub(d, scale(uHat, dot(d, uHat)))) : -1;
    if (normals.every(n => dot(fore, n) >= -1e-9) && offPlane(fore) <= 1e-9) continue;
    if (end.pinned) {
      // A planted foot (collapse.ts plantFeet) stays put: the knee goes where the bones allow. A knee that would go
      // under the floor (the body has come down past the foot) cannot be held there: the floor threw it back up
      // and launched the corpse 0.6 m. The foot lets go and the stop below swings it as for any free end.
      const knee = plantedKnee(points, bend, state.bendStepCap);
      const kneeFloor = !knee ? undefined : floorAt ? floorAt(knee.pos[0], knee.pos[2], mid.pos) : floorY;
      if (knee && (kneeFloor === undefined || knee.pos[1] >= kneeFloor)) {
        if (points === state.points) points = points.slice();
        points[bend.mid] = knee;
        continue;
      }
      if (!bend.axis) continue;
      if (points === state.points) points = points.slice();
      points[bend.end] = { ...end, pinned: false, prev: end.pos };
    }
    let dir = normalize(fore);
    // Project onto extension first, then maximum flexion. For our 150°
    // flexion limit the inward normals have positive dot product, so the
    // second projection cannot undo the first. Sideways carry is retained.
    for (const normal of normals) {
      const forbidden = dot(dir, normal);
      if (forbidden >= 0) continue;
      const tangent = sub(dir, scale(normal, forbidden));
      dir = len(tangent) < 1e-8 ? normalize(upper) : normalize(tangent);
    }
    // Then the hinge plane: turn the bend about the upper bone to within planeSlack of the pole side, keeping the
    // fold angle. The stops above have already put the bend on the pole side, and a bigger pole share only moves
    // the bone further inside both of them.
    let planeSide = 0;
    if (hinge && offPlane(dir) > 1e-9) {
      planeSide = Math.sign(dot(dir, hinge));
      const along = dot(dir, uHat), bendLen = len(sub(dir, scale(uHat, along)));
      dir = normalize(add(scale(uHat, along), scale(add(scale(pole, Math.cos(bend.planeSlack!)),
        scale(hinge, planeSide * Math.sin(bend.planeSlack!))), bendLen)));
    }
    let pos = add(mid.pos, scale(dir, foreLength));
    const fy = floorAt ? floorAt(pos[0], pos[2], end.pos) : floorY;
    // A capped stop (state.bendStepCap) skips the floor fallback below: the floor contact lifts the end next step.
    if (state.bendStepCap === undefined && fy !== undefined && pos[1] < fy && mid.pos[1] >= fy) {
      // Floor contact already positioned the elbow above ground. A horizontal
      // forearm in the allowed half-plane satisfies BOTH constraints without
      // shortening the segment or undoing contact by pushing the wrist down.
      const horizontalPole: Vec3 = [pole[0], 0, pole[2]];
      let horizontal: Vec3 = [dir[0], 0, dir[2]];
      const h2 = dot(horizontalPole, horizontalPole);
      if (h2 > 1e-12 && dot(horizontal, horizontalPole) < 0)
        horizontal = sub(horizontal, scale(horizontalPole, dot(horizontal, horizontalPole) / h2));
      if (len(horizontal) < 1e-8) horizontal = cross([0, 1, 0], horizontalPole);
      if (len(horizontal) < 1e-8) horizontal = [1, 0, 0];
      if (normals.some(n => dot(horizontal, n) < -1e-9)) {
        // The horizontal floor fallback must satisfy the flexion stop too.
        // A feasible horizontal wedge has a boundary perpendicular to one
        // of these normals. Pick its closest valid boundary direction.
        const candidates = normals.flatMap(n => {
          const v = normalize(cross([0, 1, 0], n));
          return [v, scale(v, -1)];
        }).filter(v => len(v) > 1e-8 && normals.every(n => dot(v, n) >= -1e-9));
        candidates.sort((a, b) => dot(b, dir) - dot(a, dir));
        if (candidates[0]) horizontal = candidates[0];
      }
      // A live hinge lays the bone flat IN its plane (the plane's horizontal line), not wherever is flat: the floor
      // turned a buckling knee 77° sideways the frame its foot landed. A level plane (a knee lying on its side)
      // has no such line and keeps the choice above.
      const level = hinge ? cross(hinge, [0, 1, 0]) : null;
      if (level && len(level) > 1e-3 && offPlane(horizontal) > 1e-9) {
        // Ranked on the wanted `dir` with a pull toward where the bone already points: on `dir` alone a near tie
        // could flip a resting foot to the far side of its knee in one frame.
        const cur = normalize(sub(end.pos, mid.pos));
        const rank = (v: Vec3) => dot(v, dir) + 0.5 * dot(v, cur);
        const ok = [normalize(level), scale(normalize(level), -1)].filter(v => normals.every(n => dot(v, n) >= -1e-9));
        // A bone already lying straight stays straight: the stops' edge sits on a flat line, and a hair across it
        // turned the straight fallback below into that line, a snap of the foot past 90 deg.
        if (dot(cur, uHat) > 0.97) ok.push(uHat);
        ok.sort((a, b) => rank(b) - rank(a));
        // No flat line in the plane clears the stops (a face-up leg whose knee sits below its hip: its back of knee
        // faces the floor): lie it straight in the plane rather than turning the shin sideways (which read as a
        // broken knee). SPIKE OPEN ISSUE: the end can sit up to ~4 cm under the floor plane at the end of the frame.
        // Tried and worse: holding the end on the floor short of its length (2 of 8 seeds never settled), lifting
        // the knee with it (every corpse crept ~2 mm a frame), the flat direction nearest the plane (knees sideways).
        horizontal = ok[0] ?? normalize(upper);
      }
      dir = normalize(horizontal);
      pos = add(mid.pos, scale(dir, foreLength));
    }
    // THE CAPPED STOP (corpse legs, owner playtest 2026-11-03: legs that "slide out flat", a still corpse that kicked a
    // leg up to vertical). Put straight back in range, a shin far out of it (the pole turns with the trunk, the hip
    // cones and the floor move the knee) teleported the foot across the knee, up to 1.3 m in one 1/60 s step, and
    // the floor fallback above laid every folded leg flat or straight. The bones then dragged the shin and toe after
    // the foot, which is the kick. Capped, the stop swings the bone back over a few steps.
    if (state.bendStepCap !== undefined) {
      const move = sub(pos, end.pos), d = len(move);
      if (d > state.bendStepCap) {
        dir = normalize(sub(add(end.pos, scale(move, state.bendStepCap / d)), mid.pos));
        pos = add(mid.pos, scale(dir, foreLength));
      }
    }
    // Moving pos without prev would inject another impulse. Keep allowed
    // velocity, remove only the relative velocity driving through the stop.
    let velocity = sub(end.pos, end.prev);
    for (const normal of normals) {
      if (dot(dir, normal) > 1e-7) continue; // this limit is not in contact
      const intoStop = dot(sub(velocity, sub(mid.pos, mid.prev)), normal);
      if (intoStop < 0) velocity = sub(velocity, scale(normal, intoStop));
    }
    if (hinge && planeSide !== 0) {
      const outward = dot(sub(velocity, sub(mid.pos, mid.prev)), hinge) * planeSide;
      if (outward > 0) velocity = sub(velocity, scale(hinge, outward * planeSide));
    }
    if (points === state.points) points = points.slice();
    points[bend.end] = { ...end, pinned: false, pos, prev: sub(pos, velocity) };
  }
  return points === state.points ? state : { ...state, points };
}

/**
 * THE PLANTED KNEE. The stop above fixes a bend by swinging the END, right for a hand in the air; a corpse's planted
 * foot (collapse.ts plantFeet, pinned) must not move, so the KNEE goes where the two bone lengths put it between hip
 * and foot, on the forward side of that line in the hinge plane: a sinking hip folds the knee forward, as a body
 * kneels. Moved with its prev (no speed added). Null when it cannot (no hinge, a span the bones cannot make, a
 * degenerate frame): the knee stays where physics put it.
 */
function plantedKnee(points: readonly RigPoint[], bend: RigBendConstraint, stepCap?: number): RigPoint | null {
  if (!bend.axis) return null;
  const root = points[bend.root]!, mid = points[bend.mid]!, end = points[bend.end]!;
  const a = points[bend.axis[0]], b = points[bend.axis[1]];
  if (mid.pinned || !a || !b) return null;
  const l1 = len(sub(mid.pos, root.pos)), l2 = len(sub(end.pos, mid.pos));
  const span = sub(end.pos, root.pos), d = len(span);
  if (d < 1e-6 || d >= l1 + l2 || d <= Math.abs(l1 - l2)) return null;
  const u = scale(span, 1 / d);
  // Forward: opposite the pole the stop builds for a straight leg (livePole with the span as the upper bone).
  const back = scale(cross(u, sub(b.pos, a.pos)), bend.axisSign ?? 1);
  if (len(back) < 1e-6) return null;
  const w = scale(normalize(back), -1);
  const x = (l1 * l1 - l2 * l2 + d * d) / (2 * d), r = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  let pos = add(root.pos, add(scale(u, x), scale(w, r)));
  // Capped like the stop (RigState.bendStepCap): a knee pushed off its hinge plane (a corpse's legs pressed together)
  // was put back in ONE step, a 40-90 cm snap that the next verlet step carried on as speed (2026-11-03).
  const move = sub(pos, mid.pos), dm = len(move);
  if (stepCap !== undefined && dm > stepCap) pos = add(mid.pos, scale(move, stepCap / dm));
  return { ...mid, pos, prev: add(mid.prev, sub(pos, mid.pos)) };
}

/** The pole from the live hinge axis (RigBendConstraint.axis), or null without one (or when it is degenerate: the
 *  upper bone along the axis). */
function livePole(points: readonly RigPoint[], bend: RigBendConstraint, upper: Vec3, collapsed?: boolean): Vec3 | null {
  if (!bend.axis || (bend.axisWhenDown && !collapsed)) return null;
  const a = points[bend.axis[0]], b = points[bend.axis[1]];
  if (!a || !b) return null;
  const pole = scale(cross(upper, sub(b.pos, a.pos)), bend.axisSign ?? 1);
  return len(pole) < 1e-8 ? null : normalize(pole);
}

/** Closest points between segments p1-q1 and p2-q2 (Ericson, Real-Time
 *  Collision Detection 5.1.9): the parameters s, t in [0,1] along each. */
export function closestSegmentPoints(p1: Vec3, q1: Vec3, p2: Vec3, q2: Vec3): { s: number; t: number } {
  const d1 = sub(q1, p1), d2 = sub(q2, p2), r = sub(p1, p2);
  const a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r);
  const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
  if (a <= 1e-12 && e <= 1e-12) return { s: 0, t: 0 };
  let s: number, t: number;
  if (a <= 1e-12) { s = 0; t = clamp01(f / e); }
  else {
    const c = dot(d1, r);
    if (e <= 1e-12) { t = 0; s = clamp01(-c / a); }
    else {
      const b = dot(d1, d2), denom = a * e - b * b;
      s = denom > 1e-12 ? clamp01((b * f - c * e) / denom) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = clamp01(-c / a); }
      else if (t > 1) { t = 1; s = clamp01((b - c) / a); }
    }
  }
  return { s, t };
}

/** The head capsule's end centres in the CURRENT pose, or null when the skull
 *  is degenerate. */
export function headCapsule(points: readonly RigPoint[], ko: RigHeadKeepOut): [Vec3, Vec3] | null {
  const pv = points[ko.pivot]!.pos, tp = points[ko.tip]!.pos;
  const axis = sub(tp, pv);
  if (len(axis) < 1e-6) return null;
  const u = normalize(axis);
  return [add(pv, scale(u, ko.t0)), add(pv, scale(u, ko.t1))];
}

/**
 * Push every kept-out limb segment out of the head capsule. Position-based:
 * the limb's ends move by their share of the penetration, and `prev` moves with
 * them so the correction injects no velocity (a limb pressed against the head
 * slides along it instead of bouncing off). Pinned points do not move.
 */
export function applyHeadKeepOut(points: RigPoint[], ko: RigHeadKeepOut | undefined, pushed?: Vec3[]): RigPoint[] {
  if (!ko || ko.limbs.length === 0) return points;
  const cap = headCapsule(points, ko);
  if (!cap) return points;
  let out = points;
  for (const limb of ko.limbs) {
    const A = out[limb.a]!, B = out[limb.b]!;
    const { s, t } = closestSegmentPoints(A.pos, B.pos, cap[0], cap[1]);
    const cl = add(A.pos, scale(sub(B.pos, A.pos), s));
    const ch = add(cap[0], scale(sub(cap[1], cap[0]), t));
    const delta = sub(cl, ch);
    const dist = len(delta);
    if (dist >= limb.clearance) continue;
    // Axes crossing (dist ~ 0) has no normal: go outward from the head axis at
    // the limb's midpoint, else sideways.
    let n: Vec3;
    if (dist > 1e-6) n = scale(delta, 1 / dist);
    else {
      const mid = scale(add(A.pos, B.pos), 0.5);
      const away = sub(mid, ch);
      n = len(away) > 1e-6 ? normalize(away) : [1, 0, 0];
    }
    const push = limb.clearance - dist;
    // Share of the correction per end (PBD weights); a pinned end takes none.
    // A weight is floored so a closest point right at the fixed end cannot
    // demand an unbounded push from the other.
    let wA = !A.pinned ? 1 - s : 0;
    let wB = !B.pinned ? s : 0;
    if (wA > 0) wA = Math.max(wA, 0.25);
    if (wB > 0) wB = Math.max(wB, 0.25);
    const denom = wA * wA + wB * wB;
    if (denom < 1e-9) continue;
    if (out === points) out = points.slice();
    if (wA > 0) out[limb.a] = keptOut(A, scale(n, (push * wA) / denom), limb.a, pushed);
    if (wB > 0) out[limb.b] = keptOut(B, scale(n, (push * wB) / denom), limb.b, pushed);
  }
  return out;
}

/** One keep-out push on one point. Alone (no `pushed`), `prev` moves with it, so the push adds no speed. Inside
 *  stepRig's solve (`pushed`: the push each point has had this step) only the position moves, and stepRig settles
 *  the speed once at the end (KEEP-OUTS ADD NO SPEED). */
function keptOut(p: RigPoint, d: Vec3, i: number, pushed: Vec3[] | undefined): RigPoint {
  if (!pushed) return { ...p, pos: add(p.pos, d), prev: add(p.prev, d) };
  pushed[i] = add(pushed[i] ?? [0, 0, 0], d);
  return { ...p, pos: add(p.pos, d) };
}

/** Push limb segments out of the guard spheres. Same position-based scheme as the
 *  head capsule (applyHeadKeepOut): ends move by their share, `prev` moves with
 *  them so no velocity is injected, pinned ends stay. */
export function applyGuardSpheres(
  points: RigPoint[], guards: readonly RigGuardSphere[] | undefined, bodyYaw = 0, pushed?: Vec3[],
): RigPoint[] {
  if (!guards || guards.length === 0) return points;
  const cy = Math.cos(bodyYaw), sy = Math.sin(bodyYaw);
  let out = points;
  for (const g of guards) {
    const base = out[g.point]!.pos;
    // Rotation about +Y by bodyYaw, the convention bound prim offsets use.
    const c: Vec3 = [
      base[0] + g.offset[0] * cy + g.offset[2] * sy,
      base[1] + g.offset[1],
      base[2] - g.offset[0] * sy + g.offset[2] * cy,
    ];
    for (const limb of g.limbs) {
      for (const smp of limb.samples) {
        const A = out[limb.a]!, B = out[limb.b]!;
        const s = smp.s;
        const P = add(A.pos, scale(sub(B.pos, A.pos), s));
        const delta = sub(P, c);
        const dist = len(delta);
        if (dist >= smp.clearance) continue;
        const n: Vec3 = dist > 1e-6 ? scale(delta, 1 / dist) : [c[0] >= base[0] ? 1 : -1, 0, 0];
        const push = smp.clearance - dist;
        let wA = !A.pinned ? 1 - s : 0;
        let wB = !B.pinned ? s : 0;
        if (wA > 0) wA = Math.max(wA, 0.25);
        if (wB > 0) wB = Math.max(wB, 0.25);
        const denom = wA * wA + wB * wB;
        if (denom < 1e-9) continue;
        if (out === points) out = points.slice();
        if (wA > 0) out[limb.a] = keptOut(A, scale(n, (push * wA) / denom), limb.a, pushed);
        if (wB > 0) out[limb.b] = keptOut(B, scale(n, (push * wB) / denom), limb.b, pushed);
      }
    }
  }
  return out;
}

export interface StepOpts {
  gravity: Vec3;
  /** Velocity bleed per 1/60 s, 0..1 (scaled to the step like restStiffness). */
  damping: number;
  iterations: number;
  /**
   * Pull back toward restPose, 0..1 per 1/60 s. Borrowed from goober-test's
   * Rope: without it the chain has nothing to return to and gravity drags the
   * silhouette away permanently. With it, an impulse stretches the limb and it
   * springs home.
   */
  restStiffness: number;
}

export function makeRig(
  points: { pos: Vec3; pinned: boolean }[],
  constraints: RigConstraint[],
): RigState {
  return {
    points: points.map(p => ({ pos: p.pos, prev: p.pos, pinned: p.pinned })),
    constraints,
    restPose: points.map(p => p.pos),
  };
}

/**
 * One Verlet step: integrate, pull toward the rest pose, then relax
 * constraints. Returns new state; the input is untouched, which keeps this
 * trivially testable at ~20 points.
 */
export function stepRig(state: RigState, dt: number, opts: StepOpts): RigState {
  // Frame-rate independent rest pull, same shaping as goober-test's Rope.
  const frames = Math.max(dt, 1e-4) * 60;
  const st = 1 - Math.pow(1 - opts.restStiffness, frames);
  const stOf = (i: number): number => {
    const k = state.restScale?.[i];
    return k === undefined || k === 1 ? st : 1 - Math.pow(1 - opts.restStiffness * k, frames);
  };

  // TIME-CORRECTED VERLET: last step's displacement is velocity × the last dt; carry the velocity, not the
  // displacement, into this step (a slow-motion step is shorter, so it moves less), and bleed per 1/60 s.
  const carry = (state.stepDt ? Math.min(20, Math.max(0.05, dt / state.stepDt)) : 1)
    * Math.pow(1 - opts.damping, frames);
  // KEEP-OUTS ADD NO SPEED. A keep-out push used to move `prev` with the point, each pass. Where the bones then pulled
  // the point back in (an arm's shoulder end sits at the torso by design), the position ended where it began and
  // `prev` kept the shove: every pass of every step left the limb moving INTO the keep-out by the push. The rest pull
  // bleeds that at a 1/60 s step; at a bullet-time step it bleeds a fifth as much and the speed doubled each step
  // (owner clip 2026-11-12: a standing zombie under shotgun fire whips its head and arms about; 116 m/s and bones
  // 29% out of length at 0.2x, 18 m/s and 3% at full speed). So the passes move positions only, and one settle at
  // the end moves `prev` by the share of the push the solve let stand (`free`: where each point was before it).
  // A corpse (state.collapsed) keeps the old push: it steps a fixed 1/60 s (game-actor.ts FIXED CORPSE STEPS), where
  // the rest of its stack was tuned on it, and with the settle a lying corpse kept one joint stirring and never fell
  // asleep (game-actor-corpse-steps.test.ts).
  const keepOuts = !!(state.headKeepOut || state.torsoGuards) && !state.collapsed;
  const pushed: Vec3[] | undefined = keepOuts ? [] : undefined;
  const free: Vec3[] = [];
  let points = state.points.map((p, i) => {
    if (state.posePins?.includes(i)) return { pos: state.restPose[i]!, prev: state.restPose[i]!, pinned: true };
    if (p.pinned) return { ...p, prev: p.pos };
    const vel = scale(sub(p.pos, p.prev), carry);
    let next = add(add(p.pos, vel), scale(opts.gravity, dt * dt));
    if (state.clothForce && (state.restScale?.[i] ?? 1) < 1) next = add(next, scale(state.clothForce, dt * dt));
    const sti = stOf(i);
    if (sti > 0) next = lerp(next, state.restPose[i]!, sti);
    next = sanitize(next, p.pos);
    if (keepOuts) free[i] = next;
    return { pos: next, prev: p.pos, pinned: false };
  });

  for (let it = 0; it < opts.iterations; it++) {
    for (const c of state.constraints) {
      const pa = points[c.a]!, pb = points[c.b]!;
      const delta = sub(pb.pos, pa.pos);
      const dist = len(delta);
      if (dist === 0) continue;
      const correction = scale(delta, ((dist - c.rest) / dist) * c.stiffness * 0.5);
      if (!pa.pinned) pa.pos = add(pa.pos, correction);
      if (!pb.pinned) pb.pos = sub(pb.pos, correction);
    }
    points = applyGuardSpheres(applyHeadKeepOut(points, state.headKeepOut, pushed), state.torsoGuards, state.bodyYaw ?? 0, pushed);
    points = constrainRigBends({ ...state, points }).points;
  }

  // One more keep-out pass, THEN the elbow stop as the last word: the anatomical
  // limit outranks the clearance (the keep-outs are 1.5 cm generous, so the stop's
  // sub-millimetre correction cannot put an arm back inside).
  if (state.headKeepOut || state.torsoGuards) {
    points = applyGuardSpheres(applyHeadKeepOut(points, state.headKeepOut, pushed), state.torsoGuards, state.bodyYaw ?? 0, pushed);
    if (pushed) points = settleKeptOut(points, pushed, free);
  }
  const result = constrainRigBends({ ...state, stepDt: dt, points });
  if (!state.posePins?.length) return result;
  return { ...result, points: result.points.map((p, i) => state.posePins!.includes(i)
    ? { ...p, pinned: state.points[i]!.pinned } : p) };
}

/** The end of a step's keep-out passes (stepRig KEEP-OUTS ADD NO SPEED). `pushed` is the push each point had over
 *  the step's passes, `free` where it was before the solve. `prev` moves by the share of the push that STOOD: how
 *  far the solve moved the point along its push, no more than the push and no less than nothing. A push the bones let
 *  stand adds no speed, as before; one they undid leaves `prev` alone (it used to move by the whole push, which was
 *  the speed into the keep-out); and what the bones give the point on top of the push (a flail's whip) is its own. */
function settleKeptOut(points: RigPoint[], pushed: readonly (Vec3 | undefined)[], free: readonly (Vec3 | undefined)[]): RigPoint[] {
  let out = points;
  pushed.forEach((push, i) => {
    const p = out[i], was = free[i];
    if (!push || !p || !was || p.pinned) return;
    const l = len(push);
    if (l < 1e-9) return;
    const n = scale(push, 1 / l);
    const stood = Math.min(l, dot(sub(p.pos, was), n));
    if (stood <= 0) return;
    if (out === points) out = points.slice();
    out[i] = { ...p, prev: add(p.prev, scale(n, stood)) };
  });
  return out;
}

/** Guards against NaN/Infinity poisoning the whole rig after an extreme impulse. */
function sanitize(v: Vec3, fallback: Vec3): Vec3 {
  const ok = v.every(n => Number.isFinite(n) && Math.abs(n) < 1e6);
  return ok ? v : fallback;
}
