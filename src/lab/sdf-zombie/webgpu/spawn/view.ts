// src/lab/sdf-zombie/webgpu/spawn/view.ts
//
// Build the character with its game render bindings, then register the body and its helper meshes.

import type { SectorGround } from '../sector-ground';
import type { GameContext } from '../game-context';
import * as THREE from 'three/webgpu';
import type { Vec3 } from '../../types';
import { createCharacterView, type CharacterViewOpts } from '../character-view';
import type { ZombieActor } from '../game-actor';
import { actorSpawnCentre, debrisGround } from '../game-hit-trace';
import { seatSpawnInsideMap } from '../sector-debris';
import type { RoomDef } from '../game-level';
import { withFleshLook } from '../flesh-look';
import { CONE_LAYER, DEPTH_PREPASS_LAYER, REFINE_LAYER, SDF_LAYER } from '../sdf-layer';
import type { GpuViewOpts, ZombieGpuView } from '../zombie-gpu';
import { dressKitFlesh } from '../kit-flesh';
import { kitFleshMaterial } from '../game-chunk-bake';
import type { spawnPlacement } from './placement';
import { attachCrowdView, crowdBindings, reserveCrowdSlot, type CrowdSlot } from './crowd';
import { applySpawnAppearance, lookNow } from './appearance';

export function buildSpawnView(ctx: GameContext, name: string, room: RoomDef, placement: ReturnType<typeof spawnPlacement>,
  errs: string[], getActor: () => ZombieActor | null, appearance?: Pick<CharacterViewOpts, 'face' | 'equipment' | 'bodySource'>) {
  const { start, sectorGround } = placement;
  // Track tile bindings in the game so later frames can re-bin them.
  const tileBinding = ctx.boot.gameTiles.createBinding();
  // DEFERRED MODE GPU OPTIONS. The view becomes a level-only surface
  // producer (unlit G-buffer; the deferred light stage lights it), and the
  // legacy pre-pass sources are NOT bound: sdf-layer.render never runs in
  // this mode, so its targets would stay uninitialised (the lazy-init
  // submit conflict sdf-layer's targetsNeedInit comment describes). Every
  // one of these opts is optional by construction — the task-2 producer
  // fixture is the precedent — and the fetch identities make the march
  // bit-identical without them. LEVEL-ONLY receiver: a character's own
  // inflated hull casts onto the ROOM (the full map) but must not swallow
  // its own illumination (the level-only map).
  let crowdAttach: CrowdSlot | null = null;
  const viewGpuOpts: GpuViewOpts = {
    // The dynamic probe layer's storage node (P3/P4). Bound at material
    // creation like the tile binding — a storage node cannot be rebound.
    ...(ctx.probes.gather ? { probeDyn: { node: ctx.probes.gather.probeDynNode } } : {}),
    // The shared light list's storage node (plan 1 task 9), bound at material
    // creation like probeDyn. The per-actor loop turns lightListCfg.x on (task 10).
    ...(ctx.world.light?.list ? { lightList: { node: ctx.world.light.list.node } } : {}),
    // DEFERRED MODE: no cone twin binding. sdf-layer.render never runs in
    // this mode, so the cone target would stay uninitialised — a WebGPU
    // lazy-init submit conflict that rejects the WHOLE producer pass
    // (symptom: an empty G-buffer, black world behind the forward
    // viewmodel). The tile binding is undefined unless the DEV
    // ?tiles-playtest is on (game-tile-playtest gates it), so it rides in
    // both modes harmlessly. Tiles are re-enabled for the surface path by
    // the same playtest, which bins them itself.
    ...(ctx.boot.deferredMode ? {
      output: 'surface' as const,
      shadowReceiver: 'level-only' as const,
      ...(tileBinding ? { tiles: tileBinding } : {}),
    } : {
      cone: ctx.render.sdfLayer.cone,
      tiles: tileBinding,
      occluder: ctx.render.sdfLayer.occluder,
      // The outer hull's bounds. Passing them unconditionally is safe:
      // the fetch identities (0 / 1e9) make the march bit-identical while
      // sdfLayer.shellEnabled is false, which is the ship default.
      shell: {
        entry: ctx.render.sdfLayer.shellEntry.texture,
        exit: ctx.render.sdfLayer.shellExit.texture,
        uniforms: ctx.render.sdfLayer.shellEntry.uniforms,
      },
      prev: ctx.render.sdfLayer.prev,
      // Temporal reprojection start (plan 2026-09-10): passed
      // unconditionally like prev — cfg.x 0 is the fetch identity.
      lastFrame: ctx.render.sdfLayer.lastFrame,
      // The quarter-res depth prepass (close-up task 3). Passed
      // unconditionally like the shell bounds — the fetch identities make
      // the march bit-identical while sdfLayer.depthPreEnabled is false,
      // which is the ship default. Chunks get NO twin: a missing start is
      // conservative (they march from today's start), and the shared chunk
      // material's single-node-graph trick is not worth rethinking for a
      // few dozen boxes.
      depthPre: ctx.render.sdfLayer.depthPre,
      // Run 5: the output-res refine twins. Null unless the boot allocated refine (?refine=1),
      // in which case createZombieGpuView builds a third twin mesh on REFINE_LAYER.
      refine: ctx.render.sdfLayer.refineSource ?? undefined,
      levelShadow: { light: ctx.lighting.flashlight.levelShadow },
    }),
  };
  // DEFERRED MODE: kit and prop load ASYNC and are added to the scene when
  // their glTF resolves — a per-actor group is what lets ONE registration
  // (propagated to descendants by the router's sync) catch them whenever
  // they land, including across rebuilds. Legacy adds them straight to the
  // scene, unchanged (the group is not even attached there).
  const rigGroup = new THREE.Group();
  rigGroup.name = `deferred-rig-${name}-${start[0]!.toFixed(2)}-${start[2]!.toFixed(2)}`;
  if (ctx.boot.deferredMode) ctx.boot.handle.scene.add(rigGroup);
  // SECTOR levels (plan 3b): dropped equipment (the gun, shed kit, casings) lands on the sector floor and stops at its
  // walls, and starts inside the level from the body's centre on the body's floor. The actor does not exist yet; the
  // seat reads it once it does (equipment only drops after spawn). Room levels pass neither.
  const sectorMap = sectorGround ? ctx.world.level.def?.sectors : undefined;
  const debrisOpts = sectorMap ? {
    ground: debrisGround(ctx)!,
    seat: (at: Vec3, radius: number) => {
      const actor = getActor();
      return seatSpawnInsideMap(sectorMap, sectorGround as SectorGround, actor ? actorSpawnCentre(ctx, actor) : null, at, radius);
    },
  } : {};
  const character = createCharacterView({
    name,
    start,
    ...appearance,
    ...debrisOpts,
    renderer: ctx.boot.handle.renderer,
    scene: ctx.boot.deferredMode ? rigGroup : ctx.boot.handle.scene,
    effectsScene: ctx.vfx.characterEffects.scene,
    errors: errs,
    // The panel's ratio, once the owner has touched it, overrides whatever
    // the doc would have done (nothing today; an authored ratio from the
    // bones block, later).
    ...(ctx.render.boneRatioOverride !== null ? { boneRatio: ctx.render.boneRatioOverride } : {}),
    gpu: built => {
      crowdAttach = reserveCrowdSlot(ctx, name, room.id, built);
      return crowdAttach ? { ...viewGpuOpts, ...crowdBindings(crowdAttach) } : viewGpuOpts;
    },
    // Kit FLESH (the goblin's bony hands) in the flesh shader's lighting, wearing the same flesh the body does (below).
    dressKitFlesh: (root, palette) => {
      const flesh = withFleshLook(name !== 'zombie' ? palette ?? ctx.vfx.flesh : ctx.vfx.flesh, lookNow(ctx));
      ctx.world.kitFlesh.meshes.push(...dressKitFlesh(root, kitFleshMaterial(ctx).material, flesh));
    },
  });
  const view = character.gpu;
  ctx.boot.gameTiles.track(view, tileBinding);
  applySpawnAppearance(ctx, name, room, character, placement);
  registerSpawnView(ctx, view, rigGroup, crowdAttach);
  return { character, rigGroup, crowdAttach: crowdAttach as CrowdSlot | null };
}

function registerSpawnView(ctx: GameContext, view: ZombieGpuView, rigGroup: THREE.Group, crowdAttach: CrowdSlot | null) {
  // The router must know about shared draws before registering the per-body producer.
  if (crowdAttach) attachCrowdView(ctx, view, crowdAttach);
  view.object.layers.set(SDF_LAYER);
  view.coneObject.layers.set(CONE_LAYER);
  if (view.depthPreObject) {
    view.depthPreObject.layers.set(DEPTH_PREPASS_LAYER);
    ctx.boot.handle.scene.add(view.depthPreObject);
  }
  if (view.refineObject) {
    view.refineObject.layers.set(REFINE_LAYER);
    ctx.boot.handle.scene.add(view.refineObject);
  }
  ctx.boot.handle.scene.add(view.object);
  ctx.boot.handle.scene.add(view.coneObject);
  // DEFERRED MODE registrations: the proxy box is the SDF producer; the
  // coarse twin (always built) and the depth-pre twin (legacy only — the
  // deferred view opts omit it) are march helpers that must never reach a
  // G-buffer or forward pass; the kit/prop group is level-only tissue.
  if (ctx.boot.deferredApi) {
    // A crowd-attached view is one instance of a shared type draw; its own
    // producer material must NOT also feed the G-buffer.
    if (!crowdAttach) ctx.boot.deferredApi.router.register(view.object, 'sdf');
    ctx.boot.deferredApi.router.register(view.coneObject, 'exclude');
    if (view.depthPreObject) ctx.boot.deferredApi.router.register(view.depthPreObject, 'exclude');
    if (view.refineObject) ctx.boot.deferredApi.router.register(view.refineObject, 'exclude');
    ctx.boot.deferredApi.router.register(rigGroup, 'mesh', 'level-only');
  }
}
