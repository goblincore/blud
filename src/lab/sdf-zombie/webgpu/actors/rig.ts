// src/lab/sdf-zombie/webgpu/actors/rig.ts
//
// Solve joint constraints, floor and body contact, then seat held weapons on the solved hands.

import { impulseAt, pinTips, type BoundRig } from '../../rig-bind';
import { constrainRigBends, stepRig, type RigPoint } from '../../rig';
import { joystickSwell } from '../../joystick';
import {
  ANKLE_LIMITS, BODY_COLLIDE, carryFeet, floorGrip, FOOT_CARRY, FOOT_PLANT, HIP_LIMITS, SPINE_CONES, plantFeet,
  relaxAnkles, relaxBodyCollisions, relaxBraces, relaxHipCones, relaxRopeConstraints, relaxSpineCones,
  releaseFeet,
} from '../../collapse';
import { BLOW_AIR_DAMPING, BLOW_AIR_SEC } from '../../blow-away';
import { add, scale, sub, type Quat } from '../../vec';
import { qSlerp } from '../../wall-crawl';
import type { Vec3 } from '../../types';
import {
  applyFloorContact, corpseLift, FALL_DROP_M, STANDING_RIG, releasedRestScale, type MotionJoints,
  type MotionState, type MotionFrame,
} from '../../motion';
import { isSoldierFamily, wantsTorsoGuards } from '../../motion-profile';
import { GUN_GRIP, gunPoint } from '../../carry';
import type { ActorOptions } from './contract';
import type { createCorpsePhysics } from './corpse';
import type { createActorFlesh } from './flesh';

/** A slump's feet hold a straight leg (a forward pitch pulling them taut is the rump up in the air); they let go
 *  only when the knee is folded out of range or would go under the floor (rig.ts). */
const SLUMP_PLANT = { ...FOOT_PLANT, stretch: 1.01 };
/** Most one knee or elbow stop pass moves a corpse's foot or hand per step (rig.ts THE CAPPED STOP). Five passes a
 *  step (stepRig's four, the last word below): at most 5 cm, 3 m/s. 24 probe deaths dying mid-stride: 372 joint
 *  jumps over 15 cm a step without it, 56 with it (with the hip and ankle caps, collapse.ts, 19), and 42 of 48
 *  legs left bent instead of 9. */
const CORPSE_BEND_STEP_M = 0.01;
/** How quickly a body killed on a wall or a ceiling loses its lie there (s, to a third). */
const TILT_GONE_SEC = 0.16;
/** CORPSE_STEP_CAPS: the same for the hip cones and the ankle springs (collapse.ts). Uncapped, a hip cone threw a knee
 *  25-34 cm in a step (and in a slump fought the planted knee every step), and an ankle pulled a toe 13 cm and the
 *  bones dragged the foot after it: the still corpse that kicked a leg up to vertical. */
const CORPSE_HIP_STEP_M = 0.005, CORPSE_ANKLE_STEP_M = 0.02;
/** Most one self-collision pass moves a corpse point (m; collapse.ts THE CORPSE IS SOLID). */
const CORPSE_BODY = { ...BODY_COLLIDE, maxStep: 0.015 };
/** The pelvis and neck cones (collapse.ts relaxSpineCones), capped like the hip cones so a folded pelvis or neck
 *  swings back over a few steps instead of snapping. */
const CORPSE_CONES = { ...SPINE_CONES, maxStep: 0.02 };

interface RigStep {
  state: MotionState;
  damageRevision: number;
  propReleaseRequested: boolean;
  softKilled: boolean;
  slumping: boolean;
  blownAway: boolean;
  blownT: number;
  /** A floater's swell as it winds up a shot, 0..1 (floater-attack.ts). Absent for every other body. */
  swell?: number;
}

export function createActorRig(
  opts: ActorOptions,
  joints: MotionJoints,
  initial: BoundRig,
  corpse: ReturnType<typeof createCorpsePhysics>,
  flesh: ReturnType<typeof createActorFlesh>,
) {
  const { ground } = opts;
  const soldierDamage = isSoldierFamily(opts.profile);
  /** prop.fistOnGrip: the right hand tip, pinned along its motion target
   *  each step (pinTips `only`); the one-element list, built once. */
  const fistTips = ((): { tips: BoundRig['tips']; only: ReadonlySet<number> } | null => {
    const i = joints.index.handTipR;
    if (!opts.profile?.prop?.fistOnGrip || i === undefined) return null;
    const tips = initial.tips.filter(t => t.point === i);
    return tips.length ? { tips, only: new Set([i]) } : null;
  })();
  /** A STALKER's dying body (motion/stalker.ts): all his joints are placed while he lives, so the ragdoll would start with
   *  no speed, and the collapse's pull toward the standing pose would swing him upright in mid-air. He goes limp at once
   *  and keeps his trunk's own travel over the last living step. */
  const limp = !!opts.profile?.stalker;
  const trunk = limp ? (['pelvis', 'hips', 'chest'] as const).map(n => joints.index[n]!) : [];
  let travel: Vec3 = [0, 0, 0];
  /** His lie on a wall or a ceiling (RigState.tilt); killed there, it eases off him as he falls. */
  let tilt: Quat | undefined;
  let fallen = false;
  /** See debug().fistGrip / fistGripAuthored. */
  let lastFistGrip: number | null = null;
  let lastFistGripAuthored: number | null = null;

  function solve(bound: BoundRig, f: MotionFrame, sdt: number, step: RigStep): BoundRig {
    const { state, damageRevision, propReleaseRequested, softKilled, slumping, blownAway, blownT } = step;
    if (!f.collapsed) corpse.wake();
    if (limp && f.collapsed && !fallen)
      bound = { ...bound, rig: { ...bound.rig, points: bound.rig.points.map(p => ({ ...p, pinned: false, prev: sub(p.pos, travel) })) } };
    fallen = f.collapsed;
    if (!f.collapsed) tilt = f.tilt;
    else if (tilt) { tilt = qSlerp(tilt, [0, 0, 0, 1], 1 - Math.exp(-sdt / TILT_GONE_SEC)); if (Math.abs(tilt[3]) > 0.9995) tilt = undefined; }
    // A sleeping corpse (CORPSE SLEEP) keeps the rig it has: nothing is solved until something stirs it. `bound` itself
    // is handed back, so the actor can tell that its pose did not change (game-actor.ts repose).
    if (f.collapsed && corpse.asleep(bound, damageRevision)) return finish(flesh.step(bound, f, sdt), f, propReleaseRequested);
    const rigBefore = bound.rig;
    let points = stepRig(
      { ...bound.rig, restPose: f.restPose, bodyYaw: f.bodyYaw, tilt, posePins: f.posePins,
        bendStepCap: f.collapsed ? CORPSE_BEND_STEP_M : undefined, collapsed: f.collapsed,
        ...(f.restRelease ? { restScale: releasedRestScale(bound.rig, f.restRelease) } : {}),
        // The arm guards sit where an UPRIGHT torso would be: a corpse with self-collision drops them (collapse.ts THE CORPSE IS SOLID).
        torsoGuards: wantsTorsoGuards(opts.profile) && !(f.collapsed && f.corpseBody) ? bound.rig.torsoGuards : undefined }, sdt,
      {
        gravity: f.gravity,
        damping: blownAway && blownT < BLOW_AIR_SEC ? BLOW_AIR_DAMPING : 0.06,
        iterations: 4,
        // A soft kill goes limp AT ONCE: the collapse's 0.35 s rest-pull
        // ramp dragged the thrown body back upright and ate the throw.
        restStiffness: STANDING_RIG.restStiffness * ((softKilled || blownAway || slumping || limp) && f.collapsed ? 0 : f.restPull),
      },
    ).points;
    if (f.ropes.length) points = relaxRopeConstraints(points, f.ropes);
    // SECTOR LEVELS (plan 3b): a corpse meets the floor under each point (an arm over a ledge hangs
    // down it). The rise is judged PER POINT, against where that point was: a floor more than
    // FALL_DROP_M above it is a wall, not a floor, and the point keeps the floor it had (the one
    // under its previous position, else the body's plane, else its own height). Independent of the
    // root, so points lying on a ledge stay on it when the root goes over the lip. The contact
    // plane sits the body's pad (f.floorY - state.floorY) above each floor. Room levels (no
    // ground): undefined, the one-plane calls.
    const pad = f.floorY - state.floorY;
    const pointFloor = ground && f.collapsed ? (x: number, z: number, from: Vec3): number => {
      const reach = from[1] + FALL_DROP_M;
      const here = ground.floorAt(x, z) + pad;
      if (Number.isFinite(here) && here <= reach) return here;
      const was = ground.floorAt(from[0], from[2]) + pad;
      if (Number.isFinite(was) && was <= reach) return was;
      return f.floorY <= reach ? f.floorY : from[1];
    } : undefined;

    // The foot turns with the shin (collapse.ts THE FOOT TURNS WITH THE SHIN): straight after the rig step.
    if (f.collapsed && f.hipCones.length) {
      const lift = corpseLift(f);
      points = carryFeet(rigBefore.points, points, f.hipCones,
        (i, p) => (pointFloor ? pointFloor(p.pos[0], p.pos[2], p.prev) : f.floorY) + (lift?.[i] ?? 0),
        FOOT_CARRY);
    }
    // Corpse integrity (collapse.ts braces): the trunk and head keep their shape.
    if (f.braces.length) points = [...relaxBraces(points, f.braces, f.integrity)];
    // The corpse is solid: limbs out of the trunk and out of each other (collapse.ts relaxBodyCollisions). Before the
    // hip cones, so a joint limit has the last word over a contact.
    // The pelvis and neck keep a human range (collapse.ts relaxSpineCones), before the contacts that lean on them.
    // The floor a point rests at: a spine cone stops there (collapse.ts THE FLOOR STOPS A CONE).
    const restLift = f.collapsed ? corpseLift(f) : undefined;
    const restFloor = (i: number, p: RigPoint) => (pointFloor ? pointFloor(p.pos[0], p.pos[2], p.prev) : f.floorY) + (restLift?.[i] ?? 0);
    if (f.collapsed) points = relaxBodyCollisions(relaxSpineCones(points, f.corpseBody, CORPSE_CONES, restFloor), f.corpseBody, CORPSE_BODY);
    if (f.hipCones.length) points = [...relaxHipCones(points, f.hipCones, undefined, { ...HIP_LIMITS, maxStep: CORPSE_HIP_STEP_M })];
    // THE FIST CLOSES ON THE GRIP (profile.prop.fistOnGrip, the bride). The
    // game rig never pins tips (only the lab's stepActorMotion does), so the
    // hand tip reached its grip-line target only through the soft rest pull:
    // measured 3.1 cm fist-to-grip at the guard and up to 4.8 cm mid-swing.
    // Point JUST that tip along its motion target, as actor.ts does. Every
    // other tip (and every other character) keeps the unpinned verlet.
    if (fistTips && f.gun && !f.collapsed && !propReleaseRequested) {
      points = pinTips(points, fistTips.tips, f.bodyYaw, f.restPose, fistTips.only);
    }

    if (f.collapsed) {
      const lift = corpseLift(f), floorY = f.floorY;
      // The ankle springs just before the floor, which has the last word (collapse.ts relaxAnkles), capped per step (CORPSE_STEP_CAPS).
      points = relaxAnkles(points, f.hipCones, (i, p) => (pointFloor ? pointFloor(p.pos[0], p.pos[2], p.prev) : floorY) + (lift?.[i] ?? 0),
        { ...ANKLE_LIMITS, maxStep: CORPSE_ANKLE_STEP_M });
      points = applyFloorContact(points, f.floorY, undefined, undefined, pointFloor, lift);
      // One more brace pass after the floor moved points, then the floor again
      // so the last word keeps the corpse out of the ground.
      if (f.braces.length) points = applyFloorContact(relaxHipCones(relaxBodyCollisions(relaxSpineCones(relaxBraces(points, f.braces, f.integrity, 1), f.corpseBody, CORPSE_CONES, restFloor), f.corpseBody, { ...CORPSE_BODY, iterations: 1 }), f.hipCones, 1, { ...HIP_LIMITS, maxStep: CORPSE_HIP_STEP_M }), f.floorY, undefined, undefined, pointFloor, lift);
      // A CORPSE MEETS THE WORLD (corpse-contact.ts): the walls and the bodies round it, last, so a thrown body
      // stops at a wall even where its bones would pull it on through.
      points = corpse.contacts(state, points, f.corpseBody?.pointR);
    }
    // A BREATHING body (MotionProfile.joystick.swell, the cerebrax): the `swell` morph weight from the gait clock.
    // actor.ts does the same for the lab; the game had none, so its brain never pulsed. Stops on the corpse.
    const joy = opts.profile?.joystick;
    const swellMorphs = joy?.swell && !f.collapsed ? {
      swell: joystickSwell(state.gait.time, null, joy),
    } : step.swell !== undefined ? { swell: f.collapsed ? 0 : step.swell } : undefined;
    bound = {
      ...bound,
      // stepDt: the step just taken (rig.ts TIME-CORRECTED VERLET) — the next step and impulseAt read it.
      rig: constrainRigBends({ ...bound.rig, points, stepDt: sdt, bendStepCap: f.collapsed ? CORPSE_BEND_STEP_M : undefined, collapsed: f.collapsed, headFollowsRig: soldierDamage && f.collapsed, headFollow: f.headFollow, trunkFollows: !!opts.profile?.stalker, tilt, restPose: f.restPose, bodyYaw: f.bodyYaw, jawGape: f.jawGape,
        ...(swellMorphs ? { morphs: { ...bound.rig.morphs, ...swellMorphs } } : {}) },
        f.collapsed ? f.floorY : undefined, pointFloor),
    };
    bound = flesh.step(bound, f, sdt);
    // A slumping corpse's feet plant for the next step (collapse.ts plantFeet); all let go when the body is up.
    {
      const lift = corpseLift(f), floorY = f.floorY;
      const feet = slumping && f.footPlants.length
        ? plantFeet(bound.rig.points, f.footPlants, (i, p) => (pointFloor ? pointFloor(p.pos[0], p.pos[2], p.prev) : floorY) + (lift?.[i] ?? 0), sdt, SLUMP_PLANT, true)
        : releaseFeet(bound.rig.points, joints.footPlants);
      if (feet !== bound.rig.points) bound = { ...bound, rig: { ...bound.rig, points: feet } };
      // The floor grips what rests on it (collapse.ts THE FLOOR GRIPS): last, over the whole step's move.
      if (f.collapsed) {
        const gripped = floorGrip(rigBefore.points, bound.rig.points,
          (i, p) => (pointFloor ? pointFloor(p.pos[0], p.pos[2], p.prev) : floorY) + (lift?.[i] ?? 0));
        if (gripped !== bound.rig.points) bound = { ...bound, rig: { ...bound.rig, points: gripped } };
      }
    }
    if (f.collapsed) bound = corpse.settle(bound, damageRevision, rigBefore.points, sdt);
    bound = finish(bound, f, propReleaseRequested);
    if (limp && !f.collapsed)
      travel = scale(trunk.reduce<Vec3>((sum, i) => add(sum, sub(bound.rig.points[i]!.pos, rigBefore.points[i]!.pos)), [0, 0, 0]), 1 / trunk.length);
    return bound;
  }

  /** What every step ends with: this frame's shoves, then the held prop. */
  function finish(bound: BoundRig, f: MotionFrame, propReleaseRequested: boolean): BoundRig {
    for (const kick of f.kicks) {
      const i = joints.index[kick.joint];
      if (i !== undefined) bound = impulseAt(bound, bound.rig.points[i]!.pos, kick.delta);
    }
    seatWeapon(bound, f, propReleaseRequested);
    return bound;
  }

  function seatWeapon(bound: BoundRig, f: MotionFrame, propReleaseRequested: boolean): void {
    // Seat the held prop on the solved hand: the soldier, every gunner, and
    // every MELEE prop (the bride's sword; Task 11). The ogre carries a prop
    // but has no `melee`, so his chainsaw keeps riding the motion target as
    // it always has.
    // prop.fistOnGrip (the bride): the fist is the middle of the solved
    // hand bone (wrist to the pinned tip), where the fist prim sits.
    const fistTipI = joints.index.handTipR;
    const fistPt: Vec3 | null = opts.profile?.prop?.fistOnGrip && f.gun && fistTipI !== undefined && !propReleaseRequested
      ? (() => {
        const w = bound.rig.points[joints.index.handR]!.pos, t = bound.rig.points[fistTipI]!.pos;
        return [(w[0] + t[0]) / 2, (w[1] + t[1]) / 2, (w[2] + t[2]) / 2] as Vec3;
      })()
      : null;
    const gapTo = (g: Vec3 | null) => (fistPt && g
      ? Math.hypot(fistPt[0] - g[0], fistPt[1] - g[1], fistPt[2] - g[2]) : null);
    lastFistGripAuthored = gapTo(f.gun ? gunPoint(f.gun, GUN_GRIP.gripHand) : null);
    if ((soldierDamage || opts.profile?.gunner || (opts.profile?.prop && opts.profile.melee)) && f.gun && !f.collapsed) {
      // Motion authors the grip target before Verlet and bend constraints.
      // Seat the prop on the solved hand without changing its authored
      // wrist rotation (the elbow pole adjustment must not repitch it).
      // Every GUNNER, not only the soldier (the cultist's tommy gun floated
      // off his hand otherwise). The grip seats `gripReach` past the wrist
      // along the forearm, as motion.ts placed it (motion-profile.ts).
      const wrist = bound.rig.points[joints.index.handR]!.pos;
      const elbow = bound.rig.points[joints.index.elbowR]!.pos;
      const reach = opts.profile?.prop?.gripReach ?? 0;
      const fdx = wrist[0] - elbow[0], fdy = wrist[1] - elbow[1], fdz = wrist[2] - elbow[2];
      const fl = Math.hypot(fdx, fdy, fdz) || 1;
      // A fistOnGrip prop seats on the FIST, not on the forearm line: after
      // motion.ts seats the grip it swivels the elbow out (alignElbow), so
      // the solved forearm is no longer the line the grip and the hand bone
      // were laid on. Seating the sword on that line left it 3.1 cm off the
      // fist at the guard and 4.8 cm mid-swing (measured, Task 11).
      const hand: Vec3 = fistPt ?? (reach > 0
        ? [wrist[0] + fdx / fl * reach, wrist[1] + fdy / fl * reach, wrist[2] + fdz / fl * reach]
        : wrist);
      const grip = gunPoint(f.gun, GUN_GRIP.gripHand);
      f.gun = { ...f.gun, root: [
        f.gun.root[0] + hand[0] - grip[0],
        f.gun.root[1] + hand[1] - grip[1],
        f.gun.root[2] + hand[2] - grip[2],
      ] };
    }
    lastFistGrip = gapTo(f.gun ? gunPoint(f.gun, GUN_GRIP.gripHand) : null);
  }

  return {
    solve,
    get fistGrip() { return lastFistGrip; },
    get fistGripAuthored() { return lastFistGripAuthored; },
  };
}
