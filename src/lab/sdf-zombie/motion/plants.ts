// src/lab/sdf-zombie/motion/plants.ts
//
// Apply fire kicks and solve foot and hand plants against the ground.

import type { Reaction } from './reaction';
import type { Movement } from './locomotion';
import type { Stride } from './stride';
import type { Pose } from './standing';
import type { MotionInput, MotionFrame } from './contract';
import { scale, sub, add } from '../vec';
import { headingDir } from '../wander';
import { FIRE, SOLVE } from './tuning';
import type { Vec3 } from '../types';
import { type PlantState, stepPlant, solveChain, poleReflect, solvePlantedLeg, solveHingeLeg, makePlant } from '../ik';
import { rotateYaw, type GaitJointName } from '../gait';
import { isSoldierFamily } from '../motion-profile';
import { KNEEL, kneelingFoot } from './agile';
import { pounceAirborne } from '../hound-attack';

export function plantLimbs(input: MotionInput, reaction: Reaction, movement: Movement, stride: Stride, pose: Pose) {
  const { sig, havePoints, points, cfg, dt, idx, joints, profile, state } = input;
  const { stagger, collapsed } = reaction;
  const { bodyYaw, floorVel, worldGround, gaitProfile, footwork, onFloor } = movement;
  const { firedNow, armStyle, gait, attack } = stride;
  const { targets, pivot } = pose;

  // --- fire kicks: the wiring shoves these points with impulseAt -----------
  const kicks: MotionFrame['kicks'] = [];
  // An agile body's recoil is in its targets (motion/gun-recoil.ts), not shoved into a springy rig.
  if (firedNow && armStyle === 'carry' && !movement.agile) {
    const back = scale(headingDir(bodyYaw), -1);
    if (!sig.missing.armL) kicks.push({ joint: 'handL', delta: scale(back, FIRE.handKick) });
    if (!sig.missing.armR) {
      kicks.push({ joint: 'handR', delta: scale(back, FIRE.handKick) });
      kicks.push({ joint: 'shoulderR', delta: scale(back, FIRE.shoulderKick) });
    }
  }

  // --- IK override 1: foot plants ------------------------------------------
  // A blast's recoveryStep releases both locks for one frame (a forced
  // stance edge): the feet catch up to the shoved root, then re-plant.
  // A body falling off a ledge (floorVel < 0, sector levels) holds no stance either: the feet leave
  // the ledge with it and re-plant on landing.
  const release = (stagger.recoveryStep && !collapsed) || floorVel < 0;
  const footWorld = (i: number): Vec3 =>
    havePoints ? points[i]!.pos : targets[i]!;
  const plantStep = (
    st: PlantState, stance: boolean, footIdx: number, hipIdx: number, lens: readonly [number, number],
  ): PlantState => stepPlant(st, {
    stance: stance && !release,
    footPos: footWorld(footIdx),
    groundY: worldGround,
    ...(cfg.plantReach !== undefined
      ? { hip: targets[hipIdx]!, maxReach: cfg.plantReach * (lens[0] + lens[1]) }
      : {}),
  }, dt);
  // Pole bias for the leg solves: knees bow FORWARD, along the applied body
  // yaw (not wander.heading — the knee must agree with the turned body
  // mid-turn, same contract as every other body-local thing this frame).
  const legPole = headingDir(bodyYaw);
  // A spider's knee rides HIGH (GaitProfile.kneePole, the cerebrax): the hind legs' pole is authored body-local for
  // the LEFT leg and mirrored for the right. Absent: knees bow forward, as every biped's always have.
  const authoredKneePole = gaitProfile.kneePole;
  const kneePoleOf = (side: 'L' | 'R'): Vec3 => authoredKneePole
    ? rotateYaw([side === 'L' ? authoredKneePole[0] : -authoredKneePole[0], authoredKneePole[1], authoredKneePole[2]], bodyYaw)
    : legPole;
  if (cfg.faceHeading !== undefined && !collapsed && !footwork) {
    // Travel can reverse under an aimed torso. Swing feet follow travel, but
    // the knee hinge still faces the chest instead of turning inside out.
    for (const [side, hip, knee, foot] of [
      ['L', 'hipL', 'kneeL', 'footL'], ['R', 'hipR', 'kneeR', 'footR'],
    ] as const) {
      // ...or never had one: a legless body (the teratoma, a floater) has no hip/knee/foot joints to solve.
      if (sig.missing[side === 'L' ? 'legL' : 'legR'] || idx[foot] === undefined) continue;
      const ih = idx[hip]!, ik = idx[knee]!, iff = idx[foot]!;
      const chain = solveChain([targets[ih]!, targets[ik]!, targets[iff]!], joints.leg[side], targets[iff]!, SOLVE);
      targets[ik] = poleReflect(chain[0]!, chain[1]!, chain[2]!, kneePoleOf(side));
      targets[iff] = chain[2]!;
    }
  }
  const plantLeg = (st: PlantState, hip: GaitJointName, knee: GaitJointName, foot: GaitJointName, lens: readonly [number, number]) => {
    if (st.phase !== 'stance') return;
    if (isSoldierFamily(profile)) {
      const local = rotateYaw(sub(st.plantPoint, targets[idx.pelvis!]!), -bodyYaw);
      const side = Math.sign(joints.base[idx[foot]!]![0] - pivot[0]);
      if (side * local[0] < .10) st = { ...st, plantPoint: add(targets[idx.pelvis!]!, rotateYaw([side * .10, local[1], local[2]], bodyYaw)) };
    }
    const solved = solvePlantedLeg(
      targets[idx[hip]!]!, targets[idx[knee]!]!, targets[idx[foot]!]!,
      st, lens, SOLVE, kneePoleOf(hip === 'hipL' ? 'L' : 'R'),
    );
    targets[idx[knee]!] = solved.knee;
    targets[idx[foot]!] = solved.foot;
  };

  const missingLegL = sig.missing.legL;
  const missingLegR = sig.missing.legR;
  let plantL = state.plantL;
  let plantR = state.plantR;
  if (footwork) {
    for (const [side, n] of [['L', 0], ['R', 1]] as const) {
      const hip = idx[`hip${side}`], knee = idx[`knee${side}`], foot = idx[`foot${side}`];
      const up = n === 1 && movement.agile ? KNEEL.ankle * kneelingFoot(movement.agile, footwork.feet[1], targets[idx.pelvis!]!, bodyYaw) : 0;
      const solved = solveHingeLeg(targets[hip]!, up > 0 ? add(footwork.feet[n], [0, up, 0]) : footwork.feet[n], joints.leg[side], kneePoleOf(side));
      targets[knee] = solved.knee;
      targets[foot] = solved.foot;
      const previous = side === 'L' ? state.plantL : state.plantR;
      const phase = footwork.swing?.side === n ? 'swing' : 'stance';
      const plant: PlantState = { phase, plantPoint: footwork.feet[n], age: previous.phase === phase ? previous.age + dt : 0 };
      if (side === 'L') plantL = plant; else plantR = plant;
    }
  } else if (!collapsed) {
    if (!missingLegL && idx.footL !== undefined) {
      plantL = plantStep(plantL, gait.pose.stance.legL, idx.footL!, idx.hipL!, joints.leg.L);
      plantLeg(plantL, 'hipL', 'kneeL', 'footL', joints.leg.L);
    }
    if (!missingLegR && idx.footR !== undefined) {
      plantR = plantStep(plantR, gait.pose.stance.legR, idx.footR!, idx.hipR!, joints.leg.R);
      plantLeg(plantR, 'hipR', 'kneeR', 'footR', joints.leg.R);
    }
  }
  // A quadruped's front paws ('foreleg' arm style): the same lock-and-solve
  // as the feet on the shoulder->elbow->paw chain, with two differences. The
  // floor plane is the paws' own rest height (the wrist sits higher than the
  // hock), and the pole is BACKWARD: a dog's elbow points behind it.
  let plantHandL = state.plantHandL;
  let plantHandR = state.plantHandR;
  const fore = gait.pose.foreStance;
  if (fore && !collapsed && !footwork && idx.handL !== undefined && idx.handR !== undefined) {
    const handGround = onFloor(Math.min(joints.base[idx.handL]![1], joints.base[idx.handR]![1]));
    const backPole = scale(legPole, -1);
    const authoredPole = gaitProfile.elbowPole;
    for (const side of ['L', 'R'] as const) {
      if (sig.missing[side === 'L' ? 'armL' : 'armR']) continue;
      const hand = idx[`hand${side}`]!, elbow = idx[`elbow${side}`]!, shoulder = idx[`shoulder${side}`]!;
      // GaitProfile.elbowPole is the LEFT arm's (+x); the right mirrors it.
      const elbowPole = authoredPole
        ? rotateYaw([side === 'L' ? authoredPole[0] : -authoredPole[0], authoredPole[1], authoredPole[2]], bodyYaw)
        : backPole;
      const st = stepPlant((side === 'L' ? plantHandL : plantHandR) ?? makePlant(), {
        // A pounce throws both paws off the floor (hound-attack.ts).
        stance: (side === 'L' ? fore.armL : fore.armR) && !release
          && !(attack && cfg.attack && pounceAirborne(cfg.attack.phase, cfg.attack.variant, cfg.attack.side, side)),
        footPos: footWorld(hand),
        groundY: handGround,
        // The reach slide, always on: the paws sit 0.55 m ahead of the yaw
        // pivot (the pelvis), so a turn swings a locked paw far out of the
        // foreleg's reach; it slides along the floor instead of hauling the
        // shoulder after it.
        hip: targets[shoulder]!, maxReach: 1.02 * (joints.arm[side][0] + joints.arm[side][1]),
      }, dt);
      if (side === 'L') plantHandL = st; else plantHandR = st;
      const solved = solvePlantedLeg(targets[shoulder]!, targets[elbow]!, targets[hand]!, st, joints.arm[side], SOLVE, elbowPole);
      targets[elbow] = solved.knee;
      targets[hand] = solved.foot;
    }
  }

  return { kicks, plantL, plantR, plantHandL, plantHandR };
}

export type Plants = ReturnType<typeof plantLimbs>;
