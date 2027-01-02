// src/lab/sdf-zombie/webgpu/game-camera-look.ts
//
// The game's side of the old-camera filter: `?camera=`, the panel, and the two keys that flip looks while playing.

import { calmTerms, nextCameraLook, parseCameraLook } from '../camera-look';
import { createCameraPanel } from './camera-panel';
import type { GameContext } from './game-context';
import { reducedFlashes } from './lamp-moods';

/** `?camera=` at boot (a look, or artefacts: `lag,comb:0.5`). Off without it. */
export function bootCameraLook(ctx: GameContext): void {
  const search = new URLSearchParams(location.search);
  const { postAa } = ctx.render;
  postAa.setCameraView(ctx.boot.handle.camera);
  if (reducedFlashes(search)) postAa.setCameraCalm(calmTerms);
  if (parseCameraLook(search.get('camera'))) postAa.setCameraLook(search.get('camera'));
}

/** The tape on or off; back on it is the look VHS last had at boot. */
export function setTape(ctx: GameContext, on: boolean): void {
  const preset = ctx.boot.vhsParam;
  const known = preset === 'soft' || preset === 'balanced' || preset === 'chaotic' ? preset : 'blud';
  ctx.render.postAa.setVhs(on ? known : null);
  ctx.panels.vhsPanel?.refresh();
  ctx.panels.cameraPanel?.refresh();
}

export function setupCameraPanel(ctx: GameContext): void {
  const { postAa } = ctx.render;
  ctx.panels.cameraPanel = createCameraPanel({
    setCameraLook: value => postAa.setCameraLook(value),
    setCameraTerm: (name, value) => postAa.setCameraTerm(name, value),
    get cameraLook() { return postAa.cameraLook; },
    get cameraTerms() { return postAa.cameraTerms; },
    setTape: on => setTape(ctx, on),
    get tape() { return postAa.vhs !== null; },
  });
}

/** `.` goes to the next look (off is one of them), `,` puts the tape on or off. */
export function cameraLookKeys(ctx: GameContext, pressed: (code: string) => boolean): void {
  if (pressed('Period')) {
    ctx.render.postAa.setCameraLook(nextCameraLook(ctx.render.postAa.cameraLook));
    ctx.panels.cameraPanel?.refresh();
  }
  if (pressed('Comma')) setTape(ctx, ctx.render.postAa.vhs === null);
}
