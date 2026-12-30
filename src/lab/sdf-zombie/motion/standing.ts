// src/lab/sdf-zombie/motion/standing.ts
//
// Build standing joint targets with lean, stagger, attack and crouch offsets.

import type { MotionInput } from './contract';
import { type GaitJointName, rotateYaw } from '../gait';
import type { Reaction } from './reaction';
import type { Movement } from './locomotion';
import type { Stride } from './stride';
import type { Vec3 } from '../types';
import { MOTION_TUNING, smooth01, Z } from './tuning';
import { scale, add, qFromAxisAngle, qMul, qRotate, sub, len } from '../vec';
import { isSoldierFamily } from '../motion-profile';
import { joystickOffset } from '../joystick';
import { burnFlailPose } from '../burn-flail';
import { poseMauler } from './mauler';

/** The share of a hung mass's walking swing (GaitProfile.hemSwing) it keeps while the body stands. */
const HEM_IDLE = 0.4;

/** Joints the reach-style blend floor applies to (the arms). */
const ARM_JOINTS: ReadonlySet<GaitJointName> = new Set([
  'shoulderL', 'shoulderR', 'elbowL', 'elbowR', 'handL', 'handR',
]);

/** The joints that ride the pelvis through a stagger's ROOT offset. The root
 *  offset used to move the `pelvis` point alone, so a lurch shoved the pelvis
 *  and belly away from the tops of the thighs (a flail hit opened a 0.4-0.5 m
 *  gap between torso and upper legs); `hips`, `hipL` and `hipR` are the pelvis
 *  block's own sockets and must travel with it. Knees and feet stay put: they
 *  are the planted contacts the leg IK works from. */
const STAGGER_ROOT_RIDERS: ReadonlySet<GaitJointName> = new Set(['hips', 'hipL', 'hipR']);

/** How much of the turn lean each joint takes — the upper body rolls into
 *  the turn, the legs stay planted under it. */
const LEAN_SHARE: Partial<Record<GaitJointName, number>> = {
  pelvis: 0.3, hips: 0.45, chest: 0.8, neck: 0.9, head: 1,
  shoulderL: 0.85, shoulderR: 0.85, elbowL: 0.6, elbowR: 0.6,
  handL: 0.5, handR: 0.5,
  spineA: 0.55, spineB: 0.7, clavicleL: 0.85, clavicleR: 0.85, handTipL: 0.5, handTipR: 0.5,
};

export function buildStandingPose(input: MotionInput, reaction: Reaction, movement: Movement, stride: Stride) {
  const { joints, profile, state, cfg, idx, sig } = input;
  const { frozen, stagger, collapsed } = reaction;
  const {
    wander, feetY, blend, footwork, walkPosture, bodyYaw, gaitProfile, lean, stanceDrop,
    crouchPosture, agileBody,
  } = movement;
  /** Moved by the feet (motion/agile.ts), so the old clip's own upper-body swing only fights it. */
  const footLed = agileBody && footwork ? agileBody : undefined;
  const { armStyle, gait, travelYaw, strideScale, attack } = stride;
  const mauler = profile.melee?.kind === 'rake' && !collapsed && !cfg.burnFlail;

  // --- assemble the standing rest targets ----------------------------------
  // The whole authored pose is rotated by bodyYaw about the root's vertical
  // axis (the pelvis line), THEN translated by the root shift; the body-local
  // gait/stagger offsets rotate by the same yaw, so every part of the frame
  // agrees on where "forward" is. Plants need no rotation handling: they are
  // captured in WORLD space from where the foot actually is, so a planted
  // foot pivots in place while the body turns around it (no skate).
  const shift: Vec3 = frozen ?? [
    wander.pos[0] - joints.pelvis[0], feetY, wander.pos[2] - joints.pelvis[2],
  ];
  const pivot = joints.pelvis;
  // Reach- and carry-style arms keep a presence floor so a standing body's
  // arms stay up (mummy arms / held gun); every other offset fades with
  // locomotion as before. The carry floor is FULL presence: the carry table
  // (carry.ts) is tuned so the left shoulder can just reach the gun's
  // fore-end at presence 1 — a partial carry swings the fore-end out of the
  // left arm's reach, so a held gun never droops.
  const armPresence = armStyle === 'reach'
    ? Math.max(blend, MOTION_TUNING.reachMinPresence)
    : armStyle === 'carry'
      ? 1
      : blend;
  const targets: Vec3[] = joints.base.map((base, i) => {
    const name = joints.names[i]!;
    // Footwork already places the weight-bearing frame over its supports.
    // Adding the clip's unrelated hip sway moves it off those contacts.
    const rawGaitLocal = (mauler && (footwork || ARM_JOINTS.has(name))) ||
      footwork && (name === 'pelvis' || name === 'hips' || name === 'hipL' || name === 'hipR')
      ? Z : name === 'pelvis' ? gait.pose.rootOffset : gait.pose.offsets[name];
    // Quiet the old clip's upper-body oscillation in the heavy patrol walk.
    const quiet = footLed ? .9 : .75 * walkPosture;
    const gaitLocal = quiet === 0 ? rawGaitLocal : scale(rawGaitLocal, 1 - quiet);
    const movingLeg = name === 'kneeL' || name === 'kneeR' || name === 'footL' || name === 'footR' || name === 'toeL' || name === 'toeR';
    let gaitOff = movingLeg && travelYaw !== bodyYaw ? rotateYaw(gaitLocal, travelYaw - bodyYaw) : gaitLocal;
    if (isSoldierFamily(profile) && movingLeg) {
      const side = name.endsWith('L') ? -1 : 1;
      const authoredSide = Math.sign(base[0] - pivot[0]) || side;
      // A shuffle keeps each foot in its own lane, even when the body aims
      // across travel. Rotating a forward stride unbounded crossed the legs.
      const lateral = base[0] + gaitOff[0] - pivot[0];
      const minLane = name.startsWith('knee') ? .065 : .10;
      gaitOff = [authoredSide * Math.max(minLane, authoredSide * lateral) - base[0] + pivot[0], gaitOff[1], gaitOff[2]];
    }
    const stagOff = name === 'pelvis' || STAGGER_ROOT_RIDERS.has(name) ? stagger.rootOffset : stagger.offsets[name] ?? Z;
    // A hung mass (GaitProfile.hemSwing, the gibbet's caged sac) keeps swaying at HEM_IDLE of its walking swing when
    // the body stops: hung meat does not snap still. The gait clock runs on while standing, so the swing does too.
    const s = ARM_JOINTS.has(name) ? armPresence
      : (name === 'hem' || name === 'hem2' || name === 'hem3') && (gaitProfile.hemSwing || gaitProfile.undulate)
        ? Math.max(blend, HEM_IDLE) * strideScale
        : blend * strideScale;
    // BRANCHED, not `add(..., ZERO)`: adding zero would turn a -0 component
    // into +0 and break the lab's bit-identity pin for no benefit.
    const base2 = add(scale(gaitOff, s), stagOff);
    const local0 = attack
      ? add(base2, name === 'pelvis' ? attack.rootOffset : attack.offsets[name] ?? Z)
      : base2;
    // A JOYSTICK on `hem` (MotionProfile.joystick, the gamer): he works it as he attacks and twitches it idle.
    const local = name === 'hem' && profile.joystick
      ? add(local0, joystickOffset(state.gait.time, attack && cfg.attack ? cfg.attack.phase : null, profile.joystick))
      : local0;
    const leanShare = LEAN_SHARE[name] ?? 0;
    const leaned: Vec3 = [local[0] + lean * leanShare, local[1], local[2]];
    const spun = rotateYaw([base[0] - pivot[0], base[1], base[2] - pivot[2]], bodyYaw);
    const off = rotateYaw(leaned, bodyYaw);
    const y = spun[1] + off[1] - (name.startsWith('foot') || name.startsWith('toe') ? 0 : stanceDrop);
    return [
      pivot[0] + shift[0] + spun[0] + off[0],
      shift[1] === 0 ? y : y + shift[1],
      pivot[2] + shift[2] + spun[2] + off[2],
    ];
  });

  // --- the agile pelvis (motion/agile.ts) ------------------------------------
  // Carried bodily by the weight shift and the recoil, and turned toward the leading foot.
  if (agileBody && !collapsed) {
    const by = rotateYaw(agileBody.shift, bodyYaw);
    joints.names.forEach((name, i) => {
      if (/^(knee|foot|toe)/.test(name)) return;
      targets[i] = add(targets[i]!, by);
    });
    const centre = targets[idx.pelvis!]!, turn = qFromAxisAngle([0, 1, 0], agileBody.hipTwist);
    for (const name of ['hipL', 'hipR'] as const) {
      const i = idx[name];
      if (i !== undefined) targets[i] = add(centre, qRotate(turn, sub(targets[i]!, centre)));
    }
  }

  // --- torso lean (profiles) ------------------------------------------------
  // The whole upper body pitches forward about the hips joint: a ROTATION of
  // targets, so no segment length changes. Zero for the shamble — the branch
  // is skipped entirely so the zombie's arithmetic is untouched.
  // A burning body pitches and sways with the flail (burn-flail.ts).
  // A body without the humanoid arm joints takes no overlay at all, trunk and head included (the spec).
  const burnArms = idx.shoulderL !== undefined && idx.shoulderR !== undefined && idx.elbowL !== undefined
    && idx.elbowR !== undefined && idx.handL !== undefined && idx.handR !== undefined;
  const burnPose = cfg.burnFlail && cfg.burnFlail.amp > 0 && !collapsed && burnArms
    ? burnFlailPose(cfg.burnFlail.t, cfg.burnFlail.seed, cfg.burnFlail.amp, cfg.burnFlail.fold) : null;
  const torsoLeanBase = (footLed ? 0 : gait.pose.lean * blend * (1 - walkPosture)) + .24 * walkPosture + .30 * crouchPosture;
  // The hands take the first kick. Follow through at the hips before
  // solving the grip so the stock, shoulders and head ride back together.
  // Start at zero on the firing tick to preserve the projectile origin.
  const t = stride.sinceFire;
  let kick = 0, roll = 0, headLag = 0;
  // The agile soldier's recoil is motion/gun-recoil.ts; this envelope is the rest of the family's.
  if (!agileBody && t > 0 && t < .42 && stride.canHold && idx.shoulderR !== undefined && !collapsed && !burnPose &&
      !reaction.soldierStagger.active && isSoldierFamily(profile) && profile.gunner?.weapon === 'shotgun') {
    const shove = smooth01(t/.073) * (1-smooth01((t-.073)/.2));
    const settle = smooth01((t-.17)/.11) * (1-smooth01((t-.28)/.14));
    // The stock lifts the firing shoulder, rolling the trunk toward the
    // support side. The head lags the initial shove and catches up later.
    const side = Math.sign(joints.base[idx.shoulderR]![0] - joints.pelvis[0]);
    const follow = smooth01((t-.042)/.092) * (1-smooth01((t-.134)/.166));
    kick = .195*shove - .028*settle;
    roll = side*(.105*shove - .019*settle);
    headLag = .112*follow - .064*shove - .024*settle;
  }
  const torsoLean = burnPose ? torsoLeanBase + burnPose.pitch : torsoLeanBase - kick + (agileBody?.pitch ?? 0);
  // Use the same rotation for the upper body and the socket clamp.
  const sway = burnPose?.sway ?? roll + (agileBody?.roll ?? 0);
  const twist = burnPose ? 0 : agileBody?.twist ?? 0;
  const leanRan = (torsoLean !== 0 || sway !== 0 || twist !== 0) && !collapsed && idx.hips !== undefined;
  const right = rotateYaw([1, 0, 0], bodyYaw);
  const pitch = qFromAxisAngle(right, torsoLean);
  const qTilt = sway !== 0 ? qMul(qFromAxisAngle(rotateYaw([0, 0, 1], bodyYaw), sway), pitch) : pitch;
  const qLean = twist !== 0 ? qMul(qTilt, qFromAxisAngle([0, 1, 0], twist)) : qTilt;
  if (leanRan) {
    const pivotP = targets[idx.hips!]!;
    const hipsY = joints.base[idx.hips!]![1];
    joints.names.forEach((name, i) => {
      if (name === 'pelvis' || name === 'hips') return;
      if (joints.base[i]![1] <= hipsY) return; // legs stay under the body
      targets[i] = add(pivotP, qRotate(qLean, sub(targets[i]!, pivotP)));
    });
  }

  if (headLag !== 0 && idx.head !== undefined && idx.neck !== undefined) {
    const neck = targets[idx.neck]!;
    const relative = sub(targets[idx.head]!, neck);
    targets[idx.head] = add(neck, qRotate(qFromAxisAngle(right, -headLag), relative));
  }

  // --- shoulder socket clamp (2026-09-09 shadow continuity) ----------------
  // Sway counter-phase, stagger and the attack's shoulder drive all
  // TRANSLATE the shoulder rig points against the chest anchor, and the
  // torso silhouette only just contains the shoulder ball at rest — so the
  // big layers pop the ball out of the body, in the mesh and in the shadow
  // hull that is built from the same posed points. Cap the shoulder's
  // displacement RELATIVE TO its authored offset from the chest, after every
  // layer that moves the shoulder and before the reach/carry pivots, so the
  // arms stay rigid about a socketed ball. Below the cap this is an exact
  // no-op. Hit reactions land after this on purpose: a shot impulse may briefly
  // stretch the socket and the verlet pass reads that as impact.
  if (!collapsed && idx.chest !== undefined && MOTION_TUNING.shoulderSocket > 0) {
    const cap = MOTION_TUNING.shoulderSocket;
    for (const side of ['L', 'R'] as const) {
      const iS = idx[`shoulder${side}`]!;
      const relLocal = sub(joints.base[iS]!, joints.base[idx.chest]!);
      const rel = leanRan
        ? qRotate(qLean, rotateYaw(relLocal, bodyYaw))
        : rotateYaw(relLocal, bodyYaw);
      const excess = sub(sub(targets[iS]!, targets[idx.chest]!), rel);
      const d = len(excess);
      if (d > cap) {
        targets[iS] = add(targets[iS]!, scale(excess, (cap - d) / d));
      }
    }
  }

  // Pre-override hand/foot targets — the tip/toe follow pass below moves each
  // secondary point by whatever delta the arm/plant overrides gave its parent.
  const before = {
    handL: idx.handL !== undefined ? targets[idx.handL]! : null,
    handR: idx.handR !== undefined ? targets[idx.handR]! : null,
    footL: idx.footL !== undefined ? targets[idx.footL]! : null,
    footR: idx.footR !== undefined ? targets[idx.footR]! : null,
  };

  // --- reach-style arm pivot (motion-polish) --------------------------------
  // The reach pose is a ROTATION about the shoulder anchor, not an additive
  // offset: gait emits the pitch spec, and this — the layer that knows the
  // rest arm geometry — rotates each rest segment about the shoulder rig
  // point. Both segments keep their exact rest lengths, so the verlet
  // constraints are satisfiable WITHOUT moving the shoulder: the ball stays
  // socketed in the torso silhouette and only the distal chain travels. (The
  // old additive raise contracted shoulder→elbow ~33% and elbow→hand ~28%;
  // the constraints won against the soft rest pull and dragged the shoulder
  // out of the torso — the detached-arms look the owner flagged.)
  //
  // Composition: the pivot is about the FINAL shoulder target (sway, stagger
  // and lean already ride it), and the elbow/hand's own stagger offsets
  // re-add after the rotation — reactions still move the arms.
  if ((armStyle === 'reach' && gait.pose.reach) || (isSoldierFamily(profile) && attack)) {
    const r = gait.pose.reach ?? { pitchL: 0, pitchR: 0, drop: 0, shift: Z };
    const right = rotateYaw([1, 0, 0], bodyYaw); // the body's right axis, world
    const applyArm = (side: 'L' | 'R') => {
      if (side === 'L' ? sig.missing.armL : sig.missing.armR) return;
      const sJ = side === 'L' ? 'shoulderL' : 'shoulderR';
      const eJ = side === 'L' ? 'elbowL' : 'elbowR';
      const hJ = side === 'L' ? 'handL' : 'handR';
      const iS = idx[sJ]!, iE = idx[eJ]!, iH = idx[hJ]!;
      // Positive pitch = forward reach: about +right the hang swings BACK,
      // so the rotation angle is negated.
      const basePitch = (side === 'L' ? r.pitchL : r.pitchR) * armPresence + (r.swing ? r.swing[side] * blend : 0);
      const hook = cfg.attack?.variant === 'hook' && profile.armWeapon?.side === side
        ? profile.armWeapon.hookScale : undefined;
      const pitch = attack
        ? basePitch + (side === 'L' ? attack.reach.pitchL : attack.reach.pitchR) * (hook?.pitch ?? 1)
        : basePitch;
      const qUp = qFromAxisAngle(right, -pitch);
      const qFore = qFromAxisAngle(right, -(pitch - r.drop * armPresence));
      // THE HOOK'S SWEEP. A pitch about the body's right axis can only raise
      // and lower an arm; carrying it ACROSS the body is a rotation about
      // world up, composed onto the same segments AFTER the pitch so the arm
      // sweeps from wherever the raise left it. Null when there is no attack
      // — a q of angle 0 would still be a multiply, and the lab's
      // bit-identity pin is not worth spending on tidiness.
      const attackYaw = attack ? (side === 'L' ? attack.reach.yawL : attack.reach.yawR) * (hook?.yaw ?? 1) : 0;
      const qSweep = attackYaw !== 0 ? qFromAxisAngle([0, 1, 0], attackYaw) : null;
      const swept = (v: Vec3): Vec3 => (qSweep ? qRotate(qSweep, v) : v);
      // The rest segments in world (the generic assembly rotates the base
      // pose by the same bodyYaw, so these line up with the targets).
      const s1 = rotateYaw(sub(joints.base[idx[eJ]]!, joints.base[idx[sJ]]!), bodyYaw);
      const s2 = rotateYaw(sub(joints.base[idx[hJ]]!, joints.base[idx[eJ]]!), bodyYaw);
      // The bob/sway beat as ONE rigid shift (scaled by presence), plus this
      // chain's share of the turn lean the generic loop would have added.
      const shiftW = add(
        scale(rotateYaw(r.shift, bodyYaw), armPresence),
        rotateYaw([lean * (LEAN_SHARE[eJ] ?? 0), 0, 0], bodyYaw),
      );
      const eGeom = add(targets[iS]!, swept(qRotate(qUp, s1)));
      targets[iE] = add(add(eGeom, shiftW), rotateYaw(stagger.offsets[eJ] ?? Z, bodyYaw));
      targets[iH] = add(
        add(add(eGeom, swept(qRotate(qFore, s2))), shiftW),
        rotateYaw(stagger.offsets[hJ] ?? Z, bodyYaw),
      );
    };
    applyArm('L');
    applyArm('R');
  }

  if (mauler) poseMauler(input, movement, stride, targets);
  return { targets, armPresence, pivot, before, shift, burnPose };
}

export type Pose = ReturnType<typeof buildStandingPose>;
