// src/lab/sdf-zombie/motion/locomotion.ts
//
// Advance wander, ground height, facing, stance and footwork.

import type { MotionInput } from './contract';
import type { Reaction } from './reaction';
import { isSoldierFamily, runWeight } from '../motion-profile';
import { clamp, FALL_DROP_M, FALL_GRAVITY, FLOOR_EASE_MPS, MOTION_TUNING, SOLDIER_STANCE } from './tuning';
import { stepWander, wrapPi } from '../wander';
import type { Vec3 } from '../types';
import { stepSoldierFootwork } from '../soldier-footwork';
import { blendProfiles, rotateYaw } from '../gait';
import { add, len, sub } from '../vec';
import { agilePose, drive, lowShare, makeAgile, planting, stepAgile, sidewaysShare, splitStance, steerVelocity, stepTurn, coastDown, travel } from './agile';
import { sprintStep } from './sprint-step';
import { makeStalker, stalkerVelocity } from './stalker';
import { offBalance, stepStumble, STUMBLE, type StumbleHit } from './stumble';

/** Where on the body a shot landed, for the stumble. */
function stumbleHit(input: MotionInput): StumbleHit | null {
  const { sig, state, idx, joints, havePoints, points } = input;
  if (!sig.shot || sig.shot.type === 'burn') return null;
  const at = (name: 'hips' | 'chest' | 'shoulderL' | 'shoulderR'): Vec3 => {
    const i = idx[name] ?? idx.pelvis!;
    return havePoints ? points[i]!.pos : add(joints.base[i]!, [state.wander.pos[0] - joints.pelvis[0], state.floorY, state.wander.pos[2] - joints.pelvis[2]]);
  };
  const hips = at('hips'), l = at('shoulderL'), r = at('shoulderR');
  const mid: Vec3 = [(l[0] + r[0]) / 2, (l[1] + r[1]) / 2, (l[2] + r[2]) / 2];
  const wound = sig.shot.woundWorld, half = Math.max(0.05, len(sub(l, r)) / 2);
  return {
    dirWorld: sig.shot.dirWorld,
    level: sig.shot.fullStagger ? 'heavy' : sig.shot.soldierLevel ?? (sig.shot.type === 'pellet' ? 'small' : 'medium'),
    ...(sig.shot.gain !== undefined ? { gain: sig.shot.gain } : {}),
    at: { x: rotateYaw(sub(wound, mid), -state.bodyYaw)[0] / half, y: (wound[1] - hips[1]) / Math.max(0.1, mid[1] - hips[1]) },
    left: joints.base[idx.shoulderL!]![0] >= joints.pelvis[0] ? 1 : -1,
  };
}

export function stepLocomotion(input: MotionInput, reaction: Reaction) {
  const { state, profile, sig, dt, cfg, rng, bounds, joints, havePoints, points, idx } = input;
  const { collapsed, soldierHit, soldierReact, soldierStagger } = reaction;
  const agileBefore = profile.agile && !collapsed ? state.agile ?? makeAgile() : undefined;
  const stumble = agileBefore && stepStumble(agileBefore.stumble, { dt, yaw: state.bodyYaw, hit: stumbleHit(input) });
  const stalkerBefore = profile.stalker && !collapsed ? state.stalker ?? makeStalker(state.bodyYaw) : undefined;
  const cling = stalkerBefore && cfg.stalk?.cling;
  /** Reeling, the brain gives no facing: he keeps the one he has instead of standing easy. */
  const facing = cfg.faceHeading ?? (stumble && stumble.balance !== 'steady' ? state.bodyYaw : undefined);

  // --- locomotion (standing only) -----------------------------------------
  let wander = state.wander;
  // Waiting for a support is not an AI deceleration command. Keep the
  // requested speed separate so every footfall does not restart acceleration.
  if (state.footwork && !collapsed)
    wander = { ...wander, speed: state.footwork.driveSpeed };
  const mobilityTarget = isSoldierFamily(profile) ? clamp(sig.mobilityInjury?.severity ?? 0, 0, 1) : 0;
  const mobilityPosture = clamp((state.mobilityPosture ?? 0)
    + clamp(mobilityTarget - (state.mobilityPosture ?? 0), -1.4 * dt, 2.8 * dt), 0, 1);
  const protectiveCrouchSec = !isSoldierFamily(profile) || collapsed || sig.fatal ? 0
    : soldierHit || (stumble && sig.shot && sig.shot.type !== 'burn') ? 2 : Math.max(0, (state.protectiveCrouchSec ?? 0) - dt);
  // He hunkers down once he has caught himself, not while he is still going over backwards.
  const protectiveTarget = protectiveCrouchSec > 0 && !offBalance(stumble) ? 1 : 0;
  const protectiveCrouchPosture = clamp((state.protectiveCrouchPosture ?? 0)
    + clamp(protectiveTarget - (state.protectiveCrouchPosture ?? 0), -1.4 * dt, 2.8 * dt), 0, 1);
  const crouchPosture = Math.max(mobilityPosture, protectiveCrouchPosture);
  const travelCruise = (isSoldierFamily(profile)
    ? profile.cruise * (sig.wounded.legL || sig.wounded.legR ? 0.55 : 1) * (1 - .65 * mobilityPosture)
    : profile.cruise) * (sig.cruiseScale ?? 1);
  // AGILE (motion/agile.ts): in combat he is steered by velocity, so a turn is rounded and a halt is pulled up from.
  // A halt that comes with no facing (a pinned root) stops him dead, as it does everyone.
  let vel: Vec3 = [0, 0, 0];
  if (agileBefore && stumble && facing !== undefined) {
    vel = offBalance(stumble) ? coastDown(agileBefore.vel, STUMBLE.coast, dt)
      : steerVelocity(agileBefore.vel, wander.pos, cfg.wander ? wander.target : null,
        // Nobody walks on a knee: he is up before he is off.
        travelCruise * sidewaysShare(wander, state.bodyYaw) * (1 - clamp(agileBefore.pose.kneel.x, 0, 1)), dt);
    const moved = travel({ ...agileBefore, vel, stumble });
    wander = { ...wander, pos: drive(wander.pos, moved, bounds, dt), heading: wrapPi(facing),
      speed: Math.hypot(moved[0], moved[2]), idle: 0 };
  } else if (cling) {
    // On a wall or a ceiling, or falling off it: his mind carries him (wall-crawl.ts). Here he is over the floor below.
    vel = rotateYaw([0, 0, cling.speed], cling.yaw);
    wander = { ...wander, pos: [...cling.ground], heading: cling.yaw, speed: cling.speed, idle: 0 };
  } else if (stalkerBefore && cfg.stalk) {
    // Four legs run the way they point: he turns toward where he is going, and is slow until he has.
    const to = cfg.wander ? wander.target : null;
    const lame = sig.missing.legL || sig.missing.legR || sig.missing.armL || sig.missing.armR ? 0.6 : 1;
    vel = stalkerVelocity(stalkerBefore.vel, wander.pos, to, travelCruise * lame, state.bodyYaw, dt, profile.stalkerForm);
    const ahead = to && Math.hypot(to[0] - wander.pos[0], to[2] - wander.pos[2]) > 0.3
      ? Math.atan2(to[0] - wander.pos[0], to[2] - wander.pos[2]) : wander.heading;
    wander = { ...wander, pos: drive(wander.pos, vel, bounds, dt), heading: wrapPi(cfg.stalk.face ?? ahead),
      speed: Math.hypot(vel[0], vel[2]), idle: 0 };
  } else if (!collapsed && cfg.wander) wander = stepWander(wander, rng, dt, bounds, travelCruise,
    cfg.faceHeading === undefined ? undefined : { faceHeading: cfg.faceHeading }, sig.accel);
  if (!collapsed && soldierReact && soldierStagger.active) {
    wander = { ...wander, pos: [
      clamp(wander.pos[0] + soldierStagger.travelDelta[0], bounds.minX, bounds.maxX),
      wander.pos[1],
      clamp(wander.pos[2] + soldierStagger.travelDelta[2], bounds.minZ, bounds.maxZ),
    ] };
  }
  // --- the floor under the root (sector levels) -----------------------------
  // feetY eases toward cfg.floorAt at FLOOR_EASE_MPS, or falls under FALL_GRAVITY when the floor
  // drops by more than FALL_DROP_M; the wander root rides it. No floorAt: it stays at the state's
  // floor (0 on room levels) and nothing below changes by a bit.
  let feetY = state.floorY;
  let floorVel = state.floorVel ?? 0;
  if (cling) { feetY = cling.ground[1]; floorVel = 0; }
  else if (cfg.floorAt) {
    let want = cfg.floorAt(wander.pos[0], wander.pos[2]);
    // Mid-fall, a disc floor the body cannot step onto (a lip it is beside) is not a landing: it
    // keeps falling toward the floor under its centre.
    if (floorVel < 0 && cfg.fallFloorAt && cfg.maxStepUp !== undefined && !(want <= feetY + cfg.maxStepUp)) {
      const centre = cfg.fallFloorAt(wander.pos[0], wander.pos[2]);
      if (Number.isFinite(centre)) want = centre;
    }
    if (Number.isFinite(want)) {
      // Mid-fall, a floor ABOVE the feet that it can step onto ends the fall where it is and the
      // step rule below eases it up (never a snap up to it).
      if (floorVel < 0 && want > feetY) floorVel = 0;
      if (floorVel < 0 || want < feetY - FALL_DROP_M) {
        // A DROP (a ledge, a pit, a blast's knock over the edge): fall, land on the floor.
        floorVel -= FALL_GRAVITY * dt;
        feetY = Math.max(want, feetY + floorVel * dt);
        if (feetY === want) floorVel = 0;
      } else if (cfg.maxStepUp === undefined || want - feetY <= cfg.maxStepUp) {
        const max = FLOOR_EASE_MPS * dt;
        feetY = Math.abs(want - feetY) <= max ? want : feetY + Math.sign(want - feetY) * max;
      }
    }
  }
  if (wander.pos[1] !== feetY) wander = { ...wander, pos: [wander.pos[0], feetY, wander.pos[2]] };
  /** A body-frame height on today's floor → the world, on the floor under the body. Branched, not
   *  `+ 0`: adding zero turns a -0 into +0 and the frames are pinned bit for bit. */
  const onFloor = (y: number): number => (feetY === 0 ? y : y + feetY);
  const worldGround = onFloor(joints.groundY);

  // --- body yaw: the damped rigid turn -------------------------------------
  // The whole body (rest pose, gait/stagger offsets, aim cone, plants via
  // their world capture) rotates about the root's vertical axis toward the
  // wander heading — rate-limited, never snapping. Gain 0 pins the authored
  // facing forever: the strafe-walker. Collapsed freezes the yaw with the
  // rest of the pose.
  let bodyYaw = state.bodyYaw;
  let lean = 0, turn = 0;
  if (!collapsed) {
    const gain = cfg.headingFollow ?? MOTION_TUNING.headingFollow;
    const maxTurn = (profile.turnRate ?? MOTION_TUNING.headingFollowRate) * Math.max(gain, 0) * dt;
    const dYaw = wrapPi((facing ?? wander.heading) - bodyYaw);
    if (agileBefore && dt > 0) turn = stepTurn(agileBefore.turn, dYaw, maxTurn / dt, dt);
    else if (stalkerBefore && dt > 0) turn = stepTurn(stalkerBefore.turn, dYaw, maxTurn / dt, dt);
    const applied = agileBefore || stalkerBefore ? turn * dt : Math.abs(dYaw) <= maxTurn ? dYaw : Math.sign(dYaw) * maxTurn;
    bodyYaw = wrapPi(bodyYaw + applied);
    if (cling) { bodyYaw = cling.yaw; turn = cling.turn; }
    const yawRate = dt > 1e-9 ? applied / dt : 0;
    lean = clamp(yawRate * MOTION_TUNING.turnLean, -MOTION_TUNING.turnLeanMax, MOTION_TUNING.turnLeanMax);
  }

  const aimedSoldier = isSoldierFamily(profile) && facing !== undefined;
  // Real locomotion shares fixed supports in patrol and combat. Forced-speed
  // authoring previews keep their existing treadmill clip.
  const groundedSoldier = isSoldierFamily(profile) && (aimedSoldier || cfg.forceSpeed === undefined)
    && !collapsed && !sig.missing.legL && !sig.missing.legR;
  const mauler = profile.melee?.kind === 'rake' && cfg.forceSpeed === undefined
    && !collapsed && !sig.missing.legL && !sig.missing.legR;
  const pursuit = mauler ? runWeight(profile, cfg.wander ? wander.speed : 0) : 0;
  const maulerStep = mauler && cfg.wander
    // Setting off hard, the first steps are already the length of the run they lead into.
    ? sprintStep(profile, wander.speed, sig.accel !== undefined ? travelCruise : wander.speed) : undefined;
  const stanceBlend = clamp((state.stanceBlend ?? 0) + (groundedSoldier ? 1 : -1) * SOLDIER_STANCE.blendRate * dt, 0, 1);
  if (agileBefore && facing === undefined && dt > 0)
    vel = [(wander.pos[0] - state.wander.pos[0]) / dt, 0, (wander.pos[2] - state.wander.pos[2]) / dt];
  if (stalkerBefore && !cfg.stalk && dt > 0)
    vel = [(wander.pos[0] - state.wander.pos[0]) / dt, 0, (wander.pos[2] - state.wander.pos[2]) / dt];
  const agile = agileBefore && stumble && stepAgile(agileBefore, vel, stumble, { dt, turn, alert: aimedSoldier,
    fired: !!sig.fire && !sig.missing.armR,
    // Knocked off balance, or on a leg that will not take it, he gives the pose up.
    pose: offBalance(stumble) || !groundedSoldier ? null : cfg.firePose ?? null });
  const agileBody = agile && agilePose(agile, bodyYaw, groundedSoldier ? state.footwork : undefined,
    Math.sign(joints.base[idx.hipL!]![0] - joints.pelvis[0]) || 1);
  const stanceDrop = SOLDIER_STANCE.hipDrop * stanceBlend + .16 * crouchPosture * (agile ? 1 - lowShare(agile) : 1) + (agileBody?.drop ?? 0);
  const walkPosture = clamp((state.walkPosture ?? 0) + (groundedSoldier && !aimedSoldier ? 1 : -1) * 3 * dt, 0, 1);
  // A falling soldier's planted feet leave the ledge with him (sector levels): his contacts drop by
  // this frame's fall, so the support never pins him to the floor he fell from. 0 otherwise.
  const fallDy = floorVel < 0 || (state.floorVel ?? 0) < 0 ? feetY - state.floorY : 0;
  const footworkFrom = fallDy !== 0 && state.footwork ? {
    ...state.footwork,
    feet: state.footwork.feet.map(p => [p[0], p[1] + fallDy, p[2]] as Vec3) as [Vec3, Vec3],
    swing: state.footwork.swing ? { ...state.footwork.swing,
      from: [state.footwork.swing.from[0], state.footwork.swing.from[1] + fallDy, state.footwork.swing.from[2]] as Vec3,
      to: [state.footwork.swing.to[0], state.footwork.swing.to[1] + fallDy, state.footwork.swing.to[2]] as Vec3 } : null,
  } : state.footwork;
  let footwork = groundedSoldier || mauler ? stepSoldierFootwork(footworkFrom, {
    fromRoot: state.wander.pos, desiredRoot: wander.pos, yaw: bodyYaw, dt,
    feet: (['L', 'R'] as const).map(side => {
      const i = idx[`foot${side}`];
      if (havePoints) return points[i]!.pos;
      const p = joints.base[i]!;
      if (!mauler) return p;
      const off = rotateYaw([p[0] - joints.pelvis[0], 0, p[2] - joints.pelvis[2]], state.bodyYaw);
      return [state.wander.pos[0] + off[0], worldGround, state.wander.pos[2] + off[2]];
    }) as [Vec3, Vec3],
    ...(mauler ? { duration: maulerStep?.sec ?? .5 / (profile.gait.walk.strideFreq +
      pursuit * (profile.gait.run.strideFreq - profile.gait.walk.strideFreq)) } : {}),
    // Slowing down too: his last long step can still be out past the leg's reach.
    ...(mauler ? { catchUp: true } : {}),
    ...(maulerStep ? { stillSpan: maulerStep.span } : {}),
    hips: (['L', 'R'] as const).map(side => {
      const p = joints.base[idx[`hip${side}`]]!;
      return [p[0] - joints.pelvis[0], p[1] - stanceDrop, p[2] - joints.pelvis[2]] as Vec3;
    }) as [Vec3, Vec3],
    homes: (['L', 'R'] as const).map(side => {
      const p = joints.base[idx[`foot${side}`]]!;
      const lane = p[0] - joints.pelvis[0];
      return [mauler ? lane : Math.sign(lane) * SOLDIER_STANCE.stanceWidth, joints.groundY,
        p[2] - joints.pelvis[2] + (agile ? splitStance(agile, side === 'L') : 0)] as Vec3;
    }) as [Vec3, Vec3],
    reach: [joints.leg.L[0] + joints.leg.L[1] - SOLDIER_STANCE.supportReserve * stanceBlend,
      joints.leg.R[0] + joints.leg.R[1] - SOLDIER_STANCE.supportReserve * stanceBlend],
    lift: (['L', 'R'] as const).map(side => {
      const injured = sig.mobilityInjury?.side === side || sig.mobilityInjury?.side === 'both';
      const wounded = sig.wounded[`leg${side}`];
      if (mauler) return wounded ? .052 : profile.gait.walk.footLift +
        pursuit * (profile.gait.run.footLift - profile.gait.walk.footLift);
      return (wounded ? .04 : .07) * (1 - mobilityPosture * (injured ? .55 : .25));
    }) as [number, number],
    stepScale: (['L', 'R'] as const).map(side => {
      const injured = sig.mobilityInjury?.side === side || sig.mobilityInjury?.side === 'both';
      return mauler ? maulerStep?.scale ?? 1.28 : 1 - mobilityPosture * (injured ? .62 : .38);
    }) as [number, number],
    groundY: worldGround,
    ...(agile ? { agile: true, planting: planting(agile), stillSpan: agile.taking === 'kneel' || agile.taking === 'low' ? 1.04 : .64 } : {}),
  }) : undefined;
  // The footwork root's y is a lerp between last frame's floor and this one's: the root stands on
  // the eased floor, and the footwork's own root agrees so its next rebase shift has no dy.
  if (footwork && footwork.root[1] !== feetY)
    footwork = { ...footwork, root: [footwork.root[0], feetY, footwork.root[2]] };
  if (footwork) wander = { ...wander, pos: footwork.root,
    speed: dt > 0 ? Math.hypot(footwork.root[0] - state.wander.pos[0], footwork.root[2] - state.wander.pos[2]) / dt : 0 };

  // Gait amplitude follows actual speed — idle beats and the wander toggle
  // fade the stride out instead of stepping in place like a treadmill.
  // forceSpeed is the lab treadmill: the body stands still but blends as if
  // moving at that speed. For the zombie profile.cruise === WANDER_TUNING
  // .speed and forceSpeed is undefined, so this arithmetic is unchanged.
  // An agile man keeps his stride while he pulls up out of a move.
  const speedForBlend = agile && aimedSoldier ? Math.hypot(travel(agile)[0], travel(agile)[2]) : cfg.forceSpeed !== undefined ? cfg.forceSpeed : (cfg.wander ? wander.speed : 0);
  const wantBlend = !collapsed && (cfg.wander || (agile && aimedSoldier) || cfg.forceSpeed !== undefined)
    ? clamp(speedForBlend / (profile.cruise * MOTION_TUNING.fullStrideAt), 0, 1)
    : 0;
  const blend = clamp(
    state.blend + clamp(wantBlend - state.blend, -MOTION_TUNING.blendRate * dt, MOTION_TUNING.blendRate * dt),
    0, 1,
  );
  const rw = collapsed ? 0 : runWeight(profile, speedForBlend);
  const gaitProfile = profile.gait.walk === profile.gait.run
    ? profile.gait.walk : blendProfiles(profile.gait.walk, profile.gait.run, rw);

  return {
    gaitProfile, wander, bodyYaw, speedForBlend, feetY, blend, footwork, walkPosture, lean,
    stanceDrop, crouchPosture, rw, floorVel, worldGround, onFloor, stanceBlend, mobilityPosture,
    protectiveCrouchSec, protectiveCrouchPosture, agile, agileBody,
    ...(stalkerBefore ? { stalker: { before: stalkerBefore, vel, turn } } : {}),
  };
}

export type Movement = ReturnType<typeof stepLocomotion>;
