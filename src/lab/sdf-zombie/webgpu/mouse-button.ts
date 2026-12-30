// src/lab/sdf-zombie/webgpu/mouse-button.ts
//
// Mouse buttons as recorded input (demo replay, 2026-11-30). Its own module so
// the rule is testable without booting the game; applyInputFrame
// (game-player-input.ts) is the only caller.

import type { GameContext } from './game-context';
import { slotReady } from './game-weapon-slots';

/** One recorded mouse-button event (DemoFrame.mouse), applied at the tick —
 *  live and replay alike. This is the body the canvas listeners used to run at
 *  event time; it moved here because a click handled in a DOM listener never
 *  reached the recording, so a replay of any weapon but the shotgun lost every
 *  click. Returns the shotgun barrels a press resolves to (0 when another slot
 *  took it). Pointer lock is checked by the LISTENER (an input gate), never
 *  here: a replay has no lock. */
export function applyMouseButton(ctx: GameContext, ev: string): 0 | 1 | 2 {
  const kind = ev[0];
  const button = Number(ev.slice(1));
  if (!Number.isInteger(button)) return 0;
  if (kind === 'd') {
    if (!slotReady(ctx.weapon.slotState)) return 0;            // mid-switch: no verbs at all
    if (ctx.weapon.slotState.live === 'dynamite') {
      if (button === 0) ctx.dynamite.press = true;              // light it
      return 0;
    }
    // SLOT 1: a click edge + the held button, read by the tick.
    if (ctx.weapon.flail?.onMouseDown(button)) return 0;
    // SLOT 5 (flare) / 8 (melter): left click only, consumed below like every other edge.
    if (ctx.weapon.flare?.onMouseDown(button)) return 0;
    if (ctx.weapon.melter?.onMouseDown(button)) return 0;
    // SLOT 6 (the rod): hold + sweep; the cut lands on release.
    if (ctx.weapon.rod?.onMouseDown(button)) return 0;
    // SLOT 7 (the axe): a click starts the combo's next chop.
    if (ctx.weapon.axe?.onMouseDown(button)) return 0;
    // SLOT 9 (the chainsaw): held to rev and cut.
    if (ctx.weapon.chainsaw?.onMouseDown(button)) return 0;
    // SLOT 4 (opt-in launcher prototype): acts only while it is the live slot.
    if (ctx.weapon.launcher?.onMouseDown(button)) return 0;
    if (ctx.weapon.slotState.live === 'machinegun') {
      if (button === 0) ctx.weapon.machinegun?.trigger('press');
      return 0;
    }
    if (ctx.weapon.slotState.live === 'pump' || ctx.weapon.slotState.live === 'pistol') return button === 0 ? 1 : 0;
    // GRAPESHOT. Left = both barrels (owner, 2026-10-25), right = one.
    return button === 0 ? 2 : button === 2 ? 1 : 0;
  }
  if (kind === 'u' || kind === 'x') {
    // The release half of the cook — only a release WITH the pointer locked
    // throws, as before (an unlocked release used to be ignored outright).
    if (kind === 'u' && button === 0 && ctx.weapon.slotState.live === 'dynamite') ctx.dynamite.release = true;
    // Flail, rod, axe and chainsaw let go anywhere, locked or not.
    ctx.weapon.flail?.onMouseUp(button);
    ctx.weapon.rod?.onMouseUp(button);
    ctx.weapon.axe?.onMouseUp(button);
    ctx.weapon.chainsaw?.onMouseUp(button);
    if (button === 0 && ctx.weapon.slotState.live === 'machinegun') ctx.weapon.machinegun?.trigger(kind === 'u' ? 'release' : 'cancel');
  }
  return 0;
}

