// src/lab/sdf-zombie/webgpu/game-render-forward.ts
//
// Cull the level and actors, sync crowd batches and render the forward SDF pass and effects.

import * as THREE from 'three/webgpu';
import type { GameContext } from './game-context';
import { TILE_SIZE_PX } from './tile-cull';
import { updateZoneCull } from './game-zone-cull';
import { freezeLevelMatrices } from './game-level-batch';
import { lightListOn, torchLane } from './game-light-list';
import { applySelfShadow, applyWindowKey, releaseWindowKey } from './game-dynamic-light';
import { withHidden } from './warm-background';
import { listLook } from './light-list';
import { copyUniformValues } from './game-render-controls';
import { applyEarlyzRenderOrder, degradeFailedEarlyzFronts } from './earlyz/earlyz-boot';
import { syncKitVisibility, updateVisibleActors } from './game-render-controls';
import { nearestCrowdBody } from './game-crowd-queries';
import { corpseMeshes } from './corpse-mesh-state';

export function drawForward(ctx: GameContext, chunkObjects: () => THREE.Object3D[], beforeDraw?: () => void, detail = false): void {
  const { scene, camera } = ctx.boot.handle;
  // Front-to-back per-body passes (perf round 2 task 5): register this
  // frame's bodies and chunks. With the gate off the lists are not walked.
  // LEGACY ONLY — the deferred mode's SDF producer pass is fed by the
  // router, not by sdf-layer's body list.
  // The camera's portal flood (game-zone-cull.ts): level meshes in sectors it cannot see leave the render, and
  // the march cull below skips the sight rays of bodies in none of its sectors.
  updateZoneCull(ctx);
  // Pickup batches (game-level-batch.ts) read this frame's flood: the shown pickups' rows packed for one draw an item.
  ctx.world.loop?.batches?.update();
  freezeLevelMatrices(ctx);   // sector levels: static level transforms composed once (`?batch=0` off)
  updateVisibleActors(ctx);
  syncKitVisibility(ctx);
  // CROWD STAGE A: one sync per type per frame, after every attached view
  // has written its record AND after updateVisibleActors(), so the visible
  // set passed to sync() is THIS frame's. The per-frame globals (beam,
  // level shadow, dynamic probes, time, probe weight) are copied from the
  // type's source view, which the loop above just updated; tileCfg.x
  // follows the game's tile switch exactly as a per-body view's does.
  //
  // VISIBLE-ONLY PACKING (perf 7e): `?crowd=1` attaches every actor at
  // spawn; without this filter the crowd path packed and binned the whole
  // level every frame and the cost tracked the cast, not the bodies on
  // screen. The per-body path is untouched — it already draws only
  // visibleActors.
  const crowdMarch = ctx.crowd.on && ctx.boot.warmBackground.crowdPath() === 'crowd';
  corpseMeshes.check?.(); // a body that moved or was hit goes back to marching in this very frame
  if (ctx.crowd.on && ctx.crowd.types.size > 0) {
    const csize = ctx.render.sdfLayer.targetSize;
    const grid = {
      tilesX: Math.ceil(Math.max(1, csize.width) / TILE_SIZE_PX),
      tilesY: Math.ceil(Math.max(1, csize.height) / TILE_SIZE_PX),
      tilePx: TILE_SIZE_PX,
    };
    // EARLY-Z: a front pipeline three marked errored (first draw with no precompile, ?warm=0, or a
    // late failure) is switched off BEFORE this frame's sync, so the same frame already routes
    // that type's bodies through the back batch.
    if (ctx.crowd.earlyz.on) degradeFailedEarlyzFronts(ctx.crowd.types, ctx.crowd.earlyz);
    const crowdTiming = ctx.telemetry.telemetry.begin();
    ctx.crowd.tileStream?.beginFrame();
    // The level-shadow depth texture the type rebinds (same expression the
    // per-body loop's `map` uses; `flashlight.levelShadow.shadow.map` is
    // unchanged between there and here — nothing renders in between).
    const levelShadowMap = ctx.lighting.flashlight.levelShadow.shadow.map?.depthTexture ?? null;
    const vis = new Set<number>();
    for (const t of ctx.crowd.types.values()) {
      const src = ctx.crowd.sourceView.get(t);
      const copyTiming = ctx.telemetry.telemetry.begin();
      if (src) copyUniformValues(ctx, t.uniforms, src.uniforms);
      // The crowd shares one key per type (character, room): key it for the type's body nearest the
      // player (the one you are looking at), not whichever body seeded the type (owner, 2026-09-26).
      // With the shared list on (task 10) every member carries its own picks in its record.
      if (src) {
        // List mode: each member's picks ride its own record; the type only switches the list on
        // (a per-uniform-set value, so set it here too, not only via the copy).
        if (lightListOn() && ctx.world.light?.list) { releaseWindowKey(t.uniforms as never); t.uniforms.lightListCfg.value.x = 1; t.uniforms.lightListCfg.value.z = torchLane(ctx); t.uniforms.lightListCfg.value.w = 1 - listLook().secondary; }
        else {
          t.uniforms.lightListCfg.value.x = 0;
          const near = nearestCrowdBody(ctx, t);
          if (near) applyWindowKey(ctx, t.uniforms as never, near);
        }
        applySelfShadow(t.uniforms);
      }
      ctx.telemetry.telemetry.end('crowd-uniform-copy', copyTiming);
      // CROWD REQUIRES ITS TILE LIST (task 8). The per-body tile playtest
      // (`gameTiles`) gates only the per-body path; the crowd type owns its
      // own ComputeTileBinding and always bins it, so a ship-defaults
      // `setTiles(false)` can no longer pin the crowd march to the slow
      // per-slot cluster walk. tileCfg.x is the entry mode: 1 = tile list.
      t.uniforms.tileCfg.value.x = 1;
      if (levelShadowMap !== null) t.levelShadowTex.value = levelShadowMap;
      vis.clear();
      for (const a of ctx.render.drawnActors) {
        if (a.crowd?.type !== t) continue;
        // A headless baked corpse is drawn by its mesh; its instance must not
        // march too (see soldier-corpse-bake bakedState).
        if (ctx.world.soldierCorpses?.bakedState(a.id) === 'headless' || corpseMeshes.hidden.has(a.id)) continue;
        vis.add(a.crowd.slot);
      }
      // ALWAYS sync, ready or not: sync() is what flushes the shared atlas
      // and record buffer the per-body FALLBACK also reads (the crowd-attached
      // views are built on the crowd sink, so their own march samples this
      // same data — see spawnEnemy). Skipping it while the crowd program
      // compiles would leave the fallback reading the boot-time upload.
      t.sync(camera, grid, vis);
    }
    ctx.telemetry.telemetry.end('crowd-sync', crowdTiming);
    if (ctx.crowd.earlyz.on) applyEarlyzRenderOrder(ctx.crowd.types);
    // DEGRADE, NEVER STALL (defer-compile task). While the crowd program is
    // not ready, keep the type meshes invisible so the boot precompile and
    // the live draw cannot reach them; the actors are drawn instead through
    // their per-body views via setBodies below. `compileAsync`-queued
    // pipelines read NOT READY and three SKIPS them, but a live `getForRender`
    // on an UNCACHED mesh builds the 48 s pipeline SYNCHRONOUSLY — so the
    // exclusion has to be the draw list (and visibility for the boot pass).
    if (!crowdMarch) {
      for (const t of ctx.crowd.types.values()) {
        t.mesh.visible = false; t.depthPreMesh.visible = false;
        if (t.frontMesh) t.frontMesh.visible = false;
      }
    }
    // THE FALLBACK HAS TO SHOW THE PROXIES ITSELF (cold-cache flesh bug,
    // 2026-09-20). Attached views are spawned hidden, and only sdf-layer's
    // front-to-back per-body branch (depth gate ON) re-shows the `setBodies`
    // list; the game ships the gate OFF, where the single-pass march renders
    // the scene by each object's OWN visibility — so every member stayed
    // hidden and drew as bare skull + bones until the crowd program landed
    // (minutes, cold). Membership mirrors the crowd's own `vis` set above, and
    // the proxies are hidden again the frame the crowd path takes over.
    const shown = crowdMarch ? null : new Set(ctx.render.drawnActors);
    for (const a of ctx.world.actors) {
      if (!a.crowd) continue;
      const on = shown !== null && shown.has(a)
        && ctx.world.soldierCorpses?.bakedState(a.id) !== 'headless' && !corpseMeshes.hidden.has(a.id);
      a.view.object.visible = on;
      if (a.view.depthPreObject) a.view.depthPreObject.visible = on;
    }
  }
  corpseMeshes.beforeDraw?.();
  // Crowd stage a: one instanced mesh per type replaces its N hidden
  // per-body proxies; unattached (or crowd-off) actors keep their proxies.
  // Fire/gib profiling (2026-09-14): label the two draw-fn spans that are
  // NOT the per-type sync so the bench can attribute a cpu:draw climb.
  const setBodiesTiming = ctx.telemetry.telemetry.begin();
  ctx.render.sdfLayer.setBodies(
    // EARLY-Z: a type's front-face twin is a body too. sdf-layer hides the `bodies` list for
    // the 'split' chunks-only render and runs one pass per listed body under the depth gate; a
    // front mesh left out of the list stayed visible there and the whole front batch marched
    // again (34-45 ms per live chunk, 2026-10-02 cost run). Flag off keeps the shipped map(),
    // with no per-frame flatMap allocation.
    crowdMarch
      ? ((ctx.crowd.earlyz.on
          ? [...ctx.crowd.types.values()].flatMap(t => (t.frontMesh ? [t.mesh, t.frontMesh] : [t.mesh]))
          : [...ctx.crowd.types.values()].map(t => t.mesh)) as THREE.Object3D[])
          .concat(ctx.render.drawnActors.filter(a => !a.crowd).map(a => a.view.object))
      : ctx.render.drawnActors.map(a => a.view.object),
    // GIBS DEGRADE (defer-compile task): the chunk/gib material is the only
    // user of the chunk program, and a draw before it is ready is the 47.8 s
    // synchronous freeze 87b8f71c exists to prevent. The pieces keep
    // simulating; they are simply not submitted until the program is ready.
    ctx.boot.warmBackground.gibDraw() === 'draw' ? chunkObjects() : []);
  ctx.telemetry.telemetry.end('crowd-set-bodies', setBodiesTiming);
  // Leaving the pieces out of setBodies does not stop them marching: they sit in
  // the scene on SDF_LAYER, so the merged pass draws them anyway, and in `failed`
  // that draw is the synchronous compile. They must be out of the render.
  const renderSdfLayer = () => {
    if (ctx.boot.warmBackground.gibDraw() === 'draw') ctx.render.sdfLayer.render(scene, camera);
    else withHidden(chunkObjects(), () => ctx.render.sdfLayer.render(scene, camera));
  };
  beforeDraw?.();
  const sdfRenderTiming = ctx.telemetry.telemetry.begin();
  if (ctx.goo.enabled && ctx.goo.layer) {
    // Fire/gib profiling: the goo layer's callback IS the SDF submit, so
    // nest so the bench can tell a goo pass from the march submit.
    const gooTiming = ctx.telemetry.telemetry.begin();
    ctx.goo.layer.render(camera, () => {
      const inner = ctx.telemetry.telemetry.begin();
      renderSdfLayer();
      ctx.telemetry.telemetry.end('crowd-sdf-inner', inner);
    });
    ctx.telemetry.telemetry.end('crowd-goo-outer', gooTiming);
  } else {
    const inner = ctx.telemetry.telemetry.begin();
    renderSdfLayer();
    ctx.telemetry.telemetry.end('crowd-sdf-inner', inner);
  }
  ctx.telemetry.telemetry.end('crowd-sdf-render', sdfRenderTiming);
  ctx.telemetry.telemetry.lap('region', 'draw:effects-tail');
  // BURNING BODIES' FLAME CARDS: pose the pool before the effects scene
  // draws. An uncreated pool (nothing has ever ignited) skips this.
  ctx.vfx.burning.updateCards(camera, detail);
  ctx.vfx.characterEffects.render(camera);
}
