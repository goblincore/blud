// src/lab/sdf-zombie/webgpu/game-prewarm.test.ts
//
// Regression checks for in-play shader scheduling and the sector loader draw.
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import type { GameContext } from './game-context';
import { createLevelPrewarm } from './game-level-prewarm';
import { createKitPrewarm, warmDetachedKit } from './game-kit-prewarm';
import { createKitEye } from './game-kit-eye';
import { syncKitVisibility } from './game-render-controls';

function mesh(name: string) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  m.name = m.material.name = name;
  return m;
}

function actor(name: string, ...parts: THREE.Mesh[]) {
  return {
    characterName: () => name,
    character: { kit: { posed: true, object: new THREE.Group().add(...parts) } },
    pose: () => ({ pos: [0, 0, 0] }),
  };
}

function setup(...actors: ReturnType<typeof actor>[]) {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  const levelGroup = new THREE.Group();
  scene.add(levelGroup);
  const drawnVisual = new Set<ReturnType<typeof actor>>();
  const ctx = {
    boot: { handle: { scene, camera } },
    world: { actors, levelNodeMaterials: [], zoneCull: { on: true }, sightOccluder: {}, levelGroup,
      loop: { meshes: new Map([[1, mesh('detached')]]) } },
    render: { drawnActors: [], drawnVisual },
    player: { player: { pos: [0, 0, 0] } },
  } as unknown as GameContext;
  return { ctx, scene, camera, levelGroup, drawnVisual };
}

describe('sector shader scheduling', () => {
  it('retires a real camera draw while the kit has the budget, and preserves render hooks', () => {
    const { ctx, scene, camera, levelGroup } = setup();
    const near = mesh('near'), far = mesh('far');
    far.position.x = 10;
    levelGroup.add(near, far);
    const hook = vi.fn();
    near.onAfterRender = hook;
    const queue = createLevelPrewarm(ctx);
    queue.step(false);
    expect(queue.pending).toBe(2);
    const draw = (cam: THREE.Camera) => near.onAfterRender(
      null as unknown as Parameters<typeof near.onAfterRender>[0], scene, cam, near.geometry, near.material, new THREE.Group(),
    );
    draw(new THREE.PerspectiveCamera());
    scene.overrideMaterial = near.material;
    draw(camera);
    scene.overrideMaterial = null;
    queue.step(false);
    expect(queue.pending).toBe(2);
    draw(camera);
    expect(hook).toHaveBeenCalledTimes(3);
    expect(near.onAfterRender).toBe(hook);
    queue.step();
    expect(near.frustumCulled).toBe(true);
    expect(far.frustumCulled).toBe(false);
    queue.step();
    expect(far.frustumCulled).toBe(true);
    expect(queue.pending).toBe(0);
  });

  it('advances to fresh keys before duplicate instances and still drains them', () => {
    const first = actor('a', mesh('a')), copy = actor('a', mesh('a')), other = actor('b', mesh('b'));
    const { ctx } = setup(first, copy, other);
    const kit = createKitPrewarm(ctx);
    expect(kit.step()).toBe(true);
    expect(kit.forcedRoot).toBe(first.character.kit.object);
    // A new meat material can take the next step, without leaving a forced kit behind.
    expect(kit.step(false)).toBe(false);
    expect(kit.forcedRoot).toBeNull();
    expect(first.character.kit.object.children[0]!.frustumCulled).toBe(true);
    expect(kit.step()).toBe(true);
    expect(kit.forcedRoot).toBe(other.character.kit.object);
    for (let i = 0; i < 3; i++) expect(kit.step()).toBe(false);
    expect(kit.pending).toBe(0);
    kit.step();
    expect(kit.forcedRoot).toBeNull();
  });

  it('limits a hidden kit to one build and restores siblings on a visible redraw and clear', () => {
    const a = mesh('a'), b = mesh('b');
    b.layers.enable(3);
    const saved = b.layers.mask;
    const body = actor('actor', a, b);
    const { ctx, drawnVisual } = setup(body);
    const kit = ctx.boot.kitPrewarm = createKitPrewarm(ctx);
    kit.step();
    syncKitVisibility(ctx);
    expect(a.layers.mask).toBe(1);
    expect(b.layers.mask).toBe(0);
    drawnVisual.add(body);
    syncKitVisibility(ctx);
    expect(b.layers.mask).toBe(saved);
    drawnVisual.clear();
    syncKitVisibility(ctx);
    kit.clear();
    expect(b.layers.mask).toBe(saved);
    expect(a.frustumCulled).toBe(true);
  });

  it('caps loader work at two distinct lists and cleans up shared point meshes', () => {
    const { ctx, scene } = setup(actor('teratoma', mesh('eye')));
    const lists = [0, 1, 2].map(() => ({} as THREE.LightsNode));
    const stageWarmMesh = vi.fn(() => {
      const m = mesh('meat');
      scene.add(m);
      return m;
    });
    ctx.boot.meatGib = { stageWarmMesh } as unknown as GameContext['boot']['meatGib'];
    const eye = createKitEye(ctx, { lightsAt: ([x]) => lists[1 + Math.sign(x)]! });
    const before = scene.children.length;
    const cleanup = eye.warmStart();
    expect(stageWarmMesh).toHaveBeenCalledTimes(2);
    expect(scene.children.length).toBe(before + 6);
    cleanup!();
    expect(scene.children.length).toBe(before);
    stageWarmMesh.mockImplementationOnce(() => { throw Error('asset unavailable'); });
    expect(() => eye.warmStart()).toThrow('asset unavailable');
    expect(scene.children.length).toBe(before);
    ctx.world.zoneCull = null;
    expect(eye.warmStart()).toBeUndefined();
  });
});

describe('detached equipment loader draw', () => {
  it('stages one unskinned draw per loaded kit material and UV layout and leaves the borrowed material alive', () => {
    const material = new THREE.MeshStandardMaterial();
    const dispose = vi.spyOn(material, 'dispose');
    const source = (uv: boolean) => {
      const geometry = new THREE.BoxGeometry();
      if (!uv) geometry.deleteAttribute('uv');
      return new THREE.SkinnedMesh(geometry, material);
    };
    const cast = (name: string, kitSheds: boolean) => {
      const a = actor(name, source(true), source(false), source(false));
      Object.assign(a.character, { entry: { kitSheds } });
      return a;
    };
    const { ctx, scene } = setup(cast('a', true), cast('a', true), cast('b', false));
    const restore = warmDetachedKit(ctx)!;
    const staged = scene.children.at(-1)!.children as THREE.Mesh[];
    expect(staged.map(m => m.geometry.hasAttribute('uv'))).toEqual([true, false]);
    expect(staged.every(m => m.material === material && !m.frustumCulled && !(m instanceof THREE.SkinnedMesh))).toBe(true);
    const cleanups = staged.map(m => vi.spyOn(m.geometry, 'dispose'));
    restore();
    for (const cleanup of cleanups) expect(cleanup).toHaveBeenCalledOnce();
    expect(dispose).not.toHaveBeenCalled();
    expect(scene.children).toHaveLength(1);
    // A room level (the ring, the arena) has no zone cull and sheds armour all the same.
    ctx.world.zoneCull = null;
    const again = warmDetachedKit(ctx)!;
    expect(scene.children.at(-1)!.children).toHaveLength(2);
    again();
    ctx.boot.deferredMode = true;
    expect(warmDetachedKit(ctx)).toBeUndefined();
  });
});
