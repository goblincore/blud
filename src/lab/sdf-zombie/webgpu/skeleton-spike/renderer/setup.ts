// src/lab/sdf-zombie/webgpu/skeleton-spike/renderer/setup.ts
//
// Connect shared materials, instance batches, per-actor damage and frame updates to the game API.

import * as THREE from 'three/webgpu';
import type { SegmentMeshCache } from '../mesh';
import { createBatches } from './batches';
import type { SegmentMeshRenderer, SpawnSkull } from './contract';
import { createDamage } from './damage';
import { createEyes } from './eyes';
import { createFrame } from './frame';
import { createGeometryPreparer } from './geometry';
import { createMaterials } from './materials';
import { createHeadPose } from './pose';

function createResources(cache: SegmentMeshCache, layer: number, lightList?: unknown, spawnSkull?: SpawnSkull) {
  const group = new THREE.Group();
  group.name = 'skeleton-segment-meshes';
  const materials = createMaterials(cache, lightList);
  const batches = createBatches(group, layer, materials);
  const pose = createHeadPose(materials.splitLook);
  const prepareGeometry = createGeometryPreparer(cache);
  const eyes = createEyes(cache, group, layer, materials.eyeMaterial);
  return { group, cache, layer, materials, batches, pose, prepareGeometry, eyes, spawnSkull };
}

export type RenderResources = ReturnType<typeof createResources>;

/**
 * `layer` puts every segment mesh (and its eyes) on a THREE layer other than
 * 0. The 'bodies' field style uses this to pull the skeleton out of the
 * full-resolution polygonal pass and render it into the half-height field
 * buffer instead, in lockstep with the marched flesh. Default 0 = the
 * ordinary forward pass.
 */
/** `lightList`: the shared light-list storage node (ctx.world.light.list.node); omitted, the zero
 *  fallback is bound and lightListCfg.x stays 0. */
export function createSegmentMeshRenderer(
  cache: SegmentMeshCache, layer = 0, lightList?: unknown, spawnSkull?: SpawnSkull,
): SegmentMeshRenderer {
  const resources = createResources(cache, layer, lightList, spawnSkull);
  const { group, materials, batches, eyes } = resources;
  const damage = createDamage(resources);
  const frame = createFrame(resources, damage);

  function clear() {
    batches.clear();
    eyes.clear();
    damage.clear();
    frame.clear();
  }

  return {
    object: group,
    redEyes: batches.redEyes,
    uniforms: materials.uniforms,
    splitLook: materials.splitLook,
    organLook: materials.organLook,
    ...materials.controls,
    ...damage.controls,
    eyeState: eyes.eyeState,
    stepDebris: eyes.stepDebris,
    update: frame.update,
    get stats() { return frame.stats; },
    syncLights: batches.syncLights,
    ownerLights: batches.ownerLights,
    ownerFill: batches.ownerFill,
    show: batches.show,
    get drawn() { return batches.drawn; },
    get draws() { return batches.draws; },
    prewarmNext: batches.prewarmNext,
    get prewarmPending() { return batches.prewarmPending; },
    clear,
    dispose() {
      clear();
      materials.dispose();
      eyes.dispose();
    },
  };
}
