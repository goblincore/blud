// src/lab/sdf-zombie/webgpu/game-hud.ts
//
// The HUD text line: frame time, bodies on screen, room, weapon slot, ammo and render-mode flags, refreshed from the game context.
//
// Extracted from game-main.ts's main() closure. Each function takes the
// GameContext explicitly instead of capturing main()'s scope.
//
// Plan: docs/superpowers/plans/2026-09-17-game-main-decomposition.md

import type { GameContext } from './game-context';
import { PISTOL_CAPACITY } from './pistol-cycle';
import { MG_CAPACITY } from './machinegun-cycle';
import { TUBE } from './pump-cycle';
import { MAGAZINE_CAPACITY } from './game-viewmodel';
import { bodiesOnScreen } from './game-hit-trace';
import { WOUND_STEP_MUL } from './march.wgsl';
import { currentRound, nextRound, type RoundMode } from './game-weapon-slots';
import { CROWN_MODE } from './march/crown-flag';


export function updateHud(ctx: GameContext) {
  if (!ctx.boot.hudEl) return;
  const where = ctx.world.level.keyAt(ctx.player.player.pos[0], ctx.player.player.pos[2]);
  const S = ctx.weapon.slotState;
  const pistol = S.live === 'pistol' && ctx.weapon.pistol?.state();
  const mg = S.live === 'machinegun' && ctx.weapon.machinegun?.state();
  const pump = S.live === 'pump' ? ctx.weapon.pump?.state() : null;
  const mode = currentRound(ctx.weapon);
  const labels: Record<RoundMode, string> = {
    standard: pistol || mg ? 'Round' : 'Pellets', slug: 'Slug', splash: 'Splash',
  };
  const ammoHint = mode && S.phase === 'up'
    ? ` · ${labels[mode].toUpperCase()} (E = ${labels[nextRound(mode, CROWN_MODE !== 'off')].toLowerCase()})`
    : '';
  const slot = S.phase !== 'up'
    ? `switching ${S.target}`
    : pistol
      ? `1 PISTOL · ${pistol.reload ? 'RELOADING' : pistol.loaded + '/' + PISTOL_CAPACITY} · R reload`
    : mg
      ? `0 MACHINE GUN · ${mg.rpm} RPM · ${mg.reload ? 'RELOADING' : mg.loaded + '/' + MG_CAPACITY} · R reload`
    : pump
      ? `2 PUMP · ${pump.loaded}/${TUBE} · ${pump.phase} (R reload)`
    : S.live === 'flail'
      ? `1 FLAIL ${ctx.weapon.flail?.phase() ?? ''}`.trimEnd()
      : S.live === 'dynamite'
        ? `3 DYNAMITE ${ctx.vfx.cook.phase === 'cooking'
          ? `${(ctx.dynamite.charge * 100).toFixed(0)}% LIT`
          : `${ctx.bake.liveBundles.length} out`}`
        : S.live === 'launcher'
          ? '4 LAUNCHER · FPV PROTOTYPE (R reload)'
          : S.live === 'flare'
            ? '5 FLARE'
            : S.live === 'rod'
              ? '6 ROD (hold + sweep to cut)'
              : S.live === 'axe'
                ? '7 AXE (click to chop)'
                : S.live === 'melter'
                  ? '8 MELTER (click to melt)'
                  : S.live === 'chainsaw'
                    ? '9 CHAINSAW (hold to cut)'
                    : '2 GRAPESHOT';
  ctx.boot.hudEl.textContent =
    `${ctx.boot.frameEma.toFixed(1)} ms · bodies ${bodiesOnScreen(ctx)}/${ctx.world.actors.length}` +
    ` · ${where} · probe ${ctx.probes.weight.toFixed(2)}` +
    ` · [${slot}]` +
    (ctx.vfx.burning.registry.size > 0 ? ` · burning ${ctx.vfx.burning.activeCount()}` : '') +
    (ctx.weapon.slotState.live === 'shotgun'
      ? ctx.weapon.infiniteAmmo ? ' · shells ∞' : ` · shells ${ctx.weapon.shells}/${MAGAZINE_CAPACITY}`
      : '') +
    ammoHint +
    (ctx.render.sdfLayer.halfRate
      ? ` · HALF30 ${ctx.render.sdfLayer.halfRateMode === 1 ? 'reproj' : 'hold'}`
      : '') +
    (ctx.player.freeAimOn ? ' · FREE-AIM (G)' : ' · mouselook (G)') +
    // The wound-zone step multiplier, so a setWoundStep() flip is visible
    // (owner: "hard to tell"). 0 = the shipped constant.
    ` · wstep ${(() => { const z = ctx.world.actors[0]?.view.uniforms.perfCfg.value.z ?? 0; return z > 0 ? z.toFixed(2) : `${WOUND_STEP_MUL} (ship)`; })()}` +
    (ctx.render.adaptiveEnabled ? ` · ADAPTIVE r${ctx.render.adaptiveState.rung}` : '') +
    (ctx.render.sdfLayer.temporalStart.on ? ' · TSTART' : '') +
    (ctx.weapon.reloadSpeed !== 1 ? ` · RELOAD x${ctx.weapon.reloadSpeed} (T)` : '') +
    (ctx.boot.hud.lockHint ? ' · click to lock' : '') +
    (ctx.demo.wanderFrozen ? ' · FROZEN' : '');
}
