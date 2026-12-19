// src/lab/sdf-zombie/webgpu/game-skeleton-setup.ts
//
// Set up bone instances and segment meshes, organ mode, volume resources and bone culling.

import { FIELD_MESH_LAYER } from './sdf-layer';
import { createBoneInstancer } from './bone-instancer';
import type { BoneFieldSource } from './skeleton-spike/contract';
import { createSegmentMeshRenderer } from './skeleton-spike/mesh-renderer';
import { resolveOrganMode, resolveSkeletonMode } from './skeleton-spike/selector';
import { SegmentVolumeCache, buildSegmentAtlas } from './skeleton-spike/volume';
import { SegmentVolumeBinding, createSegmentAtlasTexture } from './skeleton-spike/volume-gpu';
import type { BuildResult } from '../build-body';
import type { ZombieActor } from './game-actor';
import type { GameContext } from './game-context';

export function prepareSkeleton(ctx: GameContext): void {
  const { scene } = ctx.boot.handle;
  // BONE TUBES (2026-09-02-bone-tubes plan, task 5): every posed bone prim
  // drawn as one instanced analytic tube in the POLYGONAL pass (layer 0),
  // hidden under flesh and revealed in cavities by the composite depth test.
  // Ships OFF until the owner's gate — applyBoneMesh also flips every view's
  // packBones layout so the field stops carrying the bones it no longer draws.
  // Cap 512, not the plan's 256: measured on the live page (task 5 boot) the
  // cast packs 380 live bones — 46 bonePrims per zombie (23 authored × mirror
  // expansion), 38 in live clusters × 10 zombies — plus up to 12 flying
  // chunks. 256 overflowed on the first frame.
  // 2026-09-03 skeleton re-author: 67 drawn bones per zombie (12 rib pairs as
  // hoops, clavicles, a 15-piece pelvis), x10 bodies = 670 > 512.
  ctx.render.boneInstancer = createBoneInstancer(1024,
    // DEFERRED MODE: the tubes are a level-only G-buffer producer (tissue —
    // a body's own hull must not swallow their light).
    ctx.boot.deferredMode ? { output: 'surface', shadowReceiver: 'level-only' } : undefined,
    ctx.world.light?.list?.node);
  ctx.gibs.boneMesh = new URLSearchParams(location.search).get('gibbonemesh') !== '0';
  ctx.render.boneInstancer.object.layers.set(0);
  // Visible when EITHER path draws through it — gib bones alone are enough.
  ctx.render.boneInstancer.object.visible = ctx.gibs.boneMesh;
  scene.add(ctx.render.boneInstancer.object);
  ctx.boot.deferredApi?.router.register(ctx.render.boneInstancer.object, 'mesh', 'level-only');
  ctx.render.boneMesh = false;
  /**
   * GIB BONES ARE MESH TUBES, not marched field rows (2026-09-15, owner's call:
   * "we need to change it so the bone gibs are mesh").
   *
   * Its own flag rather than `boneMesh`, because `boneMesh` switches BODIES too
   * and a living actor already wears a different skeleton entirely — extracted
   * segment meshes, `resolveSkeletonMode` defaulting to 'mesh'. Only DETACHED
   * pieces were still marched, and only because of this in `spawnChunkPiece`:
   *
   *     setPackBones(boneOnly ? true : !boneMesh)
   *
   * A bone-only chunk was forced to pack its bone rows whatever the tube mode
   * was, because with packing off its flesh list is empty, it marches an empty
   * field, and the skeleton is invisible. That guard is right when nothing else
   * draws the piece — but the instancer has been fed `liveChunks.map(c =>
   * c.view.posedBones())` all along, so with tubes on there IS something else
   * drawing it, and the guard is what kept the bones marched.
   *
   * This also relieves the cost the `gibbones=core` default was aimed at: a bone
   * piece never bakes, so as a marched chunk it holds a view slot for its whole
   * life. As a tube it holds none.
   */
  // Accepted actor skeleton default: extracted meshes in forward mode.
  // ?skeleton=procedural restores the reference; volume remains dev-only.
  // Deferred and detached chunks retain procedural bones.
  ctx.render.skeletonMode = resolveSkeletonMode(location.search, {
    dev: import.meta.env.DEV, deferred: ctx.boot.deferredMode,
  });
  if (import.meta.env.DEV && new URLSearchParams(location.search).get('skeleton') === 'mesh' && ctx.render.skeletonMode !== 'mesh') {
    console.warn('[sdf-game] skeleton=mesh refused (deferred mode) — procedural bones');
  }
}

export function finishSkeleton(ctx: GameContext): void {
  const { scene } = ctx.boot.handle;
  ctx.render.boneCache = null;
  // Organs as mesh (2026-10-06): on the mesh skeleton the organs are segment meshes too, and the body packs no
  // inside-flesh row. ?organs=sdf keeps them as field rows (the A/B reference); __sdfGame.setOrgans flips it live.
  ctx.render.organMode = resolveOrganMode(location.search, ctx.render.skeletonMode);
  // FIELD_MESH_LAYER, not 0: the 'bodies' field style needs to pull the
  // skeleton out of the full-resolution polygonal pass and draw it into the
  // half-height field instead. Every other style just enables that layer in
  // pass 1, so this is a no-op for them.
  ctx.render.segMeshRenderer = ctx.render.segMeshCache ? createSegmentMeshRenderer(ctx.render.segMeshCache, FIELD_MESH_LAYER, ctx.world.light?.list?.node,
    (object,pos,vel,angular,radius,support)=>ctx.boot.spawnMeshGib?.(object,pos,vel,angular,radius,{tag:'skull',restitution:0.25,support})) : null;
  if (ctx.render.segMeshRenderer) scene.add(ctx.render.segMeshRenderer.object);
  ctx.render.skeletonSources = new Map<ZombieActor, { body: BuildResult; name: string; sources: BoneFieldSource[] }>();
  ctx.render.segVolumeCache = ctx.render.skeletonMode === 'volume' ? new SegmentVolumeCache() : null;
  type SharedVolumeAtlas = ReturnType<typeof buildSegmentAtlas> & {
    texture: ReturnType<typeof createSegmentAtlasTexture>;
    refs: number;
  };
  ctx.render.sharedVolumeAtlases = new Map<string, SharedVolumeAtlas>();
  ctx.telemetry.volumeAtlasBuilds = 0;
  ctx.render.skeletonVolumes = new Map<ZombieActor, {
    body: BuildResult; name: string; sources: BoneFieldSource[];
    key: string; binding: SegmentVolumeBinding;
  }>();
  import.meta.hot?.dispose(() => {
    ctx.render.segMeshRenderer?.dispose();
    ctx.render.segMeshCache?.dispose();
    for (const state of ctx.render.skeletonVolumes.values()) state.binding.dispose();
    ctx.render.skeletonVolumes.clear();
    for (const atlas of ctx.render.sharedVolumeAtlases.values()) atlas.texture.dispose();
    ctx.render.sharedVolumeAtlases.clear();
    ctx.render.segVolumeCache?.dispose();
  });
  // Bone-cluster sphere cull (packBoneClusters). OFF ships — the old flat
  // bone loop; the bench's bone-cull-on leg flips it. Takes effect on the
  // next upload; promotion to ON is the owner's call after the numbers.
  // BONE CULL SHIPS 'segment' (owner call, 2026-09-07). Per-rigid-segment
  // bone spheres: exact (identical hit counts across off/cluster/segment,
  // pixel gate at the noise floor), bone evaluations -48% on a wounded
  // frozen scene. Measured wounded-march win is small (~5-7% in room 3,
  // unresolved in room 4) — culling has reached the point where what is
  // left near a torso wound is genuinely near; the remaining bone cost goes
  // away only by taking bones out of the field (baked bone-segment meshes,
  // after deferred). Applied to every actor at spawn (spawnEnemy) and to
  // late toggles via setBoneCullMode. Chunks stay on the flat fold.
  // Evidence: docs/dev-notes/2026-09-07-bone-segment-spheres/notes.md.
  const GAME_BONE_CULL_MODE = 'segment' as 'off' | 'cluster' | 'segment';
  ctx.render.boneCull = GAME_BONE_CULL_MODE !== 'off';
  // Three-way cull state (bone-segment spheres): boneCull stays the boolean
  // view (off vs any cull) the old seam reports.
  ctx.render.boneCullMode = GAME_BONE_CULL_MODE;
}
