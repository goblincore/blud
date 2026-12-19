// src/lab/sdf-zombie/webgpu/game-render-upscale.ts
//
// Select and load the upscaler and apply sharpening for the current graphics settings.

import { parseIntParam } from './boot-params';
import { parseUpscaleConfig, UPSCALE_SCALE } from './upscale/upscale-model';
import { updateUpscaleAbLabel } from './game-render-controls';
import { enableTrainedUpscale } from './game-render-controls';
import type { GameContext } from './game-context';

export async function setupUpscale(ctx: GameContext, accumulating: boolean): Promise<void> {
  // NEURAL UPSCALE STAGE (spec docs/superpowers/specs/2026-09-11-neural-upscale-espcn-design.md).
  // `?upscale=<s8|s16|s32|zero>` enables it with RANDOM weights (a cost/parity
  // probe, not a look) and drops the march to 0.5 — the stage upscales exactly 2x.
  // `?upscalelayout=<sp|dc>`, `?upscaleinputs=<rgb|rgbd>`, `?upscaleseed=<int>`.
  // `?upscale=trained&upscalemodel=<name>` loads a TRAINED export from the dev model
  // store instead (P3, docs/superpowers/plans/2026-09-11-neural-upscale-p3-contracts.md §4);
  // a missing or invalid model leaves the stage off with a console error.
  // Dev-only; absent = the shipped path. The scale goes through the game's own
  // sdfScale state, exactly like the ?accum block above (b9fad129).
  //
  // A/B KEY (P3 spec §5): while an upscale config is active, U cycles
  // native (march 1.0, the field style from before the stage) -> nearest (zero model) -> model.
  // A label bottom-left names the mode. Switching reallocates targets; a hitch is expected.
  ctx.render.upscaleAb = { mode: 'model', config: null, model: null, modelName: null, fieldStyle: ctx.render.sdfLayer.fieldStyle };
  ctx.render.upscaleAbLabel = null;
  // SHIPPED UPSCALERS (owner 2026-09-13, after run 5b — see next-steps note §15):
  //   default: t16-rgb (v3.2) — no normals, no head, the cheapest frame (19 ms vs 19.5–20.4 for s32-rgbd).
  //   high:    the run-5b refine head — medium-band per-body refinement; needs the normal attachments + the
  //            refine pass, so it is a BOOT decision (`?graphics=high`), not a live toggle.
  // (The previous default, s32-rgbd-best.json, stays tracked for history / A-B.)
  const SHIPPED_UPSCALE = {
    default: { url: '/assets/lab/upscale/t16-rgb-v32.json', name: 'ship:t16-rgb-v32', refine: false },
    high:    { url: '/assets/lab/upscale/r5b-s32-rgbn-headr-drop-int2.json', name: 'ship:r5b-s32-rgbn-headr-drop-int2', refine: true },
  } as const;
  /** CAS-style post-sharpen strength shipped with them (UPSCALE_SHARPEN_WGSL, 'cas' mode). */
  const SHIPPED_UPSCALE_SHARPEN = 0.5;
  {
    const upSearch = new URLSearchParams(location.search);
    const upRaw = upSearch.get('upscale');
    if (upRaw === 'trained') {
      const name = upSearch.get('upscalemodel');
      if (!name) {
        console.error('[upscale] ?upscale=trained needs &upscalemodel=<name> — the stage stays off');
      } else {
        try {
          await enableTrainedUpscale(ctx, name, upSearch.get('upscalelayout') ?? undefined, false);
        } catch (err) {
          console.error(`[upscale] trained model ${name} not loaded — the stage stays off: ${String(err)}`);
        }
      }
    } else if (upRaw === null && accumulating && new URLSearchParams(location.search).get('accumchecker') !== '1') {
      // `?accum=1` skips the shipped stage: the two do not stack, and loading it would switch the
      // accumulation straight back off. (Its own branch: falling through would parse model `null`.)
    } else if (upRaw === null) {
      // DEFAULT (owner 2026-09-13): the shipped stage for this graphics level, with CAS sharpen.
      // `?upscale=0` is the native march (the pre-stage picture); the U key still cycles
      // native / nearest / model. NOTE this displaces the 'bodies' field style default: the stage
      // forces fields off (the fields+stage stack was tried and reverted 2026-09-12).
      const ship = SHIPPED_UPSCALE[ctx.boot.graphics];
      try {
        await enableTrainedUpscale(ctx, ship.name, undefined, false, ship.url);
        ctx.render.sdfLayer.upscaleStage?.setSharpen(SHIPPED_UPSCALE_SHARPEN);
      } catch (err) {
        console.error(`[upscale] shipped model not loaded — native march: ${String(err)}`);
      }
    } else if (upRaw !== '0') {
      const cfg = parseUpscaleConfig({
        model: upRaw,
        layout: upSearch.get('upscalelayout') ?? undefined,
        inputs: upSearch.get('upscaleinputs') ?? undefined,
        seed: parseIntParam(upSearch.get('upscaleseed'), { min: 0, max: 2 ** 31 - 1 }) ?? undefined,
        head: upSearch.get('upscalehead') ?? undefined,   // run-4 full-res head on a random config
        headInputs: upSearch.get('upscaleheadinputs') ?? undefined,   // run-5 'detail' | 'detail+refine'
      });
      ctx.render.sdfScale = UPSCALE_SCALE;
      ctx.render.sdfLayer.setScale(ctx.render.sdfScale);
      ctx.boot.deferredApi?.setScale(ctx.render.sdfScale);
      ctx.render.sdfLayer.setUpscale(cfg);
      ctx.render.upscaleAb.config = cfg;
      updateUpscaleAbLabel(ctx);
    }
    // `?upscalesharpen=0..1`: contrast-adaptive sharpen over the stage output (UPSCALE_SHARPEN_WGSL).
    // Live: __sdfGame.setUpscaleSharpen(x).
    const sharpenRaw = upSearch.get('upscalesharpen');
    if (sharpenRaw !== null && ctx.render.sdfLayer.upscaleStage) ctx.render.sdfLayer.upscaleStage.setSharpen(Number(sharpenRaw));
    else if (upRaw === 'trained' && ctx.render.sdfLayer.upscaleStage) ctx.render.sdfLayer.upscaleStage.setSharpen(SHIPPED_UPSCALE_SHARPEN);
    const sharpenMode = upSearch.get('upscalesharpenmode');
    if (sharpenMode === 'unsharp' && ctx.render.sdfLayer.upscaleStage) ctx.render.sdfLayer.upscaleStage.setSharpenMode('unsharp');
  }
}
