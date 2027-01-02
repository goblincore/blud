// src/lab/sdf-zombie/webgpu/game-render-frame.ts
//
// Install the frame callback and sync camera, actor and skeleton views before either renderer runs.

import * as THREE from 'three/webgpu';
import type { GameContext } from './game-context';
import type { Vec3 } from '../types';
import { flashlightGate } from './game-dynamic-light';
import type { ZombieActor } from './game-actor';
import { setPassLabel } from './gpu-pass-timing';
import { boneExposureOf } from '../cut-wound';
import { GIB_BLUR_LAYER, chunkBoneTubesNeeded } from './gib-motion-blur';
import { meltGroupOf } from '../melt-bones';
import { syncHeldLights } from './viewmodel-lights';
import { createHeldPrewarm } from './held-prewarm';
import { hideViewModelForCaptureDraw } from './game-seams-capture-views';
import { bindSkeletonVolume, buildSkeletonSources } from './game-skeleton-actors';
import { boneExposedActors } from './game-crowd-queries';
import { createForwardLighting } from './game-render-forward-lights';
import { drawForward } from './game-render-forward';
import { levelRelighting } from './level-relighting';
import { levelSkinLayers, usesLevelSkins } from './level-skins';
import { focusProjection, withFocusScissor } from './post-processing/focus';
import { createDreamDraw } from './game-dream';
import { createMaulerShutter } from './mauler-shutter';

export function installGameDraw(
  ctx: GameContext,
  mark: (name: string) => void,
  chunkObjects: () => THREE.Object3D[],
  refreshActorTiles: () => void,
): void {
  const { camera } = ctx.boot.handle;
  const updateForwardLighting = createForwardLighting(ctx);
  const query = new URLSearchParams(location.search);
  const relighting = import.meta.env.DEV && !ctx.boot.deferredMode && usesLevelSkins(query)
    ? levelRelighting(query) : undefined;
  ctx.render.levelRelighting = relighting;
  const studio = import.meta.env.DEV && query.get('dream') === '1';
  let dream = studio ? createDreamDraw(ctx) : null;
  let heldPrewarm: ReturnType<typeof createHeldPrewarm> | undefined;
  const maulerShutter = query.get('maulerShutter') === '0' ? null : createMaulerShutter(ctx);

  ctx.boot.handle.setDrawFn(() => {
    if (!ctx.boot.drawReady) return;
    // REGION LAPS (2026-09-20): tick and draw are partitioned so a recording
    // has no unlabelled CPU. Explicit spans below nest inside these.
    ctx.telemetry.telemetry.lap('region', 'draw:probe-gather-lights');
    // GPU PROBE GATHER dispatch (P3/P4). OUTSIDE the post-aa pass on purpose:
    // renderer.compute() inside a render callback broke the renderer's pass
    // state and stalled the loop after five frames (owner-observed HUD at
    // 0.0 ms, no bodies). The frame data is packed in the legacy block below
    // and dispatched here at the top of the NEXT frame — one frame of lag on
    // a layer that blends over frames anyway.
    if (ctx.probes.pendingGather && ctx.probes.gather) {
      try { ctx.probes.gather.update(ctx.probes.pendingGather); ctx.probes.frame++; }
      catch (err) { if (ctx.probes.gatherErrors++ === 0) console.error('[probe-gather] update failed', err); }
      ctx.probes.pendingGather = null;
    }
    return ctx.render.postAa.render(() => {
      // Anything rendered before a site claims a label lands in 'frame:other'
      // — a non-zero row there means an unlabelled pass exists.
      setPassLabel('frame:other');
      // A capture camera away from the player's eye draws without the first-person weapon model (game-seams-capture-views.ts).
      hideViewModelForCaptureDraw(ctx);
      // The torch is where the PLAYER aims, also while a capture camera draws from elsewhere (game-seams-capture-views.ts).
      ctx.lighting.flashlight.update(ctx.render.simCamera ?? camera);
      // The flail's and the axe's torch FILLs follow this frame's torch (viewmodel-lights.ts OWN LIGHT LIST).
      ctx.weapon.flail?.syncFill();
      ctx.weapon.axe?.syncFill();
      ctx.weapon.chainsaw?.syncFill();
      ctx.weapon.pump?.syncFill();
      ctx.weapon.pistol?.syncFill();
      ctx.weapon.machinegun?.syncFill();
      syncHeldLights(ctx, camera);
      // The kit twin follows the flashlight's SWITCH like the spot and the bodies' beam do (night-train
      // starts dark until the coat-check pickup): ungated it lit kitted enemies at full strength first.
      ctx.lighting.flashlight.setKitBeamGain(ctx.vfx.beamTuning.gain * flashlightGate(ctx));
      // SSCS feed: the flashlight pose and this frame's camera matrices. The
      // camera's matrixWorld is current — flashlight.update just re-ran
      // updateMatrixWorld on it; setSscsFrame rebuilds the view matrix itself.
      if (ctx.render.postAa.sscs) ctx.render.postAa.setSscsFrame(camera, ctx.lighting.flashlight.spot.position);

      // ---- COMMON per-frame updates (both render modes) ---------------------
      // Fire flicker. Cheap and deliberately not random per frame — a smooth
      // two-rate wobble reads as flame; white noise reads as a broken light.
      // Runs in BOTH modes: the deferred practicals are the same PointLights,
      // read live by the coordinator's light list.
      // The clock is wall-clock performance.now() ON PURPOSE — but that means
      // the task-6 render lock does NOT freeze it (the lock pins simulation,
      // not this). When the gate freezes the DIAGNOSTIC light clock
      // (setLightClockFrozen), ft pins to the freeze instant so two renders of
      // a locked scene have identical practical intensity; gameplay never
      // freezes it.
      // Lamp levels now come from the dynamic-light leaf (stepDynamicLight, on the sim clock:
      // moods, scripted blackouts, fires); the flashlight's brightness is its switch.
      ctx.lighting.flashlight.spot.intensity = (ctx.world.light?.flashlight.base ?? ctx.lighting.flashlight.spot.intensity) * flashlightGate(ctx);
      // Bone tubes: feed this frame's posed bones (actors stepped in tick
      // ahead of this draw; chunks repacked world-space there too — posed()
      // and posedBones() are always current). Both modes: in deferred mode the
      // instancer is a level-only G-buffer producer with the SAME packing.
      // Bodies and CHUNKS are fed independently: `boneMesh` is the body switch,
      // `gibBoneMesh` the detached-piece one. They were one flag, which is why gib
      // bones could only be tubes if living skeletons became tubes as well.
      if (ctx.render.boneMesh || ctx.gibs.boneMesh) {
        if (ctx.render.boneMesh) {
          // On the wound's own body frame (the live yaw, as every stamp and the GPU upload): cut-wound.ts boneExposureOf.
          const craters: { pos: Vec3; radius: number }[] = [];
          for (const a of ctx.world.actors) craters.push(...boneExposureOf(a));
          ctx.render.boneInstancer.setWounds(craters);
        }
        ctx.render.boneInstancer.update([
          ...(ctx.render.boneMesh
            ? ctx.world.actors.map(a => { const p = a.posed(); return { prims: p.bonePrims ?? [], alive: p.clusters.map(c => c.alive), lights: a.view.uniforms.bodyLights.value, owner: a }; })
            : []),
          // A chunk on the gib motion-blur layer is drawn only as the smeared
          // composite; if its field packs its bones, a sharp tube here would show
          // through the translucent flesh (tick's shutter.select ran just before
          // this draw, so the layer is this frame's).
          ...(ctx.gibs.boneMesh
            ? ctx.bake.liveChunks
              .filter(c => chunkBoneTubesNeeded(c.view.packsBones(), c.view.object.layers.isEnabled(GIB_BLUR_LAYER)))
              .map(c => ({ prims: c.view.posedBones() }))
            : []),
        ]);
      }
      // skeleton=mesh: re-pose this frame's segment meshes + crater exposure.
      // Sever re-derive: the actor's posed body reference changes — rebuild
      // the sources (revision changes, the cache extracts fresh geometry).
      // HALF-RATE SYNC (2026-09-09). On a hold frame the marched flesh is the
      // PREVIOUS frame's, reprojected. The skeleton meshes are full-rate
      // polygons on the same rig, so re-posing them here would draw current
      // bones inside stale skin — the owner's screenshot of a skeleton standing
      // outside its own body. Holding their pose keeps both representations on
      // the same instant. Before the 2026-09-08 mesh migration this could not
      // happen: bones were rows in the marched field and held with it.
      // Fields never hold: every frame marches at the current camera and pose.
      const meshHold = ctx.render.sdfLayer.halfRate && ctx.render.sdfLayer.willHold;
      if (ctx.render.segMeshRenderer && !meshHold) {
        // Its own phase, NOT folded into an existing one: this path shipped as
        // the forward default without a controlled timing result (skeleton
        // wrap-up, 2026-09-08) and no capture could see it until now.
        const meshTiming = ctx.telemetry.telemetry.begin();
        const firstMeshSync = !ctx.render.meshSyncMarked;
        if (firstMeshSync) { ctx.render.meshSyncMarked = true; mark('mesh-sync-start'); }
        const craters: { pos: Vec3; radius: number }[] = [];
        // Visual-actor cull: crater EXPOSURE feeds the segment meshes' wound
        // gradient, which only matters for meshes that are drawn — build the
        // list from the visual set only (the bone INSTANCER's own crater list
        // above keeps walking every actor; tube mode is not part of this cull).
        // Cloth decals carve nothing, so they expose no bone; the spheres sit on the live body yaw (boneExposureOf).
        // The same spheres, kept per actor: an organ mesh is drawn only where one of its owner's wounds reaches it.
        const organReach = ctx.render.organReach;
        organReach.clear();
        for (const a of ctx.render.drawnVisual) {
          const spheres = boneExposureOf(a);
          if (spheres.length === 0) continue;
          organReach.set(a, spheres);
          craters.push(...spheres);
        }
        ctx.render.segMeshRenderer.setWounds(craters);
        // The organ tint is the march's own (a body view's organColor and organAmp: the wound panel writes them live).
        const lead = ctx.world.actors[0]?.view.uniforms;
        if (lead) ctx.render.segMeshRenderer.organLook.tint.value.set(lead.organColor.value.r, lead.organColor.value.g, lead.organColor.value.b, lead.organAmp.value);
        const organsMesh = ctx.render.organMode === 'mesh';
        ctx.render.segMeshRenderer.update(ctx.world.actors.map(a => {
          // A melting body has no segment meshes at all (skull and eyes included): they cannot follow a melt, and its
          // own packed bone rows draw the skeleton until each group falls out as a chunk (game-actor beginMelt).
          let e = ctx.render.skeletonSources.get(a);
          if (!e) { e = buildSkeletonSources(ctx, a, 'zombie'); ctx.render.skeletonSources.set(a, e); a.view.setPackBones(false); a.view.setPackOrgans(!organsMesh); }
          else if (e.body !== a.body) { e = buildSkeletonSources(ctx, a, e.name); (e as { severed?: boolean }).severed = true; ctx.render.skeletonSources.set(a, e); }
          // A MELTING BODY SHOWS ITS MESH SKELETON (the skull, its eyes, the ribs) behind the flesh as it runs off; a
          // group the melt has let go of (it is a falling chunk now) leaves the mesh the same frame.
          if (a.melting()) {
            const gone = a.meltReleased();
            // (the organs go with the ribcage: left behind, they sat in the finished pool as one big red lump.)
            return gone.size ? e.sources.filter(src => (src.kind === 'organ' ? !gone.has('cage') : !gone.has(meltGroupOf(src.prims?.[0]?.bone)))) : e.sources;
          }
          return e.sources;
        }), ctx.world.actors, ctx.render.drawnVisual, boneExposedActors(ctx, ctx),
        // Melee head damage: the skull segment squashes and dents with the flesh (game-head-damage affine).
        (owner, segment) => (segment === 'head' && ctx.weapon.headDamage ? ctx.weapon.headDamage.affine(owner as ZombieActor) : null),
        // The head split: the skull breaks with the split the march DRAWS (closed past the range cut-off, while the
        // body tears, or with the head gone; a killed zombie's split stays open). Its fracture is seeded by the actor.
        {
          warp: (owner, segment) => (segment === 'head' ? (owner as ZombieActor).view.splitDrawn : null),
          seed: owner => (owner as ZombieActor).id,
        },
        // Organs as mesh: the owner's exposure spheres; in 'sdf' mode nothing reaches, so no organ mesh is drawn.
        owner => (organsMesh ? organReach.get(owner) ?? null : null));
        ctx.telemetry.telemetry.end('skeleton-mesh', meshTiming);
        if (firstMeshSync) mark('mesh-sync-end');
      }
      ctx.telemetry.telemetry.lap('region', 'draw:uniforms-cull-crowd');
      // skeleton=volume: only the tiny pose/meta texture changes per frame.
      // A body-reference change means sever/rebuild and therefore a new
      // revision-keyed atlas; stale same-name grids are never re-enabled.
      if (ctx.render.segVolumeCache) {
        for (const actor of ctx.world.actors) {
          const state = ctx.render.skeletonVolumes.get(actor);
          if (!state) continue;
          if (state.body !== actor.body) bindSkeletonVolume(ctx, actor, state.name);
          else state.binding.update(state.sources);
        }
      }
      // ---- DEFERRED BRANCH (?renderer=deferred) -----------------------------
      // No per-body beam replay here BY DESIGN: the bodies are unlit surface
      // producers whose lighting comes from the deferred light stage, where the
      // muzzle flash is its OWN light entry (the task-3 light list) — never a
      // bias replayed into the flashlight's body uniforms like the legacy
      // branch below. The coordinator's render does shadows -> opaque ->
      // depth presentation -> forward content; goo nests around it exactly as
      // it nests the legacy sdf render (both are post-aa output sinks).
      if (ctx.boot.deferredApi) {
        refreshActorTiles();
        if (ctx.goo.enabled && ctx.goo.layer) ctx.goo.layer.render(camera, () => ctx.boot.deferredApi!.render(camera));
        else ctx.boot.deferredApi!.render(camera);
        return;
      }

      updateForwardLighting();
      // A hub or empty level shouldn't fetch the archive. Late spawns still opt in.
      if (relighting && !dream && ctx.world.actors.some(a => levelSkinLayers.has(a))) {
        dream = createDreamDraw(ctx, relighting);
      }
      const drawWorld = (detail = false) => {
        refreshActorTiles();
        if (dream) dream(beforeDraw => drawForward(ctx, chunkObjects, beforeDraw, detail));
        else drawForward(ctx, chunkObjects, undefined, detail);
        // Over the skins and round the held weapon; the trails last, so they bend the dust too.
        ctx.vfx.wallDebris?.render();
        ctx.vfx.bulletTrails?.render();
      };
      const { postAa, sdfLayer } = ctx.render;
      // Run only the draw twice. Keep the wide view last so depth, capture
      // and game state belong to the original projection. Studio generation
      // and held frames cannot safely be replayed with another camera.
      if (ctx.render.focusLens && postAa.fxaa && postAa.lens.k > 0 &&
          !sdfLayer.halfRate && !studio && !ctx.render.simCamera) {
        const wide = camera.fov;
        const { zoom, scale } = focusProjection(postAa.lens, ctx.render.focusPct);
        const project = (deg: number) => {
          camera.fov = deg;
          camera.updateProjectionMatrix();
          sdfLayer.setConeGeometry(deg, sdfLayer.targetSize.height);
          for (const a of ctx.world.actors) a.view.uniforms.aaCfg.value.x = sdfLayer.pixelConeK;
          sdfLayer.resetTemporalAccum();
          if (postAa.sscs) postAa.setSscsFrame(camera, ctx.lighting.flashlight.spot.position);
        };
        try {
          project(Math.atan(Math.tan(wide * Math.PI / 360) / zoom) * 360 / Math.PI);
          withFocusScissor([
            postAa.captureTarget, sdfLayer.marchTarget, sdfLayer.occluderTarget,
            sdfLayer.shellEntryTarget, sdfLayer.shellExitTarget, sdfLayer.depthPreTarget,
          ], scale, () => {
            if (scale < 1) sdfLayer.withCheckerOutput(() => drawWorld(true));
            else drawWorld(true);
          });
          postAa.captureLensCenter(scale);
        } finally {
          project(wide);
        }
      }
      // A holstered weapon's material, on a frame no enemy kit builds one (game-kit-prewarm.ts).
      const holster = ctx.boot.deferredMode || ctx.render.simCamera || ctx.boot.kitPrewarm?.forcedRoot ? null
        : (heldPrewarm ??= createHeldPrewarm(ctx.weapon.viewModelAnchor))();
      try { drawWorld(); } finally { holster?.(); }
      // Resolve the finished skin and kit once, before post-AA and the blood shutter.
      maulerShutter?.();
    });
  });
}
