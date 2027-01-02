// src/lab/sdf-zombie/webgpu/floater-attack.ts
//
// How a floater (the teratoma) attacks: its timings, the warning it gives before every shot, and what breaks that warning.
//
// It borrowed the warbull's launcher timings and the shared firing lane, which opens at 6 m: at its drift of 0.8 m/s it
// spent 4-5 s closing before it might even begin to aim, and nothing on it showed that it had (owner: "they seem they
// take forever to start attacking ... its unclear when it will happen"). Now it opens up from where it first sees the
// player, one shot at a time, and each shot is announced: the body swells and a fire grows in its mouth.
//
// Pure: no three.js, no DOM.

import { ROCKET_TUNING, makeSoldierBrain, type SoldierTuning } from '../soldier-brain';
import type { EnemyMind } from './enemy-mind';
import { makeSoldierMind } from './enemy-mind';

export const FLOATER_TUNING: SoldierTuning = {
  ...ROCKET_TUNING,
  // The whole of the director's sight (10 m), so the first sight of the player starts the first wind-up.
  fireRange: 11,
  preferredRange: 5,
  rangeSlack: 0.8,
  // One shot per wind-up: no shot ever leaves without its warning.
  burstMin: 1,
  burstMax: 0,
  burstChance: 0,
  // The warning. At 9 m/s the shot then needs 0.4 s more from 4 m and 1.1 s from 10 m.
  aimSec: 0.9,
  settleSec: 0.3,
  minCooldownSec: 1.3,
  // The longest it waits with a clear shot; also what makes it aim at once on first sight (soldier-brain.ts patience).
  patience: 2.4,
  // It slides sideways between shots instead of hanging still.
  strafe: true,
};

/** The soldier's shooting brain on the floater's timings. It spits: its withered arms hold nothing, so losing one neither
 *  slows its aim nor turns it into a brawler, as it does a man with a gun. */
export function makeFloaterMind(tuning: SoldierTuning = FLOATER_TUNING): EnemyMind {
  const gun = makeSoldierMind(tuning);
  return {
    kind: gun.kind,
    meleeCapable: false,
    step: input => { const { missing: _, ...rest } = input; return gun.step(rest); },
    stagger: holdSec => gun.stagger(holdSec),
    debug: () => gun.debug(),
  };
}

type BrainState = ReturnType<typeof makeSoldierBrain>['state'];

export const SPIT_TELL = {
  /** The glow is this bright at once (so the start is seen) and grows from there. */
  from: 0.25,
  /** The glow's width at the start and at the shot (m). The ball it throws is `ballM`. */
  glowM: [0.3, 1.15] as const,
  ballM: 0.62,
  /** It throbs, faster as the shot nears: cycles over the whole wind-up, and how deep. */
  throbs: 4, throbDepth: 0.22,
  /** The body swells with the charge, and sags back this fast once it is over (per second). */
  deflate: 5,
} as const;

/** How far along a wind-up it is, 0..1, or null when it is not winding up. */
export function spitCharge(mind: { state: string; aimT: number }): number | null {
  return mind.state === ('aim' satisfies BrainState) ? Math.min(1, Math.max(0, mind.aimT)) : null;
}

/** The mouth's fire at `charge`: brightness 0..1 and width (m). It only ever grows, apart from the throb. */
export function spitGlow(charge: number): { level: number; width: number } {
  const u = Math.min(1, Math.max(0, charge));
  const throb = 1 - SPIT_TELL.throbDepth * (1 - u) * (0.5 - 0.5 * Math.cos(2 * Math.PI * SPIT_TELL.throbs * u * u));
  const [small, big] = SPIT_TELL.glowM;
  return { level: (SPIT_TELL.from + (1 - SPIT_TELL.from) * u * u) * throb, width: (small + (big - small) * u) * throb };
}

/** The body's swell (0..1) after `dt`: with the charge on the way up, sagging back after the shot or a broken wind-up. */
export function stepSpitSwell(swell: number, charge: number | null, dt: number): number {
  const fall = Math.max(0, swell - SPIT_TELL.deflate * dt);
  return charge === null ? fall : Math.max(fall, 1 - (1 - charge) * (1 - charge));
}

/** Pellets of one shell that break a wind-up: most of a barrel's ten, so a graze from across the room does not. */
export const SPIT_BREAK = { pellets: 6, holdSec: 0.7 } as const;

/** Whether being hit this hard breaks the wind-up. A slug staggers it at any time already (actors/reactions.ts). */
export function breaksSpit(state: string, hit: { pellets: number } | 'blast'): boolean {
  return state === 'aim' && (hit === 'blast' || hit.pellets >= SPIT_BREAK.pellets);
}
