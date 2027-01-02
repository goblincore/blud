// src/lab/sdf-zombie/webgpu/game-render-post.ts
//
// Initialize post-processing and the lights shared with the effects layer.

import { createPostAa } from './post-aa';
import { createCharacterEffects } from './character-effects';
import { bootCameraLook } from './game-camera-look';
import { createGameBurning } from './game-burning';
import type { GameContext } from './game-context';

export function setupPostProcessing(ctx: GameContext): void {
  const { camera } = ctx.boot.handle;
  ctx.render.postAa = createPostAa(ctx.boot.handle.renderer);
  // The blast refraction reprojects its live bands from WORLD positions every
  // frame, so it needs the camera's current view-projection. Handing it the
  // persistent camera once is enough — the matrices update in place.
  ctx.render.postAa.setBlastDistortCamera(camera);
  // VHS ships ON at 'blud' (owner, 2026-09-09) — the preset the owner swept in
  // vhs-panel.ts, replacing the club-mutant 'soft' this shipped at first.
  // ?vhs=blud|soft|balanced|chaotic picks another; ?vhs=off disables it, which is
  // also what the parity/bench drivers should pass — the all-off path is
  // untouched only when VHS is null.
  ctx.boot.vhsParam = new URLSearchParams(location.search).get('vhs');
  if (ctx.boot.vhsParam === 'blud' || ctx.boot.vhsParam === 'soft' || ctx.boot.vhsParam === 'balanced'
    || ctx.boot.vhsParam === 'chaotic') {
    ctx.render.postAa.setVhs(ctx.boot.vhsParam);
  } else if (ctx.boot.vhsParam !== 'off' && ctx.boot.vhsParam !== 'null') {
    ctx.render.postAa.setVhs('blud');
  }
  bootCameraLook(ctx);
  ctx.vfx.characterEffects = createCharacterEffects(ctx.boot.handle.renderer);
  // Lazy: allocates nothing until the first ignite (game-burning.ts).
  ctx.vfx.burning = createGameBurning(ctx);
  // THE MESH-SIDE FIRE LIGHTS. Built ONCE here, before the warm-up's drawOnce,
  // so the lit materials compile with the pool present (3 explosion + 4 fire
  // point lights) and the FIRST IGNITE does not re-key the LightsNode — the
  // 180–230 ms recompile stall the explosion pool's comment measured. The lights
  // are permanently visible; updateFireLightPool drives intensity (0 when idle).
  ctx.vfx.burning.createFireLightPool(ctx.world.accentGroup);
}
