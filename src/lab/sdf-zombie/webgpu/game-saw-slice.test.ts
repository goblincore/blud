// @vitest-environment happy-dom
// src/lab/sdf-zombie/webgpu/game-saw-slice.test.ts
//
// Lifecycle of the mesh attachments on the pooled SDF chunks, including projectile and arena cleanup.
import * as THREE from 'three/webgpu';
import { expect, it, vi } from 'vitest';
import { clearSawSlices, releaseLive } from './game-chunk-pieces';
import { sliceZombie } from './chainsaw/slice';
import { buildBody, DEFAULT_BUILD_OPTS } from '../build-body';
import { ZOMBIE } from '../body';
import type { GameContext } from './game-context';
import type { ZombieActor } from './game-actor';

vi.mock('./skeleton-spike/saw-anatomy', () => ({
  buildSawAnatomy: () => {
    const group = () => new THREE.Group().add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
    return { positive: group(), negative: group(), organLoops: [], separate: [group(), group()], stats: { boneCaps: 2, organCaps: 3 } };
  },
}));

function sliceFixture() {
  const body = buildBody(ZOMBIE, DEFAULT_BUILD_OPTS);
  const scene = new THREE.Scene();
  const actor = {
    id: 7, crowd: { slot: 3, type: { detach: vi.fn() } }, posed: () => body, pose: () => ({ pos: [0, 0, 0] }),
    view: { object: new THREE.Group(), coneObject: new THREE.Group(), uniforms: {} },
  } as unknown as ZombieActor;
  const spare = () => ({
    reset() {}, setPackBones() {}, morph() {}, object: new THREE.Group(), uniforms: { meltCfg: { value: { x: 0 } } },
  });
  const views = Array.from({ length: 4 }, spare);
  const ctx = {
    world: { actors: [actor] }, vfx: { burning: { retire() {} } }, gibs: { pendingGibs: [] },
    render: { bonesVisible: true, skeletonSources: new Map([[actor, {}]]), skeletonVolumes: new Map() }, boot: { handle: { scene } },
    bake: { maxChunks: 4, nextId: 1, liveChunks: [], chunks: [], jobs: { pendingId: null }, views, spareViews: [...views] },
  } as unknown as GameContext;
  const slice = () => sliceZombie(ctx, actor, [0, 1.01, 0], [0, 1, 0], [0, 0, -1], [1, 0, 0]);
  return { ctx, actor, scene, slice };
}

it('leaves the actor intact if a protected eye would force one new half out of the pool', () => {
  const { ctx, actor, scene, slice } = sliceFixture();
  const eye = { id: 0, tag: 'eye', view: ctx.bake.spareViews.pop()! } as typeof ctx.bake.liveChunks[number];
  ctx.bake.liveChunks.push(eye);
  // This cut needs all four slots for two halves and two forearms.
  expect(slice()).toBeNull();
  expect(ctx.world.actors).toEqual([actor]);
  expect(ctx.bake.liveChunks).toEqual([eye]);
  expect(ctx.bake.spareViews).toHaveLength(3);
  expect(scene.children).toHaveLength(0);
  expect(actor.crowd!.type.detach).not.toHaveBeenCalled();
});

it('keeps a piece and its anatomy together until the live chunk is removed or its cast is rebuilt', () => {
  const { ctx, actor, scene, slice } = sliceFixture();
  const read = slice()!;
  expect(read().pieces).toHaveLength(2);
  expect(read().loose).toHaveLength(2);
  expect(ctx.world.actors).toHaveLength(0);
  expect(scene.children).toHaveLength(4);
  expect(ctx.render.skeletonSources.has(actor)).toBe(false);
  expect(actor.crowd!.type.detach).toHaveBeenCalledTimes(1);
  expect(actor.crowd!.type.detach).toHaveBeenCalledWith(3);
  const first = scene.children[0]!.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  const gd = vi.spyOn(first.geometry, 'dispose'), md = vi.spyOn(first.material, 'dispose');
  releaseLive(ctx, 0);
  expect(read().pieces).toHaveLength(1);
  expect(scene.children).toHaveLength(3);
  clearSawSlices(ctx);
  expect(scene.children).toHaveLength(0);
  expect(gd).toHaveBeenCalledTimes(1);
  expect(md).toHaveBeenCalledTimes(1);
  expect(read().pieces).toHaveLength(0);
  expect(ctx.bake.spareViews).toHaveLength(3);
  expect(ctx.bake.spareViews.every(v => !v.object.visible)).toBe(true);
});
