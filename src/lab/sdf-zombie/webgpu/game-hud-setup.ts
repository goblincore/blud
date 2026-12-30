// src/lab/sdf-zombie/webgpu/game-hud-setup.ts
//
// Create the HUD, aiming reticles and hit overlay.

import type { GameContext } from './game-context';

export function setupHud(ctx: GameContext): void {
  // HUD: frame time, bodies on screen, probeWeight, where you are.
  // -----------------------------------------------------------------------
  // THE RETICLE. A target graphic rather than a bare dot, per the owner: outer
  // ring, four ticks and a centre pip, drawn as one inline SVG so it stays crisp
  // at any size and costs no asset. It is the aim point in free-aim mode.
  {
    ctx.player.centreDot = document.getElementById('cross');
    if (ctx.player.centreDot) ctx.player.centreDot.hidden = true;
    ctx.player.reticleEl = document.createElement('div');
    ctx.player.reticleEl.setAttribute('style',
      'position:fixed; left:50%; top:50%; width:34px; height:34px; z-index:35;'
      + ' margin:-17px 0 0 -17px; pointer-events:none; display:none;'
      + ' filter:drop-shadow(0 0 2px rgba(0,0,0,0.9));');
    ctx.player.reticleEl.innerHTML =
      '<svg viewBox="0 0 34 34" width="34" height="34" aria-hidden="true">'
      + '<circle cx="17" cy="17" r="10.5" fill="none" stroke="#ffd98a"'
      + ' stroke-width="1.4" opacity="0.85"/>'
      + '<circle cx="17" cy="17" r="1.6" fill="#ffd98a" opacity="0.95"/>'
      + '<g stroke="#ffd98a" stroke-width="1.4" opacity="0.9">'
      + '<line x1="17" y1="1.5" x2="17" y2="6.5"/>'
      + '<line x1="17" y1="27.5" x2="17" y2="32.5"/>'
      + '<line x1="1.5" y1="17" x2="6.5" y2="17"/>'
      + '<line x1="27.5" y1="17" x2="32.5" y2="17"/>'
      + '</g></svg>';
    document.body.appendChild(ctx.player.reticleEl);
    // THE STEERING CURSOR: while strafing, the crosshair (where the gun aims)
    // pulls to centre and the reticle is only a steering stick for the
    // camera. A small, dim ring marks where that stick is; the tick fades it
    // in with the separation and hides it standing still.
    ctx.player.steerEl = document.createElement('div');
    ctx.player.steerEl.setAttribute('style',
      'position:fixed; left:50%; top:50%; width:18px; height:18px; z-index:34;'
      + ' margin:-9px 0 0 -9px; pointer-events:none; display:none;');
    ctx.player.steerEl.innerHTML =
      '<svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true">'
      + '<circle cx="9" cy="9" r="6" fill="none" stroke="#ffd98a" stroke-width="1.2"/>'
      + '</svg>';
    document.body.appendChild(ctx.player.steerEl);
  }
  // THE HIT FLASH: a full-screen red multiply the tick drives from
  // ctx.player.hitFeedback.flash when an enemy blade lands.
  {
    ctx.player.hitFlashEl = document.createElement('div');
    ctx.player.hitFlashEl.setAttribute('style',
      'position:fixed; inset:0; z-index:34; pointer-events:none;'
      + ' background:#8a0000; mix-blend-mode:multiply; opacity:0;');
    document.body.appendChild(ctx.player.hitFlashEl);
  }

  ctx.boot.hudEl = document.getElementById('hud');
  ctx.boot.hud = { lockHint: true };
  ctx.boot.frameEma = 0;
}
