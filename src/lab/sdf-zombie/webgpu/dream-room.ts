// src/lab/sdf-zombie/webgpu/dream-room.ts
//
// Draw a matching, unoccupied level for Dream's background and shadow reference.

import { DepthTexture, HalfFloatType, NearestFilter, RenderTarget, PerspectiveCamera, type Object3D, type LightShadow } from 'three/webgpu';
import type { GameContext } from './game-context';
import { SHADOW_HULL_LAYER } from './sdf-layer/layers';
import { withHidden } from './warm-background';

export function createDreamRoom(ctx: GameContext) {
  const { camera, renderer, scene } = ctx.boot.handle;
  const room = new RenderTarget(1, 1, {
    type: HalfFloatType, minFilter: NearestFilter, magFilter: NearestFilter,
    depthTexture: new DepthTexture(1, 1),
  });
  // Three caches each shadow map per view camera per animation frame. A
  // distinct camera forces an empty map and lets the live draw rebuild it.
  const eye = new PerspectiveCamera();
  const throttled: LightShadow[] = [];
  const hidden: Object3D[] = [];
  return (target: RenderTarget) => {
    room.setSize(target.width, target.height);
    // Layer zero skips the SDF march. The flashlight uses its own camera,
    // so also remove the shadow caster and the separately attached meshes.
    hidden.length = 0;
    hidden.push(ctx.render.occluderHull.shadowObject);
    if (ctx.render.segMeshRenderer) hidden.push(ctx.render.segMeshRenderer.object);
    for (const actor of ctx.world.actors) {
      const view = actor.character;
      if (view?.kit) hidden.push(view.kit.object, view.kit.debris);
      if (view?.prop) hidden.push(view.prop.object);
    }
    const previous = renderer.getRenderTarget(), auto = renderer.autoClear;
    eye.copy(camera, false);
    eye.matrixWorldAutoUpdate = false;
    eye.layers.set(0);
    throttled.length = 0;
    scene.traverseVisible(o => {
      const shadow = (o as Object3D & { shadow?: LightShadow }).shadow;
      if (o.castShadow && shadow && !shadow.autoUpdate && shadow.camera.layers.isEnabled(SHADOW_HULL_LAYER)) {
        throttled.push(shadow);
        shadow.needsUpdate = true;
      }
    });
    try {
      renderer.setRenderTarget(room);
      renderer.autoClear = true;
      withHidden(hidden, () => renderer.render(scene, eye));
    } finally {
      renderer.setRenderTarget(previous);
      renderer.autoClear = auto;
      for (const shadow of throttled) shadow.needsUpdate = true;
    }
    return room;
  };
}
