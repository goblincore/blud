// src/lab/sdf-zombie/webgpu/game-player-input.ts
//
// Player input helpers: mouse look, key-edge handling, per-frame input application and the player's current room.
//
// Extracted from game-main.ts's main() closure. Each function takes the
// GameContext explicitly instead of capturing main()'s scope.
//
// Plan: docs/superpowers/plans/2026-09-17-game-main-decomposition.md


import { CROWN_MODE } from './march/crown-flag';
import { ownsSlot } from './game-loop';
import { type GameContext } from './game-context';
import { moveAim } from './free-aim';
import { PLAYER } from './game-player';
import { roomIdAt } from './game-level-rooms';
import { updateHud } from './game-hud';
import { toggleFlashlight } from './game-dynamic-light';
import { pushProbeWeight } from './game-probe-weight';
import { applyUpscaleAbMode } from './game-render-controls';
import { MAGAZINE_CAPACITY, RELOAD } from './game-viewmodel';
import { startReload, fire } from './game-weapon-rig';
import { currentRound, nextRound, selectRound, requestSlot, slotForKey, type WeaponSlot } from './game-weapon-slots';
import { applyMouseButton } from './mouse-button';
import { type DemoFrame } from './demo-recorder';
import { syncsAimStyle } from './demo-boot-mode';
import { arenaRespawn, arenaWoundLook } from './game-arena';
import { toggleBulletTime } from '../bullet-time';
import { freeAimFor, mouselookTurn, pinLook } from './aim-style';
import { cameraLookKeys } from './game-camera-look';
import { fovControlScale } from './game-fov';

/** The mouse delta's effect, extracted so the live handler and the replay
 *  apply the IDENTICAL maths. Free aim moves the reticle (the camera follows
 *  from the tick); otherwise it turns the camera directly. */
export function applyMouseDelta(ctx: GameContext, dx: number, dy: number): void {
  if (ctx.player.freeAimOn) {
    // The mouse moves the RETICLE, not the camera. Turning is a consequence
    // of shoving the reticle past the dead zone, handled in the tick.
    ctx.weapon.aim = moveAim(ctx.weapon.aim, dx, dy);
  } else {
    const scale = fovControlScale(ctx.player.centerFovDeg, ctx.player.turnPct);
    const t = mouselookTurn(ctx.player.player.yaw, ctx.player.player.pitch, dx * scale, dy * scale, PLAYER.pitchLimit);
    ctx.player.player.yaw = t.yaw;
    ctx.player.player.pitch = t.pitch;
  }
}

/** PER-WEAPON AIM STYLE (aim-style.ts): when the selected slot changes, free aim follows that weapon's style (see
 *  game-weapon-settings.ts) unless the session override (setFreeAim) is set. Only on a CHANGE,
 *  so a replay or bench run that set freeAimOn from its recording keeps it. A reticle left off-centre by a switch
 *  into mouselook eases home in the tick (easeAimToCentre); the camera does not move. */
export function syncAimStyle(ctx: GameContext): void {
  const slot = ctx.weapon.slotState.target;
  if (slot === ctx.player.aimStyleSlot) return;
  ctx.player.aimStyleSlot = slot;
  const on = freeAimFor(slot, ctx.player.freeAimOverride, ctx.weapon.controls);
  if (on !== ctx.player.freeAimOn) { ctx.player.freeAimOn = on; updateHud(ctx); }
}

/** Set (true/false) or clear (null) the session free-aim override, and apply it now. */
export function setFreeAimOverride(ctx: GameContext, on: boolean | null): boolean {
  ctx.player.freeAimOverride = on;
  ctx.player.freeAimOn = freeAimFor(ctx.weapon.slotState.target, on, ctx.weapon.controls);
  ctx.player.aimStyleSlot = ctx.weapon.slotState.target;
  updateHud(ctx);
  return ctx.player.freeAimOn;
}

export function toggleWeaponAim(ctx: GameContext, slot: WeaponSlot) {
  const controls = ctx.weapon.controls[slot];
  const selected = slot === ctx.weapon.slotState.target;
  const free = selected ? ctx.player.freeAimOn : controls.aim === 'free';
  controls.aim = free ? 'mouselook' : 'free';
  if (selected) setFreeAimOverride(ctx, null);
}

export function toggleWeaponCrosshair(ctx: GameContext, slot: WeaponSlot) {
  const controls = ctx.weapon.controls[slot];
  const live = slot === ctx.weapon.slotState.live;
  controls.crosshair = live ? ctx.player.reticleHidden ?? !controls.crosshair : !controls.crosshair;
  if (live) ctx.player.reticleHidden = null;
}

export function cycleWeaponRound(ctx: GameContext, slot: WeaponSlot) {
  const mode = currentRound(ctx.weapon, slot);
  if (!mode) return;
  selectRound(ctx.weapon, nextRound(mode, CROWN_MODE !== 'off'), slot);
  if (slot === ctx.weapon.slotState.live) updateHud(ctx);
}

/** The player's room id, or -1 in a tunnel / the void. Zombies only notice
 *  a player who shares their room. */
export function playerRoomId(ctx: GameContext): number {
  return roomIdAt(ctx, ctx.player.player.pos[0], ctx.player.player.pos[2]);
}

/** Every keydown side effect, as RISING EDGES over a held-key snapshot. The
 *  listeners no longer do these inline: doing them here is what lets a
 *  replayed key set toggle slug mode exactly as a live press did. */
export function applyInputEdges(ctx: GameContext, next: Set<string>): void {
  const pressed = (code: string): boolean => next.has(code) && !ctx.player.prevInputKeys.has(code);
  // WEAPON SLOTS. 1 = grapeshot, 2 = dynamite. Refused while a bundle is lit:
  // a player holding a burning bundle cannot put it away, which is the game's
  // own rule (Blood's dynamite FSM has no exit from the armed state) and the
  // one thing that stops slot-mashing being a free overcook cancel.
  //
  // A RISING-EDGE SCAN, not a keydown listener (rebase onto the input-seam
  // refactor, 2026-09-15): the slot switch has to go through the same snapshot
  // every other edge does, or a replayed key set would not switch weapons and
  // the recording would diverge from the live run at the first slot press.
  for (const code of next) {
    if (ctx.player.prevInputKeys.has(code)) continue;
    const wantSlot = slotForKey(code, ctx.weapon.slotState.target, !!ctx.weapon.machinegun, !!ctx.weapon.pump, !!ctx.weapon.pistol);
    if (wantSlot === null) continue;
    if (code === 'KeyX' && (next.has('ShiftLeft') || next.has('ShiftRight') || next.has('AltLeft') || next.has('AltRight'))) continue;
    if (!ownsSlot(ctx, wantSlot)) continue;   // the game loop: only weapons the player has found
    if (ctx.vfx.cook.phase === 'cooking') {
      ctx.telemetry.telemetry.event('weapon-switch-refused', { slot: wantSlot, reason: 'cooking' });
    } else {
      const before = ctx.weapon.slotState;
      ctx.weapon.slotState = requestSlot(ctx.weapon.slotState, wantSlot);
      if (ctx.weapon.slotState !== before) ctx.telemetry.telemetry.event('weapon-switch', { to: wantSlot });
    }
    updateHud(ctx);
  }
  if (pressed('BracketLeft')) pushProbeWeight(ctx, ctx.probes.weight - 0.05);
  if (pressed('BracketRight')) pushProbeWeight(ctx, ctx.probes.weight + 0.05);
  if (pressed('KeyP')) {
    if (ctx.probes.weight > 0) { ctx.player.parked = ctx.probes.weight; pushProbeWeight(ctx, 0); }
    else pushProbeWeight(ctx, ctx.player.parked);
  }
  if (pressed('KeyE')) cycleWeaponRound(ctx, ctx.weapon.slotState.live);
  // Neural upscale A/B (dev-only, P3): native -> nearest -> model while an
  // upscale config is active. One toggle per rising edge, as before
  // (the old handler's `!e.repeat` guard is the same thing here).
  if (pressed('KeyU') && ctx.render.upscaleAb.config) {
    applyUpscaleAbMode(ctx, ctx.render.upscaleAb.mode === 'native' ? 'nearest' : ctx.render.upscaleAb.mode === 'nearest' ? 'model' : 'native');
  }
  if (pressed('KeyG')) toggleWeaponAim(ctx, ctx.weapon.slotState.target);
  if (pressed('KeyC')) toggleWeaponCrosshair(ctx, ctx.weapon.slotState.live);
  cameraLookKeys(ctx, pressed);
  if (pressed('KeyH')) {
    ctx.panels.hidden = !ctx.panels.hidden;
    ctx.panels.woundPanel?.setVisible(!ctx.panels.hidden);
    ctx.panels.gooPanel?.setVisible(!ctx.panels.hidden);
    ctx.panels.vhsPanel?.setVisible(!ctx.panels.hidden);
    ctx.panels.cameraPanel?.setVisible(!ctx.panels.hidden);
    ctx.panels.lightLayersPanel?.setVisible(!ctx.panels.hidden);
    ctx.panels.dynamitePanel?.setVisible(!ctx.panels.hidden);
    ctx.panels.shutterPanel?.setVisible(!ctx.panels.hidden);
    ctx.panels.bulletTimePanel?.setVisible(!ctx.panels.hidden);
    ctx.vfx.surfaceBlood?.panelVisible(!ctx.panels.hidden);
  }
  // Launcher R demonstrates a live-round reload; its reserve is unlimited.
  // Shotgun R still requires a partial finite magazine.
  if (pressed('KeyR')) {
    if (ctx.weapon.slotState.live === 'machinegun') ctx.weapon.machinegun?.reload();
    else if (ctx.weapon.slotState.live === 'pistol') ctx.weapon.pistol?.reload();
    else if (ctx.weapon.slotState.live === 'pump') ctx.weapon.pump?.reload();
    else if (ctx.weapon.slotState.live === 'launcher') ctx.weapon.launcher?.reload();
    else if (ctx.weapon.slotState.live === 'shotgun' && ctx.weapon.shells < MAGAZINE_CAPACITY && ctx.weapon.reloadAge > RELOAD.totalSec) startReload(ctx);
  }
  if (pressed('KeyN')) ctx.world.loop?.guide?.cycle();   // playtest guide: the way, the secrets, off
  if (pressed('KeyF')) toggleFlashlight(ctx);          // the flashlight, once the player has it
  // THE TEST ARENA (game-arena.ts; a level with "arena": true): ` respawns the enemy, - / = step to another character.
  if (ctx.world.level.def?.arena) {
    if (pressed('Backquote')) arenaRespawn(ctx, 0);
    if (pressed('Minus')) arenaRespawn(ctx, -1);
    if (pressed('Equal')) arenaRespawn(ctx, 1);
    if (pressed('Semicolon')) arenaWoundLook(ctx);
  }
  // BULLET TIME (bullet-time.ts), dev trigger: the world slows to a crawl, the player does not.
  if (pressed('KeyQ')) {
    toggleBulletTime(ctx.player.bulletTime);
    ctx.telemetry.telemetry.event('bullet-time', { on: ctx.player.bulletTime.on });
  }
  if (pressed('KeyT')) {
    ctx.weapon.reloadSpeed = ctx.weapon.reloadSpeed === 1 ? 0.25 : ctx.weapon.reloadSpeed === 0.25 ? 0.1 : 1;
    updateHud(ctx);
  }
}

/** Apply one frame of input. THE single mutation point for player input —
 *  live play and replay both arrive here, so a replay is not a lookalike of
 *  the live path, it IS the live path. `look` is re-pinned last so float
 *  drift in the recorded deltas cannot compound down a run. */
export function applyInputFrame(ctx: GameContext, f: DemoFrame): void {
  const next = new Set(f.keys);
  applyInputEdges(ctx, next);
  if (syncsAimStyle(ctx.demo.replayActive, ctx.demo.replayFromBoot)) syncAimStyle(ctx);
  // Measure only this frame's turn, including free aim later in stepWeapons.
  // A respawn or a pose change between frames shouldn't widen the lens.
  if (ctx.player.dynamicFov) {
    ctx.player.dynamicFov.yaw = ctx.player.player.yaw;
    ctx.player.dynamicFov.pitch = ctx.player.player.pitch;
  }
  if (f.dx !== 0 || f.dy !== 0) applyMouseDelta(ctx, f.dx, f.dy);
  // Anti-drift absolute pin. Skipped in free aim, where the pose is a
  // consequence of the reticle rather than a thing the mouse set directly.
  // LIVE, the frame's look was snapshotted (readInputFrame) BEFORE this
  // frame's delta, so pinning to it undid every mouselook turn — the G bug
  // ("turned off free aim but also normal aiming"). Live, the pose the delta
  // produced IS the frame's look (written back, so the recorder logs it);
  // replaying, the recorded look wins (pinLook).
  if (!ctx.player.freeAimOn) {
    const look = pinLook(ctx.demo.replayActive, f.look, ctx.player.player);
    ctx.player.player.yaw = look[0];
    ctx.player.player.pitch = look[1];
    f.look = look;
  }
  // Mouse buttons, in the order they happened. A shotgun click resolves to a
  // barrel count that OVERWRITES the frame's `fire`, as the old listener's
  // `pendingFire = n` did — one shot per frame, never two.
  let barrels: 0 | 1 | 2 = f.fire;
  if (f.mouse) for (const ev of f.mouse) { const b = applyMouseButton(ctx, ev); if (b) barrels = b; }
  if (barrels === 1) fire(ctx, 1);
  else if (barrels === 2) fire(ctx, 2);
  // Prototype slot edges are consumed on the tick like every other verb.
  ctx.weapon.flare?.consumeEdge();
  ctx.weapon.melter?.consumeEdge();
  ctx.weapon.launcher?.consumeEdge();
  // The KeyR edge above already covers a live press; this covers a recorded
  // frame whose reload was folded into the flag rather than the keys.
  if (f.reload && ctx.weapon.slotState.live === 'machinegun') ctx.weapon.machinegun?.reload();
  else if (f.reload && ctx.weapon.slotState.live === 'pistol') ctx.weapon.pistol?.reload();
  else if (f.reload && ctx.weapon.slotState.live === 'pump') ctx.weapon.pump?.reload();
  else if (f.reload && ctx.weapon.shells < MAGAZINE_CAPACITY && ctx.weapon.reloadAge > RELOAD.totalSec) startReload(ctx);
  ctx.player.prevInputKeys = next;
}
