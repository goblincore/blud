// src/lab/sdf-zombie/webgpu/game-weapon-slots.ts
//
// WEAPON SLOTS for sdf-game.html — numbers and state only, no Three.js import,
// for the same reason game-viewmodel.ts is pure: the switch is a timing
// question, and timing is what is worth testing without a renderer.
//
// One three-phase machine, deliberately:
//
//   lowering   the LIVE model drops out of frame (down 0→1)
//   raising    the frame has been handed over; the new model rises (up 0→1)
//   up         settled — the live weapon is the only one in frame and may fire
//
// `live` is what may fire; `target` is what the player asked for. They differ
// only while `lowering`. Firing is refused for the WHOLE switch (the Doom rule,
// and the reason a player cannot cancel a bad throw by mashing a slot key).
//
// Picking the weapon already in hand CANCELS a switch instead of completing it
// (the third phase, entered backwards): the model comes back up from wherever
// its drop had reached, so a mis-keyed slot is free. Retargeting mid-switch
// keeps the travel already spent, so the model never teleports back to the top
// of its drop and falls again.
//
// `slotLowerAmount` is the whole rendering contract, and it is total: in every
// phase exactly one slot is at 0 (in frame) or on its way there, and every
// OTHER slot is at 1 (fully holstered). No caller needs to know which phase it
// is in.

/** Which weapon the player is holding. `flail` is the melee spike flail
 *  (game-flail.ts, 2026-09-26). `shotgun` is the grapeshot double.
 *  `launcher` is the opt-in (?launcher=1) break-action grenade launcher FPV
 *  prototype (game-launcher-view.ts, 2026-09-29).
 *  `flare` is the 2026-09-18 in-game burning-test harness: no projectile, no
 *  damage — its only verb is igniting the actor it hits.
 *  `rod` is the cut-wound stand-in blade (game-rod.ts, 2026-10-03): hold and
 *  sweep the crosshair; the sweep's hits become cut wounds on release.
 *  `axe` is the chop-combo axe (2026-10-04): click for an overhead, then a
 *  right and a left diagonal chop; each landed chop stamps a cut wound.
 *  `melter` is the melt-death dev harness (game-melter.ts, 2026-11-14): a
 *  placeholder prop whose only verb is melting the body it hits.
 *  `chainsaw` is the hold-to-grind saw (game-chainsaw.ts, 2026-12-06): hold fire to rev and push the bar out at the
 *  reticle. */
export type WeaponSlot = 'flail' | 'shotgun' | 'dynamite' | 'launcher' | 'flare' | 'rod' | 'axe' | 'melter' | 'chainsaw' | 'pump' | 'machinegun' | 'pistol';

export type RoundMode = 'standard' | 'slug' | 'splash';
export type RoundChoices = Record<'pistol' | 'machinegun' | 'pump', RoundMode>;
interface RoundState {
  slotState: { live: WeaponSlot };
  roundChoices: RoundChoices;
  slugMode: boolean;
  splashMode: boolean;
}

// The double keeps its original flags for ?slug, bench scripts and demos.
// Trying a slug on one weapon must not silently load it in the next.
export function currentRound(w: RoundState, slot = w.slotState.live): RoundMode | null {
  if (slot === 'shotgun') return !w.slugMode ? 'standard' : w.splashMode ? 'splash' : 'slug';
  if (slot === 'pump' || slot === 'pistol' || slot === 'machinegun') return w.roundChoices[slot];
  return null;
}

export function selectRound(w: RoundState, mode: RoundMode, slot = w.slotState.live) {
  if (slot === 'shotgun') {
    w.slugMode = mode !== 'standard';
    w.splashMode = mode === 'splash';
  } else if (slot === 'pump' || slot === 'pistol' || slot === 'machinegun') {
    w.roundChoices[slot] = mode;
  }
}

export function nextRound(mode: RoundMode, crowns: boolean): RoundMode {
  return mode === 'standard' ? 'slug' : mode === 'slug' && crowns ? 'splash' : 'standard';
}

/** Stable inventory order. The shotguns share 2 and the optional automatic takes 0 when loaded. */
export const WEAPON_SLOTS: readonly WeaponSlot[] = ['flail', 'shotgun', 'dynamite', 'launcher', 'flare', 'rod', 'axe', 'melter', 'chainsaw', 'pump', 'machinegun', 'pistol'];

/** Dev sessions can switch to either firearm without changing the level's
 * opening weapon. Only an explicit 1 requests it on spawn. */
export function playtestFirearm(flag: string | null, dev: boolean) {
  if (flag === '1') return 'start';
  return dev && flag === null ? 'available' : 'off';
}

/** `event.code` → slot. Only these keys select a weapon; every other key falls
 *  through to the existing handlers untouched. */
export const SLOT_BY_KEY: Readonly<Record<string, WeaponSlot>> = {
  Digit1: 'flail',
  Digit2: 'shotgun',
  Digit3: 'dynamite',
  Digit4: 'launcher',
  Digit5: 'flare',
  Digit6: 'rod',
  Digit7: 'axe',
  Digit8: 'melter',
  Digit9: 'chainsaw',
  Digit0: 'pump',
  KeyX: 'machinegun',
};

/** Cycle against the requested slot so a second tap during lowering counts. */
export function slotForKey(code: string, target?: WeaponSlot, hasAutomatic = false, hasPump = true, hasPistol = false): WeaponSlot | null {
  if (code === 'Digit1' && hasPistol && target !== 'pistol') return 'pistol';
  if (code === 'Digit0' && hasAutomatic) return 'machinegun';
  if (code === 'Digit2' && target === 'shotgun' && hasPump) return 'pump';
  return SLOT_BY_KEY[code] ?? null;
}

export const WEAPON_SWITCH = {
  /** Seconds for the outgoing model to drop out of frame. Short — these guns
   *  are small and the player is usually mid-fight. */
  lowerSec: 0.18,
  /** Seconds for the incoming model to rise. Slightly longer than the drop so
   *  the raise reads as deliberate rather than as a snap. */
  raiseSec: 0.24,
} as const;

export type WeaponSwitchPhase = 'lowering' | 'raising' | 'up';

export interface WeaponSlotState {
  /** Selected slot — the one that will be up when the switch completes. */
  target: WeaponSlot;
  /** The slot that is up right now — the ONLY one that may fire. Equals
   *  `target` in every phase except `lowering`. */
  live: WeaponSlot;
  /** 0..1 lower travel of the LIVE model. Only meaningful while `lowering`. */
  down: number;
  /** 0..1 raise travel of the LIVE model. Only meaningful while `raising`. */
  up: number;
  phase: WeaponSwitchPhase;
}

export function makeWeaponSlotState(current: WeaponSlot = 'shotgun'): WeaponSlotState {
  return { target: current, live: current, down: 0, up: 1, phase: 'up' };
}

/**
 * Select a slot.
 *
 *  - the slot already selected: no-op.
 *  - the slot already IN HAND while switching: cancels — it comes back up from
 *    wherever its drop had reached (fully down during `raising`, part-way
 *    during `lowering`).
 *  - the other slot: retargets, keeping the travel already spent.
 */
export function requestSlot(state: WeaponSlotState, slot: WeaponSlot): WeaponSlotState {
  if (slot === state.target) return state;
  if (slot === state.live) {
    // Reached only while `lowering` (in the other two phases live === target,
    // which the guard above already returned on). Continuous: the cancelled
    // model comes back up from its own current height.
    const up = 1 - state.down;
    return { target: slot, live: slot, down: 0, up, phase: up >= 1 ? 'up' : 'raising' };
  }
  if (state.phase === 'raising') {
    // Retarget while the incoming weapon is rising: the model in hand now
    // drops again FROM WHERE IT IS, then the newly picked one rises. Without
    // the 1 − up hand-off the rising model would pop fully up and re-drop.
    return { target: slot, live: state.live, down: 1 - state.up, up: 0, phase: 'lowering' };
  }
  // Retarget mid-lower: `live` is untouched, so the drop keeps its progress.
  return { ...state, target: slot, phase: state.phase === 'up' ? 'lowering' : state.phase };
}

/** One frame of the switch. Frame-rate independent by construction: travel is
 *  integrated against fixed durations, not against per-frame constants. */
export function stepWeaponSlot(state: WeaponSlotState, dt: number): WeaponSlotState {
  const d = dt > 0 ? dt : 0;
  const S = WEAPON_SWITCH;

  switch (state.phase) {
    case 'up':
      return state;

    case 'lowering': {
      const down = Math.min(1, state.down + d / S.lowerSec);
      if (down < 1) return { ...state, down };
      // Fully down: hand the frame over, and spend the REMAINDER of this frame
      // on the raise so a slow frame does not stall an extra one at the bottom.
      const spent = (1 - state.down) * S.lowerSec;
      const up = Math.min(1, Math.max(0, d - spent) / S.raiseSec);
      return { target: state.target, live: state.target, down: 0, up, phase: up < 1 ? 'raising' : 'up' };
    }

    case 'raising': {
      const up = Math.min(1, state.up + d / S.raiseSec);
      return up < 1
        ? { ...state, up }
        : { target: state.target, live: state.target, down: 0, up: 1, phase: 'up' };
    }
  }
}

/** True only when the live weapon is fully up — the single gate for firing. */
export function slotReady(state: WeaponSlotState): boolean {
  return state.phase === 'up';
}

/**
 * 0 = fully up and at rest, 1 = fully lowered out of frame, for ONE slot.
 * TOTAL over the phases — see the header: one slot is always at 1.
 */
export function slotLowerAmount(state: WeaponSlotState, slot: WeaponSlot): number {
  switch (state.phase) {
    case 'up': return slot === state.live ? 0 : 1;
    case 'lowering': return slot === state.live ? state.down : 1;
    case 'raising': return slot === state.live ? 1 - state.up : 1;
  }
}
