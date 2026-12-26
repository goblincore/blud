import { expect, it, vi } from 'vitest';
import { Group, PerspectiveCamera, RenderTarget, Scene, SpotLight } from 'three/webgpu';
import type { GameContext } from './game-context';
import { SHADOW_HULL_LAYER } from './sdf-layer/layers';
import { createDreamRoom } from './dream-room';

it('draws the level with an independent camera and restores casters even on a failed render', () => {
  const camera = new PerspectiveCamera();
  camera.position.set(2, 3, 4);
  camera.layers.enable(1);
  camera.updateMatrixWorld();
  const scene = new Scene();
  const light = new SpotLight();
  light.castShadow = true;
  light.shadow.autoUpdate = false;
  light.shadow.camera.layers.enable(SHADOW_HULL_LAYER);
  scene.add(light);
  const shadowObject = new Group(), skeleton = new Group(), prop = new Group();
  const kit = { object: new Group(), debris: new Group() };
  kit.debris.visible = false;
  const parts = [shadowObject, skeleton, prop, kit.object, kit.debris];
  scene.add(...parts);
  const game = new RenderTarget(640, 480);
  let current = game;
  const renderer = {
    autoClear: false,
    getRenderTarget: () => current,
    setRenderTarget: (t: RenderTarget) => { current = t; },
    render: vi.fn((world: Scene, eye: PerspectiveCamera) => {
      expect(world).toBe(scene);
      expect(eye).not.toBe(camera);
      expect(eye.matrixWorld.equals(camera.matrixWorld)).toBe(true);
      expect(eye.layers.mask).toBe(1);
      expect(current).not.toBe(game);
      expect(current.depthTexture).toBeTruthy();
      expect(current.width).toBe(game.width);
      expect(current.height).toBe(game.height);
      expect(parts.every(p => !p.visible)).toBe(true);
      expect(light.shadow.needsUpdate).toBe(true);
      light.shadow.needsUpdate = false;
    }),
  };
  const draw = createDreamRoom({
    boot: { handle: { scene, camera, renderer } },
    render: { occluderHull: { shadowObject }, segMeshRenderer: { object: skeleton } },
    world: { actors: [{ character: { kit, prop: { object: prop } } }] },
  } as unknown as GameContext);
  const room = draw(game);
  expect(light.shadow.needsUpdate).toBe(true);
  game.setSize(832, 624);
  expect(draw(game)).toBe(room);
  renderer.render.mockImplementationOnce(() => { throw Error('interrupted'); });
  expect(() => draw(game)).toThrow('interrupted');
  expect(current).toBe(game);
  expect(renderer.autoClear).toBe(false);
  expect(camera.layers.mask).toBe(3);
  expect(parts.map(p => p.visible)).toEqual([true, true, true, true, false]);
  expect(light.shadow.needsUpdate).toBe(true);
});
