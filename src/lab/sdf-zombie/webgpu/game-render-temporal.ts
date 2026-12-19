// src/lab/sdf-zombie/webgpu/game-render-temporal.ts
//
// Configure motion reprojection, field interlacing and temporal accumulation.

import { parseFloatParam, parseIntParam } from './boot-params';
import { TEMPORAL_ACCUM_DEFAULT_SCALE } from './temporal-accum';
import { applySdfScale } from './game-render-controls';
import type { GameContext } from './game-context';

export function setupTemporalRendering(ctx: GameContext): void {
  // TEMPORAL REPROJECTION START (plan 2026-09-10). SHIPS ON (owner,
  // 2026-09-10, after the own-body gate): march pass p50 14.9 -> 11.3 ms
  // on the room-4 bench (walk 11.0 -> 7.0, gib 18.0 -> 13.8), no visible
  // artefacts. ?tstart=0 pins the bit-identical march;
  // __sdfGame.setTemporalStart(on, margin, slope) flips it live.
  ctx.render.sdfLayer.setTemporalStart(new URLSearchParams(location.search).get('tstart') !== '0');
  // INTERLACED FIELDS ON (2026-09-09), replacing half-rate. Half-rate held
  // and reprojected the whole marched frame, which desynced from the
  // full-rate skeleton meshes whenever the player moved — reprojected flesh
  // against exactly-rendered polygons. Fields march half the SCANLINES at the
  // CURRENT camera every frame, so that error class does not exist, and the
  // comb IS the intended look.
  //
  // 'bodies' (owner, 2026-09-09): flesh and skeleton field TOGETHER — so the
  // characters carry the interlace and no flesh/bone row disagreement is
  // possible — while the level and the viewmodel stay crisp. 'frame' also
  // removes the disagreement but combs the gun and hands with everything
  // else; 'sdf' is cheapest but is the style that HAS the disagreement.
  //
  // Comb 0.6, not 1: full hold was judged too strong in play. 1 holds the
  // stale field verbatim, 0 interpolates it away entirely.
  // __sdfGame.setFieldStyle('off'|'sdf'|'bodies'|'frame') and setFieldComb(x).
  // DEFAULT IS 'bodies' (owner, 2026-09-09). It was reverted to 'frame' for
  // a day while its see-through rendering was diagnosed: two mechanical
  // defects in the mesh pass (autoClear undoing the coverage clear, and a
  // 1x1 depth allocation on the retained mesh field), both fixed in 9f205aaa
  // and pinned by tests. Resolution and history:
  // docs/dev-notes/2026-09-09-perf-spikes/bodies-style-handoff.md
  ctx.render.sdfLayer.setFieldStyle('bodies');
  ctx.render.sdfLayer.setFieldComb(0.6);
  // DEEPER INTERLACE FIELDS (plan 2026-09-10, steps 1-2). `?fields=N` selects the
  // divisor: 2 is the shipped half-height field, 3 and 4 march a third or a
  // quarter of the rows. The owner gate on h/3 and h/4 is an ON-SCREEN look call —
  // the comb changes period from 2 rows to 3-4 — and the arithmetic here is not
  // that decision.
  //
  // Absent is NOT zero — the boot-param rule: this reads the RAW string, so a
  // missing parameter leaves the shipped 2 alone rather than pinning a divisor
  // nobody asked for. A bad value degrades to 2, and the shader clamps again.
  //
  // There was briefly a `?fieldsdemo=1` gate here, active while a phantom WGSL
  // input (fixed in 43779459) made the flesh vanish at every divisor INCLUDING the
  // default. The gate is GONE: keeping it would ship a parameter that silently
  // does nothing, which is a trap for the next reader. `?fields=N` now does
  // exactly what it says.
  ctx.boot.fieldsBoot = parseIntParam(new URLSearchParams(location.search).get('fields'), { min: 2, max: 8 });
  if (ctx.boot.fieldsBoot !== null) ctx.render.sdfLayer.setFieldCount(ctx.boot.fieldsBoot);

  // ORDER MATTERS AND THIS IS THE LAST WORD ON THE WEAVE. The block above sets
  // fieldStyle 'bodies' (and `?fields`), so an accumulation switch applied BEFORE
  // it would be silently overwritten and the owner would still see the interlace
  // with `?accum=1` — which is exactly what happened on the first look (2026-09-10).
  // Accumulation REPLACES the weave, so it has to speak after it.
  // TEMPORAL ACCUMULATION (2026-09-10, plan docs/superpowers/plans/2026-09-10-temporal-accumulation.md).
  // A half-scale march is worth ~8 ms of a 16.6 ms frame but is "too pixelated and
  // aliased" on its own; this reconstructs it from a jittered, camera-reprojected
  // history. `?accum=1` turns it on AND drops the march to the default scale,
  // because accumulating at full scale is pointless; `?accumscale=` and
  // `?accumalpha=` override. Turning it on turns the field weave OFF (mutually
  // exclusive — accumulation replaces the weave, it does not join it).
  {
    const accumRaw = new URLSearchParams(location.search).get('accum');
    if (accumRaw !== null && accumRaw !== '0') {
      const accumSearch = new URLSearchParams(location.search);
      // DEFAULT THE SCALE, don't just allow it: accumulating at full scale is a
      // temporal AA with none of the perf win, so `?accum=1` on its own would be a
      // switch that looks like it does nothing. `?accumscale=` overrides.
      const scale = parseFloatParam(accumSearch.get('accumscale'), { min: 0.2, max: 1 })
        ?? TEMPORAL_ACCUM_DEFAULT_SCALE;
      // THE GAME'S OWN STATE IS THE SOURCE OF TRUTH, not the layer's. Writing
      // sdfLayer.setScale() directly leaves the game's `sdfScale` at 1.0, and
      // anything that re-applies it (a resize, the adaptive path, a later seam)
      // silently undoes this — which is exactly what a state read showed:
      // ?accumscale=0.35 booted with the layer at 1.0 (2026-09-10). Same two
      // lines the setSdfScale seam uses.
      ctx.render.sdfScale = Math.min(1, Math.max(0.2, scale));
      ctx.render.sdfLayer.setScale(ctx.render.sdfScale);
      ctx.boot.deferredApi?.setScale(ctx.render.sdfScale);
      const alpha = parseFloatParam(accumSearch.get('accumalpha'), { min: 0.01, max: 1 });
      ctx.render.sdfLayer.setTemporalAccum(true, alpha ?? undefined);
      // `?accumchecker=1` (ACCUM-UPSCALE-STACK-PLAN.md step 1): checker reconstruction onto the 2x-march grid.
      if (accumSearch.get('accumchecker') === '1') {
        // `?accumsplit=<m>` (owner idea 2026-09-23): bodies nearer than m through the quarter-scale
        // checker, farther ones marched at half scale for real. Default 3 m.
        const split = parseFloatParam(accumSearch.get('accumsplit'), { min: 0, max: 100 }) ?? 3;
        // `?accumedge=1` (checker edge experiment 2026-09-23): silhouettes from the near-miss distances.
        ctx.render.sdfLayer.setTemporalAccumCfg({ checker: true, splitM: split, edge: accumSearch.get('accumedge') === '1' });
        // Bodies built later read the halved pixelConeK at creation; refresh any that already exist.
        if (ctx.world.actors) applySdfScale(ctx, ctx.render.sdfScale);
      }
    }
  }
}
