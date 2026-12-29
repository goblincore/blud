// src/lab/sdf-zombie/motion/reaction.ts
//
// Resolve collapse, judder, hit stagger and flailing before movement.

import type { MotionInput, MotionState } from './contract';
import { stepCollapse } from '../collapse';
import { isSoldierFamily, SOLDIER_FLAIL } from '../motion-profile';
import { stepSoldierStagger, soldierStaggerDuration } from '../soldier-stagger';
import { stepStagger } from '../stagger';
import { rotateYaw } from '../gait';

/** THE JUDDER's shape (MotionProfile.rigidFrame): a SEIZURE (owner: "like causing an epileptic seizure"). `shake` m of
 *  fast shudder and `recoil` m of shove along the shot at a kick of gain 1, `decay` s to 1/e (it convulses for ~1.5 s);
 *  while it lasts the legs SPASM every `spasm` s, each knee kicked up to `knee` m, in a jerky order; kicks stack to
 *  `maxGain`. */
export const JUDDER = { shake: 0.035, recoil: 0.045, recoilHz: 4, decay: 0.38, knee: 0.14, spasm: 0.085, maxGain: 2.5 } as const;

/** How hard a rigidFrame body is seizing now, 0..1 (gain 1 and up is full): the brain's arcs read it
 *  (brain-arcs.ts). */
export function judderLevel(state: MotionState): number {
  const j = state.judder;
  return j ? Math.min(1, j.gain * Math.exp(-j.t / JUDDER.decay)) : 0;
}

export function stepReaction(input: MotionInput) {
  const { state, profile, sig, joints, dt } = input;

  // --- collapse owns the mode: meter accumulation + trigger matrix ---------
  const collapse = stepCollapse(state.collapse, {
    wounds: isSoldierFamily(profile) ? [] : sig.freshWounds,
    severed: isSoldierFamily(profile) ? [] : sig.severed,
    missing: sig.missing,
    forced: sig.forcedCollapse || (isSoldierFamily(profile)
      && (!sig.headAlive || sig.downed || sig.missing.legL || sig.missing.legR)),
    ropes: joints.ropes,
    toughness: profile.toughness,
  }, dt);
  const collapsed = collapse.phase !== 'standing';
  // THE JUDDER (owner, 2026-11-09: shooting the brain should make "the whole thing judder like hitting the nervous
  // system"): each hit kicks a shudder the rigid frame carries whole (below, where its joints are laid), and twitches
  // the knees. Folds into one that is still ringing; a corpse lets it go.
  let judder = profile.rigidFrame && !collapsed ? state.judder : undefined;
  const judderKick = !!(profile.rigidFrame && !collapsed && sig.shot);
  if (judderKick && sig.shot) {
    const left = judder ? judder.gain * Math.exp(-judder.t / JUDDER.decay) : 0;
    const d = sig.shot.dirWorld, l = Math.hypot(d[0], d[1], d[2]) || 1;
    judder = { t: 0, gain: Math.min(JUDDER.maxGain, left + (sig.shot.type === 'pellet' ? 0.6 : 1) * (sig.shot.gain ?? 1)),
      dir: [d[0] / l, d[1] / l, d[2] / l] };
  } else if (judder) {
    judder = judder.t + dt > JUDDER.decay * 6 ? undefined : { ...judder, t: judder.t + dt };
  }

  // SOLDIER-STYLE HIT REACTIONS (the arm open / flail / hunch): the soldier,
  // and any profile that opts in (the cultist, staggerStyle 'soldier').
  const soldierReact = isSoldierFamily(profile) || profile.staggerStyle === 'soldier';
  // The agile soldier takes a hit as momentum instead (motion/stumble.ts): no staged reaction, no shared lurch.
  const agile = !!profile.agile;
  const soldierHit = soldierReact && !agile && sig.shot && !collapsed ? {
    dirWorld: sig.shot.dirWorld,
    level: sig.shot.soldierLevel ?? (sig.shot.type === 'pellet' ? 'small' : 'medium'),
    torso: sig.shot.torso,
    fullStagger: sig.shot.fullStagger,
    ...(sig.shot.staggerVariant !== undefined ? { variant: sig.shot.staggerVariant } : {}),
  } as const : null;
  const flail = profile.flail ?? SOLDIER_FLAIL;
  const soldierStagger = stepSoldierStagger(state.soldierStagger, soldierHit,
    dt, state.gait.seed, collapsed || !!sig.fatal, profile.flail ? flail : undefined);
  const staggerDuration = (st: typeof soldierStagger.state) =>
    st.fullOpen && profile.flail ? flail.durationSec : soldierStaggerDuration(st.level, st.fullOpen);
  const wideSoldierReaction = soldierStagger.active && (soldierStagger.state.fullOpen
    || (soldierStagger.variant === 1 && soldierStagger.state.level !== 'small'));
  // --- stagger: the shot's reaction (dir rotated world → body-local) ------
  // The accepted subtle Soldier reaction retains the shared lurch. The wide
  // opening owns its arms/torso and suppresses that extra pose layer; an
  // already-active Soldier reaction does not restart the shared envelope.
  const stagger = stepStagger(state.stagger, {
    hit: sig.shot && !collapsed && !(agile && sig.shot.type !== 'burn') && (!soldierReact
      || (!wideSoldierReaction && !state.soldierStagger?.active))
      ? { type: sig.shot.type, dir: rotateYaw(sig.shot.dirWorld, -state.bodyYaw), gain: sig.shot.gain }
      : null,
  }, dt);

  // While standing the frame carries the shamble; collapsed freezes it.
  const frozen = collapsed ? (state.fallShift ?? state.lastShift) : null;

  return {
    collapsed, soldierHit, soldierReact, soldierStagger, collapse, stagger, frozen, staggerDuration,
    flail, judder, judderKick,
  };
}

export type Reaction = ReturnType<typeof stepReaction>;
