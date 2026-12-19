// src/lab/sdf-zombie/motion/recoil.ts
//
// Apply hit recoil and burning overrides to the posed body and weapon.

import type { MotionInput } from './contract';
import type { Reaction } from './reaction';
import type { Movement } from './locomotion';
import type { Pose } from './standing';
import type { Arms } from './carry';
import { type GaitJointName, rotateYaw } from '../gait';
import { len, sub, normalize, add, scale, qFromAxisAngle, qRotate } from '../vec';
import { MOTION_TUNING, Z } from './tuning';
import { solveElbow } from '../burn-flail';

/** Normalised attack-decay envelope (peak exactly 1) — the recoil's shape,
 *  same curve family as stagger.ts's lurch. */
function recoilEnv(age: number, rise: number, decay: number): number {
  if (age <= 0) return 0;
  const peakAge = rise * Math.log(1 + decay / rise);
  const peak = (1 - Math.exp(-peakAge / rise)) * Math.exp(-peakAge / decay);
  const e = (1 - Math.exp(-age / rise)) * Math.exp(-age / decay);
  return peak > 0 ? e / peak : 0;
}

export function applyRecoil(input: MotionInput, reaction: Reaction, movement: Movement, pose: Pose, arms: Arms) {
  const { state, sig, joints, havePoints, points, idx, dt } = input;
  const { collapsed, soldierReact } = reaction;
  const { bodyYaw } = movement;
  const { targets, burnPose } = pose;
  let { gun } = arms;

  // --- localized hit recoil -------------------------------------------------
  // The rig point NEAREST the hit takes a world-space shove along the shot
  // ray, attack-decaying over ~0.45 s; the verlet constraints drag the
  // connected chain (shoulder/torso) after it. Applied LAST of the target
  // overrides so the plants/aim can't stomp it, and composed on top
  // of the whole-body stagger. A fresh hit re-targets the recoil.
  let recoil = state.recoil;
  if (sig.shot && !collapsed && !(soldierReact && state.recoil.joint !== null)) {
    const at = sig.shot.woundWorld;
    let best: GaitJointName | null = null;
    let bestD = Infinity;
    joints.names.forEach((name, i) => {
      if (name === 'jaw') return; // kinematic; would steal the head's recoil
      const p = havePoints ? points[i]!.pos : targets[i]!;
      const d = len(sub(p, at));
      if (d < bestD) { bestD = d; best = name; }
    });
    recoil = {
      joint: best,
      dirWorld: normalize(sig.shot.dirWorld),
      amp: MOTION_TUNING.recoil[sig.shot.type] * Math.max(sig.shot.gain ?? 1, 0),
      age: 0,
    };
  }
  if (recoil.joint !== null) {
    const R = MOTION_TUNING.recoil;
    const dur = R.decay * 5;
    if (collapsed || recoil.age >= dur) {
      recoil = { joint: null, dirWorld: Z, amp: 0, age: 0 };
    } else {
      const env = recoilEnv(recoil.age, R.rise, R.decay);
      const i = idx[recoil.joint]!;
      targets[i] = add(targets[i]!, scale(recoil.dirWorld, recoil.amp * env));
      recoil = { ...recoil, age: recoil.age + dt };
    }
  }

  // --- the burning flail (burn-flail.ts) -------------------------------------
  // Last word on the arms while a body burns: each hand goes to the flail's target by a two-bone solve
  // from the FINAL shoulder target, so both segments keep their rest lengths. The hand tip rides the
  // hand's move (the tip follow pass already ran), and so does a carried gun: it is translated with the
  // right hand, keeping its carry orientation, so it stays in the fist (the support hand leaves it).
  if (burnPose) {
    const midX = joints.base[idx.pelvis!]![0];
    for (const side of ['L', 'R'] as const) {
      if (side === 'L' ? sig.missing.armL : sig.missing.armR) continue;
      const iS = idx[`shoulder${side}`], iE = idx[`elbow${side}`], iH = idx[`hand${side}`];
      if (iS === undefined || iE === undefined || iH === undefined) continue;
      const l1 = len(sub(joints.base[iE]!, joints.base[iS]!)), l2 = len(sub(joints.base[iH]!, joints.base[iE]!));
      const out = joints.base[iS]![0] >= midX ? 1 : -1;
      const h = side === 'L' ? burnPose.handL : burnPose.handR;
      const S = targets[iS]!;
      const want = add(S, scale(rotateYaw([h[0] * out, h[1], h[2]], bodyYaw), l1 + l2));
      // Elbows out and down, a little behind: the bend a raised human arm takes.
      const r = solveElbow(S, want, l1, l2, rotateYaw([out, -0.6, -0.3], bodyYaw));
      const moved = sub(r.hand, targets[iH]!);
      targets[iE] = r.elbow;
      targets[iH] = r.hand;
      const iT = idx[`handTip${side}`];
      if (iT !== undefined) targets[iT] = add(targets[iT]!, moved);
      if (side === 'R' && gun) gun = { ...gun, root: add(gun.root, moved) };
    }
    if (burnPose.headToss !== 0 && idx.head !== undefined && idx.neck !== undefined) {
      const q = qFromAxisAngle(rotateYaw([1, 0, 0], bodyYaw), burnPose.headToss);
      targets[idx.head] = add(targets[idx.neck]!, qRotate(q, sub(targets[idx.head]!, targets[idx.neck]!)));
    }
  }

  return { recoil, gun };
}

export type Effects = ReturnType<typeof applyRecoil>;
