// src/lab/sdf-zombie/webgpu/game-probe-gather-setup.ts
//
// Set up the dynamic probe gather, flash and tracer budgets, and lighting diagnostics.

import { boolParam, parseFloatParam, parseIntParam } from './boot-params';
import { boneInstanceArrays } from './bone-instancer';
import { PROBE_MAX_BONE_INSTANCES } from '../probe-dynamic';
import type { GameContext } from './game-context';

export function setupProbeGather(ctx: GameContext): void {
  // GPU PROBE GATHER (P3/P4 dynamic layer). Declared here, ahead of the draw
  // callback, so the frame can test it without a temporal dead zone; created
  // next to the room probes once the level exists. ?probedyn=0 zeroes both
  // gains — the storage read is skipped and the march is bit-identical.
  ctx.probes.gather = null;
  // TRACERS as gathered lights: the pellet lists are declared AFTER this draw
  // callback and after an await (the gun GLTF load), so a frame CAN render in
  // between — the same boot race the `cullCounts` comment describes. The
  // gather reads this provider, never the consts directly; it is assigned
  // right after `soldierPellets` exists.
  ctx.lighting.liveTracers = null;
  ctx.probes.dynParam = new URLSearchParams(location.search).get('probedyn');
  ctx.probes.dynGain = ctx.probes.dynParam === '0' || ctx.probes.dynParam === 'off' ? 0 : 0.15;
  ctx.probes.visStrength = ctx.probes.dynParam === '0' || ctx.probes.dynParam === 'off' ? 0 : 1;
  // ?proberate=1 restores every-frame gathers (see probeGatherRate above).
  // ALL THREE of these go through parseIntParam now: it reads the RAW string, so
  // an absent parameter yields null (the shipped default) rather than 0. Doing
  // it by hand is what shipped the zeroed-dynamic-layer regression — see
  // boot-params.ts for the whole story and boot-params.test.ts for the gate.
  ctx.boot.search = new URLSearchParams(location.search);
  ctx.probes.gatherRateBoot = parseIntParam(ctx.boot.search.get('proberate'), { min: 1, max: 4 });
  // PROBE-GATHER COST SPLIT (2026-09-10). Two diagnostic seams that divide the
  // gather's cost into its primary-ray part and its per-light shadow part,
  // which is the split that decides whether widening the dispatch or replacing
  // the per-light sweep pays more. Both are WRONG FRAMES ON PURPOSE:
  //
  //   ?dynrays=0  -> nRays 0, so no ray work at all. What is left is the
  //                  dispatch, the per-probe setup and the blend.
  //   ?dynlights=0 -> the light list is empty, so the per-light loop never
  //                  runs and kdShadowed is never called. Primary rays only.
  //
  //   primary = lights0 - rays0        shadow = shipped - lights0
  //
  // Before these, the "shadow is ~50-70% of the work" figure was an op-count
  // MODEL, not a measurement (see the probe-gather-cost note).
  // min 0 is correct here and is exactly what made the old hand-rolled guard
  // unsafe: 0 is a real mode, so ABSENT must be detected before coercion.
  ctx.probes.raysBoot = parseIntParam(ctx.boot.search.get('dynrays'), { min: 0, max: 64 });
  ctx.probes.lightsBoot = parseIntParam(ctx.boot.search.get('dynlights'), { min: 0, max: 1024 });
  // VISUAL-ACTOR CULL boot switch (?visualcull, visual-actor-cull plan task
  // 2). ABSENT means the shipped ON; `?visualcull=0` is the off switch that
  // restores the pre-cull behaviour exactly. boolParam, because absence is
  // not 0 — the Number(null)===0 trap again.
  ctx.render.visualCullEnabled = boolParam(ctx.boot.search.get('visualcull'), true);
  // THE AFTERGLOW RATES, as verification seams (R1, 2026-09-10). `blend` is the
  // weight of the NEW estimate against last frame's record and `fall` the rate at
  // which a record decays when the estimate drops, so the shipped pair (0.6 rise,
  // 0.12 fall) makes the layer a function of its own HISTORY as well as of this
  // frame: two runs that dispatched a different number of frames before the read
  // differ for a reason that has nothing to do with the gather's maths, which is
  // exactly what made every cross-boot A/B of the gather unreadable (measured
  // 2026-09-10: two boots of ONE build disagreed at every ray count).
  //
  //   ?dynblend=1&dynfall=1 -> the record IS this frame's estimate, exactly
  //                   (mix(prev, new, 1) is new), with no decay behind it, so the
  //                   dynamic layer becomes a PURE FUNCTION of the frame's inputs
  //                   and two runs at the same state must agree byte for byte —
  //                   the only configuration in which a reduction race or a
  //                   mis-reduced probe is measurable at all. BOTH are needed:
  //                   blend 1 alone still carries history, because the rate is
  //                   `lumNew > lumPrev ? blend : fall`.
  //
  // They are WRONG FRAMES ON PURPOSE (no afterglow) and default to the shipped
  // 0.6 / 0.12, so an unparameterised page is bit-identical to before.
  ctx.probes.blendBoot = parseFloatParam(ctx.boot.search.get('dynblend'), { min: 0, max: 1 });
  ctx.probes.fallBoot = parseFloatParam(ctx.boot.search.get('dynfall'), { min: 0, max: 1 });
  // FLASH BOOST. The muzzle light's envelope has already fallen to ~a third
  // of peak by the frame the gather packs it (one frame of lag), and it
  // lives 0.14 s; at 1x the bounce was a quarter of the key on a body next
  // to the muzzle. Flash sources only — the beam stays physical.
  ctx.probes.flashBoost = 4;
  // TRACER LIGHTS. Raw intensity per pellet in the gathered light list, the
  // same units as the flash entries. ?tracerlight=0 (or off) zeroes it: the
  // pure rule returns [] and the frame packs no tracer light (bit-identical).
  //
  // MEASURED, RAISED TO 6, AND TURNED BACK DOWN TO 2 — all on 2026-09-10, and
  // the history is the useful part. The effect had never been priced against the
  // 8-bit canvas; a volley frozen mid-flight down room 1's lane showed that at
  // gain 2 it lifts the whole frame by about one 8-bit level (1,796 pixels past
  // a 2-level threshold, max delta 29) and at 6 it changes 369,088 pixels
  // (76.9%, max 68) — so 6 was shipped on that measurement. The owner then
  // reported seeing no difference in play, and the reasons are both recorded in
  // docs/dev-notes/2026-09-10-tracer-light-visibility/:
  //   1. the rig freezes the volley, which is the STEADY STATE — in play the
  //      light moves and the afterglow ramps over ~4 frames, so the in-play
  //      effect is smaller than the 76.9% figure;
  //   2. IN THE ROOM YOU ARE SHOOTING FROM IT BARELY MATTERS ANYWAY, because the
  //      muzzle flash is already lighting that room at that instant. The tracer
  //      light is a small second light in a room that just got a big one.
  // It is back at 2 for those two reasons, NOT because the plumbing is wrong:
  // the light reaches the probes and the layer's response is exactly linear in
  // the gain (0.5338 per gain unit per 2 tracers). WHERE IT WOULD EARN ITS KEEP
  // is a room you are NOT in — see the multi-room sketch — because there is no
  // competing muzzle flash there.
  ctx.lighting.tracerLightParam = new URLSearchParams(location.search).get('tracerlight');
  ctx.lighting.tracerLightGain = ctx.lighting.tracerLightParam === '0' || ctx.lighting.tracerLightParam === 'off' ? 0 : 2.0;
  // TRACER SLOT CAP: how many tracers can be gathered at once. 2, where it
  // started — it was raised to 4 alongside the gain on 2026-09-10 and reverted
  // with it, for the same two reasons (see the gain above). It IS the bigger of
  // the two levers on the numbers: at gain 2, 2 slots -> 8 took visibly-changed
  // pixels from 1,796 to 207,929 — so if tracer lights are ever wanted for their
  // own sake (i.e. once they can land in a room with no muzzle flash in it),
  // turn THIS one first.
  //
  // The old rationale here was cost — "8 tracers quadrupled it during
  // firefights (p95 6 -> 27 ms)". THAT IS OBSOLETE: it priced the pre-R1 gather
  // (4.00 ms). After R1 (0.18 ms) a packed-light-count sweep across 1/2/4 lights
  // and 16/32/64 rays put every configuration between 0.14 and 0.39 ms, i.e.
  // inside the instrument's own resolution, so the cap is no longer a cost knob.
  //
  // ?tracerlightslots=N (0 = off) and __sdfGame.setTracerLightSlots(n) override.
  //
  // (This default was once silently 0 rather than 2 — the `Number(null) === 0`
  // class that blacked out the dynamic layer. `parseIntParam` reads the RAW
  // string, and boot-params.ts + boot-params.test.ts carry the whole story.)
  ctx.lighting.tracerLightSlots = parseIntParam(
    new URLSearchParams(location.search).get('tracerlightslots'), { min: 0, max: 8 },
  ) ?? 2;
  // DIRECT flash on bodies (march slot bodyFlash): intensity multiplier on
  // the flash lights before the shader's I*cos/d^2. 0 = off, bit-identical.
  ctx.lighting.bodyFlashGain = 0.06;
  /** Seconds since the last shot; >= FLASH.windowSec means no flash.
   *
   *  DECLARED HERE, not beside the weapon state it belongs to (it used to sit
   *  ~2400 lines below, next to `gunReady`): the render callback set by
   *  `handle.setDrawFn` reads it — `flashEnvelope(flashAge)` in the legacy
   *  lighting branch, and `playerFlashLightIntensity()` in game-render-forward-lights — and the
   *  loop is already armed while boot is still awaiting the upscale model, so
   *  the later declaration threw `Cannot access 'flashAge' before
   *  initialization` on every frame until boot passed it. */
  ctx.weapon.flashAge = Infinity;
  ctx.probes.frame = 0;
  ctx.probes.gatherErrors = 0;
  // GATHER AMORTIZATION (spike hunt, 2026-09-10): the dynamic gather is a
  // FIXED ~5.7 ms compute every frame — the largest standing per-frame GPU
  // cost the lighting batch added — and during fire bursts its measured
  // time balloons to ~27 ms under submission congestion. The kernel already
  // blends across dispatches (blend 0.6 rise, 0.12 fall), so dispatching
  // every OTHER frame halves that cost for a one-frame lag on indirect
  // radiance the layer smooths anyway. 1 = every frame (the old behaviour;
  // setProbeGatherRate / ?proberate flip it live).
  ctx.probes.optimized = ctx.boot.search.get('probeopt') !== '0';
  ctx.probes.gatherRate = 2;
  if (ctx.probes.gatherRateBoot !== null) ctx.probes.gatherRate = ctx.probes.gatherRateBoot;
  ctx.probes.gatherTick = 0;
  ctx.probes.pendingGather = null;
  // The gather's capsule source: this room's actors' posed bones, packed
  // with the bone instancer's OWN packer into a private array. Not the
  // instancer's array — that is only filled in bone-mesh mode, and in the
  // shipped mode (bones marched in the field) its count is zero.
  ctx.probes.capsuleArrays = boneInstanceArrays(PROBE_MAX_BONE_INSTANCES);
  ctx.probes.gateLogs = 0;
  ctx.probes.lastGates = null;
  ctx.probes.lastCapsules = 0;
  ctx.probes.lastLights = 0;
}
