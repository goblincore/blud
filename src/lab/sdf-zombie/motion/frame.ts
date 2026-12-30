// src/lab/sdf-zombie/motion/frame.ts
//
// Commit motion state and assemble rig targets, impulses and pose controls.

import { offBalance } from './stumble';
import { type Reaction, JUDDER } from './reaction';
import type { Movement } from './locomotion';
import type { Stride } from './stride';
import type { Pose } from './standing';
import type { Arms } from './carry';
import type { Plants } from './plants';
import type { Aiming } from './aim';
import type { Effects } from './recoil';
import type { Falls } from './fall';
import type { MotionInput, MotionState, MotionFrame } from './contract';
import { add, scale, sub } from '../vec';
import type { Vec3 } from '../types';
import { rotateYaw } from '../gait';
import { MOTION_TUNING, STANDING_RIG } from './tuning';
import { COLLAPSE_TUNING } from '../collapse';

/** The trunk joints a MotionProfile.rigidFrame body moves as one piece and pins (the cerebrax's frame: the brain,
 *  the harness and the four leg sockets; and `neck` / `head`, the skull bone's ends, which carry the kit on the
 *  brain's face, so they hold still with it and only the game's flesh jiggle moves them). */
const RIGID_FRAME_JOINTS = ['pelvis', 'hips', 'hipL', 'hipR', 'spineA', 'spineB', 'chest', 'clavicleL', 'clavicleR',
  'shoulderL', 'shoulderR', 'neck', 'head'] as const;

/** The agile soldier's trunk and arms, held to their targets while nothing is hitting him (UPPER HOLD below). */
const UPPER_JOINTS = ['spineA', 'spineB', 'chest', 'clavicleL', 'clavicleR', 'shoulderL', 'shoulderR', 'neck', 'head',
  'elbowL', 'elbowR', 'handL', 'handR', 'handTipL', 'handTipR'] as const;
/** How fast the hold closes the gap a reaction left (1/s). */
const UPPER_EASE_RATE = 9;

interface MotionStages {
  input: MotionInput;
  reaction: Reaction;
  movement: Movement;
  stride: Stride;
  pose: Pose;
  arms: Arms;
  plants: Plants;
  aiming: Aiming;
  effects: Effects;
  falls: Falls;
}

export function finishFrame({
  input, reaction, movement, stride, pose, arms, plants, aiming, effects, falls,
}: MotionStages): { state: MotionState; frame: MotionFrame } {
  const { state, cfg, profile, idx, joints, dt, sig } = input;
  const { judder, stagger, soldierReact, soldierStagger, collapse, collapsed, judderKick } = reaction;
  const {
    wander, bodyYaw, blend, stanceBlend, footwork, walkPosture, mobilityPosture, protectiveCrouchSec,
    protectiveCrouchPosture, rw, feetY, floorVel, gaitProfile,
  } = movement;
  const { gait, fireHold, sinceFire } = stride;
  const { shift, targets } = pose;
  const {
    carryPose, carryTargetPose, soldierStaggerCarry, soldierStaggerSupport, soldierStaggerGunYaw,
    soldierStaggerGunYawBase, soldierFullArmBase, swordArmPins, carryUsed,
  } = arms;
  const { plantL, plantR, plantHandL, plantHandR, kicks } = plants;
  const { aim, jawGape } = aiming;
  const { recoil } = effects;
  let { gun } = effects;
  const {
    fallPose, fallFatal, fallImpact, fallStrength, fallKind, corpse, floorY, poseActive, structural,
    fallPull, restRelease, integrity,
  } = falls;

  // UPPER HOLD. The rig's rest pull is a loose spring (about 4 Hz, hardly damped): right for flesh taking a hit, but it
  // also rang on every step, turn and shot. So the agile soldier's trunk and arms are pinned to their targets while
  // he is only moving and shooting, and let go for a hit, a flail, a fall or a swing. When the hold comes back it
  // starts from where the reaction left him and closes that gap smoothly, never in one frame.
  let upperEase: (Vec3 | null)[] | undefined;
  const upper: number[] = [];
  /** The gap the hold starts from. A body on its first frame has none: it is placed, not eased, into its pose. */
  const gapAt = (i: number): Vec3 | null => state.upperEase ? state.upperEase[i] ?? null
    : state.agile && input.havePoints ? sub(input.points[i]!.pos, targets[i]!) : null;
  if (movement.agile && !collapsed && !poseActive && !stagger.staggered && !soldierStagger.active && recoil.joint === null
    && !pose.burnPose && !stride.attack) {
    upperEase = [];
    const k = Math.exp(-UPPER_EASE_RATE * dt);
    for (const name of UPPER_JOINTS) {
      const i = idx[name];
      if (i === undefined || (sig.missing.armL && /^(elbow|hand).*L$/.test(name)) || (sig.missing.armR && /^(elbow|hand).*R$/.test(name))) continue;
      // The gun is one rigid thing in two hands: it and both of them ride the right hand's gap.
      const gap = gapAt(gun && !sig.missing.armR && /^hand/.test(name) && !arms.oneHanded ? idx.handR! : i);
      const left = gap && Math.hypot(...gap) > 1e-4 ? scale(gap, k) : null;
      upperEase[i] = left;
      if (left) targets[i] = add(targets[i]!, left);
      upper.push(i);
    }
    const held = upperEase[idx.handR!];
    if (gun && held) gun = { ...gun, root: add(gun.root, held) };
  }

  const nextState: MotionState = {
    ...(movement.agile ? { agile: movement.agile } : {}),
    ...(upperEase ? { upperEase } : {}),
    ...(judder ? { judder } : {}),
    ...(fallPose ? { fallPose, fallFatal, fallImpact, fallStrength, fallKind: fallKind ?? null } : {}),
    ...(corpse ? { corpseHold: corpse.hold } : {}),
    wander, gait: gait.state, stagger: stagger.state,
    ...(soldierReact || state.soldierStagger ? { soldierStagger: soldierStagger.state } : {}),
    collapse: collapse.state,
    plantL, plantR,
    ...(plantHandL === undefined ? {} : { plantHandL }),
    ...(plantHandR === undefined ? {} : { plantHandR }),
    aim, recoil, bodyYaw, blend, stanceBlend, footwork, walkPosture, mobilityPosture,
    protectiveCrouchSec, protectiveCrouchPosture,
    runWeight: rw,
    fireHold,
    sinceFire,
    ...(carryPose === undefined ? {} : { carryPose }),
    ...(carryTargetPose === undefined ? {} : { carryTargetPose }),
    ...(soldierStaggerCarry === undefined ? {} : { soldierStaggerCarry }),
    ...(soldierStaggerSupport === undefined ? {} : { soldierStaggerSupport }),
    soldierStaggerGunYaw, soldierStaggerGunYawBase,
    ...(soldierFullArmBase === undefined ? {} : { soldierFullArmBase }),
    lastShift: shift,
    fallShift: collapsed ? (state.fallShift ?? shift) : null,
    floorY: feetY,
    ...(cfg.floorAt ? { floorVel } : {}),
  };

  // MotionProfile.rigidFrame: the trunk moves as ONE rigid piece, the pelvis target's translation plus the body's yaw.
  // The gait's bob, sway and lean offset each trunk joint on its own, a few cm apart; the cerebrax's pelvis bone is
  // only 4 cm long, so that tipped its frame up to 10 degrees, and with it the brain, the kit and the socket balls,
  // while the craters (damage.ts frame: a prim's axis, no roll) slid across the brain. Pinned below (posePins).
  if (profile.rigidFrame && !collapsed && idx.pelvis !== undefined) {
    let p0 = targets[idx.pelvis]!;
    const b0 = joints.base[idx.pelvis]!;
    if (judder) {
      // The shudder: three incommensurate fast shakes (no axis reads as a metronome) and a slower recoil along the shot.
      const t = judder.t, e = judder.gain * Math.exp(-t / JUDDER.decay), w = 2 * Math.PI, A = JUDDER.shake, R = JUDDER.recoil;
      const kick = R * Math.sin(w * JUDDER.recoilHz * t);
      p0 = add(p0, [
        e * (A * Math.sin(w * 13 * t) + judder.dir[0] * kick),
        e * (0.7 * A * Math.sin(w * 17 * t + 1.3) + judder.dir[1] * kick * 0.5),
        e * (A * Math.sin(w * 11 * t + 2.1) + judder.dir[2] * kick),
      ]);
      targets[idx.pelvis] = p0;
    }
    // The legs spasm: on the hit and then every JUDDER.spasm s while it convulses, each knee kicked up and out by its
    // own jerky share (the verlet rings them back; the feet stay planted).
    const beat = judder ? Math.floor(judder.t / JUDDER.spasm) : -1;
    const newBeat = judder && (judderKick || Math.floor((judder.t - dt) / JUDDER.spasm) !== beat);
    if (judder && newBeat) {
      const g = judder.gain * Math.exp(-judder.t / JUDDER.decay);
      if (g > 0.15) {
        ([['kneeL', 1, 0], ['kneeR', -1, 1], ['elbowL', 1, 2], ['elbowR', -1, 3]] as const).forEach(([j, side, n]) => {
          // A fixed shuffle per beat: some legs jerk hard, some barely, some down.
          const k = Math.sin((beat + 1) * 7.31 + n * 2.17) * 0.9 + 0.35;
          if (idx[j] !== undefined) kicks.push({ joint: j, delta: add(rotateYaw([side * JUDDER.knee * 0.5 * k * g, 0, 0], bodyYaw), [0, JUDDER.knee * k * g, 0]) });
        });
      }
    }
    for (const name of RIGID_FRAME_JOINTS) {
      const i = idx[name];
      if (i === undefined || i === idx.pelvis) continue;
      targets[i] = add(p0, rotateYaw(sub(joints.base[i]!, b0), bodyYaw));
    }
  }

  return {
    state: nextState,
    frame: {
      floorY,
      rootShift: shift,
      heading: wander.heading,
      bodyYaw,
      restPose: targets,
      jawGape,
      // Hit reactions offset joints independently. Let Verlet absorb those
      // impulses rather than hard-pinning incompatible torso/leg targets.
      // A SWORD SWING also pins both arms to the track. The verlet's soft
      // rest pull lags a 1 s swing by up to 20 cm, and the prop is seated on
      // the TARGETS, so an unpinned fist visibly lets go of the grip
      // mid-strike. A hit reaction releases the pins, as for the soldier's
      // legs. The two lists are MERGED into one posePins (a second spread of
      // the key would silently drop the first).
      ...((): { posePins?: number[] } => {
        if (poseActive) return { posePins: targets.map((_, i) => i) };
        const legs = footwork && (movement.agile || (!stagger.staggered && !soldierStagger.active && recoil.joint === null))
          ? (['pelvis', 'hips', 'hipL', 'hipR', 'kneeL', 'kneeR', 'footL', 'footR', 'toeL', 'toeR'] as const) : [];
        // Never pin a MISSING arm's joints (a severed left arm under the
        // one-armed carry; the right arm cannot reach here, canHold is off).
        // The wrist braces on the floor in pursuit and crosses the hit
        // point in very few frames. Soft targets visibly trail both marks.
        const maulerArms = !collapsed && !cfg.burnFlail && (cfg.attack?.variant === 'rake'
          || (profile.melee?.kind === 'rake' && blend > .28 && !!footwork));
        const arms = (swordArmPins || maulerArms) && !stagger.staggered && recoil.joint === null
          ? ([
            ...(maulerArms ? ['shoulderL', 'shoulderR'] as const : []),
            ...(sig.missing.armR ? [] : ['elbowR', 'handR', 'handTipR'] as const),
            ...(sig.missing.armL ? [] : ['elbowL', 'handL', 'handTipL'] as const),
          ]) : [];
        // The JAW is always pinned while she stands: it is kinematic (the
        // head frame plus the gape), and a free chin point would sag on a
        // stiffness-0 bone (rig-bind.ts).
        const jaw = !collapsed && idx.jaw !== undefined ? (['jaw'] as const) : [];
        // MotionProfile.rigidFrame: the trunk is one welded frame the legs hang off; the legs' constraints must not
        // drag its sockets about.
        const frame = profile.rigidFrame && !collapsed ? RIGID_FRAME_JOINTS : [];
        const pins = [...legs, ...arms, ...jaw, ...frame].map(name => idx[name]).filter((i): i is number => i !== undefined).concat(upper);
        return pins.length ? { posePins: pins } : {};
      })(),
      restPull: structural ? (fallKind ? fallPull : 1) : collapse.restPull,
      ...(restRelease ? { restRelease } : {}),
      gravity: structural ? (restRelease ? [0, MOTION_TUNING.collapseGravity, 0]
        // A loosened fall (DEATH_FALL.pull/settle below 1) hands the weight back to gravity.
        : [0, fallKind ? MOTION_TUNING.collapseGravity + (-1.5 - MOTION_TUNING.collapseGravity) * Math.min(1, fallPull) : -1.5, 0]) : collapsed
        ? [0, MOTION_TUNING.collapseGravity, 0]
        : [0, STANDING_RIG.gravityY, 0],
      ropes: structural ? [] : collapse.ropes,
      braces: collapsed && !structural && integrity > 0 ? joints.braces : [],
      hipCones: collapsed && !structural && integrity > 0 ? joints.hipCones : [],
      footPlants: collapsed && !structural ? joints.footPlants : [],
      corpseBody: collapsed && !structural ? joints.corpseBody : null,
      integrity,
      floorLift: joints.floorLift,
      // An authored death fall lies the skull with the neck at once (the soldier's headFollowsRig).
      headFollow: structural && fallKind ? 1 : collapsed && !structural ? Math.min(1, collapse.state.fallAge / COLLAPSE_TUNING.fallReleaseTime) : 0,
      phase: collapse.phase,
      collapsed,
      meter: collapse.state.meter,
      hop: collapse.hop,
      stance: collapsed ? { legL: false, legR: false } : gait.pose.stance,
      staggerKind: collapsed ? null : movement.agile && movement.agile.stumble.balance !== 'steady'
        ? offBalance(movement.agile.stumble) ? 'lurch' : 'flinch' : soldierReact && soldierStagger.active
        ? soldierStagger.state.level === 'small' ? 'flinch' : 'lurch'
        : stagger.state.kind,
      speed: collapsed ? 0 : wander.speed,
      blend: collapsed ? 0 : blend,
      gaitName: gaitProfile.name,
      stridePhase: gait.pose.phase,
      swingPhase: collapsed ? null : cfg.attack?.phase ?? null,
      gun,
      carry: carryUsed,
      kicks,
    },
  };
}
