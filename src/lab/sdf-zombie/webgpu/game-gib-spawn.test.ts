// @vitest-environment happy-dom
// src/lab/sdf-zombie/webgpu/game-gib-spawn.test.ts
//
// A gibbed actor leaves every rendering path even though its view lives on as a chunk template.

import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import type { GameContext } from './game-context';
import type { ZombieActor } from './game-actor';
import { retireActor } from './game-gib-spawn';

function setup() {
  const scene = new THREE.Scene();
  const view = {
    object: new THREE.Group(), coneObject: new THREE.Group(),
    depthPreObject: new THREE.Group(), refineObject: new THREE.Group(),
  };
  const proxies = Object.values(view);
  scene.add(...proxies);
  const detach = vi.fn(), unregister = vi.fn();
  const actor = { view, crowd: { type: { detach }, slot: 4 } } as unknown as ZombieActor;
  const other = {} as ZombieActor;
  const sources = new Map([[actor, {}], [other, {}]]);
  const ctx = {
    boot: { deferredApi: { router: { unregister } } },
    world: { actors: [other, actor] },
    vfx: { burning: { retire: vi.fn() } },
    gibs: { pendingGibs: [{ actor }, { actor: other }] },
    render: { skeletonSources: sources, skeletonVolumes: new Map(), sharedVolumeAtlases: new Map() },
  } as unknown as GameContext;
  return { ctx, actor, other, proxies, detach, unregister, sources };
}

describe('retireActor', () => {
  it('releases the gibbed actor’s skeleton and crowd slot without touching survivors', () => {
    const { ctx, actor, other, sources, detach } = setup();
    retireActor(ctx, actor);
    expect(ctx.world.actors).toEqual([other]);
    expect(ctx.gibs.pendingGibs.map(q => q.actor)).toEqual([other]);
    expect([...sources.keys()]).toEqual([other]);
    expect(detach).toHaveBeenCalledTimes(1);
    expect(detach).toHaveBeenCalledWith(4);
  });

  it('removes the depth and refinement passes along with the visible proxies', () => {
    const { ctx, actor, proxies, unregister } = setup();
    retireActor(ctx, actor);
    for (const proxy of proxies) {
      expect(proxy.visible).toBe(false);
      expect(proxy.parent).toBeNull();
      expect(unregister).toHaveBeenCalledWith(proxy);
    }
  });
});
