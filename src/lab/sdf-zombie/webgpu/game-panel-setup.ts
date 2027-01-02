// src/lab/sdf-zombie/webgpu/game-panel-setup.ts
//
// Wire the live tuning panels and start loading the selected gib assets.

import { setLightListOn } from './game-light-list';
import { createDynamitePanel, type DynamiteTuningValues } from './dynamite-panel';
import { createBulletTimePanel } from './bullet-time-panel';
import { setupCameraPanel } from './game-camera-look';
import { createVhsPanel } from './vhs-panel';
import { createLightLayersPanel } from './light-layers-panel';
import { layerOn, onLayerChange } from './light-layers';
import { CONTRAST_DEFAULT } from './post-contrast.wgsl';
import { skinDetailFor } from './march/body/blocks/light/skin-detail-proto';
import { createWoundPanel } from './wound-panel';
import { applyDynamiteTuning, dynamiteTuningValues } from './game-dynamite-tuning';
import { ensureGibAssets, gibAssetArmed } from './game-gib-spawn';
import { laySpriteBench } from './game-render-controls';
import { spawnGoreShowcase } from './game-chunk-bake';
import { ensureCarvedLibrary } from './game-gib-spawn';
import { ensureGibAtlas } from './game-gib-spawn';
import { applyWoundTuning } from './game-wound-tuning';
import type { GameContext } from './game-context';

export function setupPanels(ctx: GameContext, mark: (name: string) => void): void {
  // Wound tuning panel (wound pass r2 task 8). One key table (WOUND_KEYS)
  // drives the sliders, the setter and the COPY text, so the panel cannot
  // emit a key the seam ignores — that drift shipped twice before (setBeam,
  // then the goo panel) and both times the tuning LOOKED applied and was
  // not. The four ramp keys are live uniform writes; boneRatio rebuilds the
  // cast (see rebuildCast — bones are derived at build time and there is no
  // live repack), which is why it commits on release instead of per tick.
  // Wounds read best with actual wounds on screen: aim + fire, then sweep.
  ctx.panels.woundPanel = createWoundPanel({
    get: () => ({ ...ctx.vfx.woundTuning }),
    set: (key, v) => applyWoundTuning(ctx, { [key]: v }),
    presets: [
      { label: 'shipped', values: { ...ctx.vfx.woundTuning } },
      {
        // A "what the ramp can do" reference: knees pulled deep. For seeing
        // the fat/muscle bands at a glance, not a look.
        label: 'raw',
        values: { woundDepthAmp: 1, fatDepth: 0.008, muscleDepth: 0.03 },
      },
    ],
  });
  // `?goreparts=1` lays the gore-part bench out in front of the spawn (see
  // spawnGoreShowcase). It needs a live actor for the palette, so it runs here
  // rather than at the top of boot, and it is idempotent: the seam re-lays it
  // wherever the player is standing.
  if (ctx.vfx.goreShowcaseOn) {
    const n = spawnGoreShowcase(ctx);
    console.log(`[gore-parts] showcase: ${n} parts in front of the spawn`);
  }
  // `?gibparts=sprite` (or `?gibsprites=1`) lays the SPRITE bench instead — the
  // reference look, for judging the approach.
  ctx.gibs.partsMode = ctx.boot.search.get('gibparts');
  if (ctx.gibs.partsMode === 'sprite' || ctx.gibs.partsMode === 'sheet' || ctx.boot.search.get('gibsprites') === '1') {
    void ensureGibAtlas(ctx, ctx.gibs.partsMode === 'sheet' ? 'sheet' : 'placeholder').then(() => {
      const n = laySpriteBench(ctx);
      console.log(`[gib-sprites] bench: ${n} billboards in front of the spawn`);
    });
  }
  // `?gibrender=sprite` needs the GENERATED sheet loaded BEFORE the first
  // detonation, because a blast is synchronous and cannot await a fetch. This is
  // the only preload in the path; a player who detonates before it resolves gets
  // marched pieces for that one blast (and a warning), never a body with no gore.
  // `?gibrender=carve` builds the archetype library at BOOT, not on the first
  // blast: the carve is ~2 s of CPU (18 pieces x surface nets), and paying that
  // inside a detonation would be a two-second freeze at the worst possible
  // moment. Once built it is reused for every zombie in the session.
  if (ctx.gibs.renderMode === 'carve') {
    // The ONLY boot-time carve trigger. Under the shipped default URL (no
    // ?gibrender=) this branch does not run: measured 2026-09-16, the default
    // mode is 'march' and the historical carve build cost is NOT boot cost.
    mark('carve-boot-scheduled');
    setTimeout(() => { mark('carve-build-start'); ensureCarvedLibrary(ctx); mark('carve-build-end'); }, 0);
  }
  if (ctx.gibs.renderMode === 'sprite') {
    void ensureGibAtlas(ctx, 'sheet').then((n) => {
      console.log(`[gib-sprites] blast render mode: sprite, ${n} frames, `
        + `live cap ${ctx.gibs.spriteLiveCap}, rest cap ${ctx.gibs.spriteRestCap}, size x${ctx.gibs.spriteSizeScale}`);
    });
  }
  // `?gibrender=assets` (task 2) preloads the committed offline sets at boot, so
  // the first detonation has meshes to deform. It is a fetch + decode, not an
  // extraction, so unlike carve it costs no surface nets; a body gibbed before
  // it resolves still gets marched pieces (counted), never no gore.
  if (ctx.gibs.renderMode === 'assets') {
    mark('gib-assets-boot-scheduled');
    void ensureGibAssets(ctx).then(() => {
      mark('gib-assets-boot-ready');
      console.log(`[gib-assets] blast render mode: assets, armed=${gibAssetArmed(ctx)}`);
    });
  }

  // The shared shells start hidden. Esc → Debug opens them individually and H toggles the floating set.
  ctx.panels.dynamitePanel = createDynamitePanel({
    get: (...a) => dynamiteTuningValues(ctx, ...a),
    set: (key, v) => applyDynamiteTuning(ctx, { [key]: v } as Partial<DynamiteTuningValues>),
    presets: [
      { label: 'optical wave', values: { blastdistort: 1, bdstrength: 2 } },
      { label: 'split', values: { mode: 2, bones: 2, maxchunks: 64, tearSec: 0.1 } },
      { label: 'tubes (old)', values: { mode: 0, bones: 0, maxchunks: 24 } },
      { label: 'plume', values: { plume: 1, capflat: 0.55, ringreach: 1.4 } },
      { label: 'ball (old)', values: { plume: 0 } },
    ],
  });

  // VHS tuning panel. The rows are derived from VHS_TERM_RANGES and every
  // emitted call is keyed by a `keyof VhsTerms`, so unlike the setBeam bug the
  // COPY text cannot name a key the setter ignores.
  ctx.panels.vhsPanel = createVhsPanel({
    setVhs: (preset) => { ctx.render.postAa.setVhs(preset); return ctx.render.postAa.vhs; },
    setVhsTerm: (name, value) => ctx.render.postAa.setVhsTerm(name, value),
    get vhs() { return ctx.render.postAa.vhs; },
    get vhsTerms() { return ctx.render.postAa.vhsTerms; },
  });
  setupCameraPanel(ctx);
  // LIGHT LAYERS (light-layers.ts): the body-lighting switches since the melee branch, all off by
  // default. Most are read where they apply each frame; these three hold state and are pushed here.
  onLayerChange((key) => {
    if (key === 'list') setLightListOn(layerOn('list'));
    if (key === 'sCurve') ctx.render.postAa.setContrast(layerOn('sCurve') ? CONTRAST_DEFAULT : 0);
    if (key === 'skinDetail') for (const a of ctx.world.actors) a.view.setSkinDetail?.(layerOn('skinDetail') ? skinDetailFor(a.profileName()) : 0);
  });
  ctx.panels.lightLayersPanel = createLightLayersPanel();
  ctx.panels.bulletTimePanel = createBulletTimePanel();
}
