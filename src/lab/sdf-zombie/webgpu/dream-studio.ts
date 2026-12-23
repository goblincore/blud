// src/lab/sdf-zombie/webgpu/dream-studio.ts
//
// Render a portrait of the selected zombie at native resolution only when Solo studio requests a take.

import { DepthTexture, HalfFloatType, PerspectiveCamera, RenderTarget, Quaternion, Vector3 } from 'three/webgpu';
import type { GameContext } from './game-context';
import type { DreamActor } from './dream-motion';
import { createSdfLayer } from './sdf-layer';

export const STUDIO_WIDTH = 448, STUDIO_HEIGHT = 640;

export function createStudioCamera(ctx: GameContext) {
  const { scene, camera, renderer } = ctx.boot.handle;
  const eye = new PerspectiveCamera(47, STUDIO_WIDTH / STUDIO_HEIGHT, camera.near, camera.far);
  eye.coordinateSystem = camera.coordinateSystem;
  eye.updateProjectionMatrix();
  const target = new RenderTarget(STUDIO_WIDTH, STUDIO_HEIGHT, {
    type: HalfFloatType, depthTexture: new DepthTexture(STUDIO_WIDTH, STUDIO_HEIGHT),
  });
  const layer = createSdfLayer(renderer, { marchNormals: ctx.boot.marchNormalsWanted });
  layer.setOutputTarget(target);
  layer.setScale(1);
  layer.setSize(STUDIO_WIDTH, STUDIO_HEIGHT);
  layer.setConeGeometry(eye.fov, STUDIO_HEIGHT);
  const offset = new Vector3();
  return (actor: DreamActor, framing?: { yaw: number; distance: number; height: number },
          beforeRender?: (camera: PerspectiveCamera) => void) => {
    const torso = actor.regions.find(r => r.limb === 'torso');
    if (!torso) return;
    const [x,y,z] = torso.center;
    const view = ctx.world.actors[0]!.view;
    // Per-view accelerators are built from the player's camera. Ignore their
    // bounds for this one native march or they clip a differently framed body.
    const live = ctx.render.sdfLayer;
    const shell = live.shellEnabled, prepass = live.depthPreEnabled;
    const tiles = view.uniforms.tileCfg.value.x;
    const light = ctx.lighting.flashlight;
    const { spotPos, spotAxis, bounceSpotCfg } = view.uniforms;
    const pos = spotPos.value.clone(), axis = spotAxis.value.clone();
    const bounce = bounceSpotCfg.value.x, visible = view.object.visible;
    // Follow the torso, independent of the inspection camera.
    const yaw = framing?.yaw ?? 0, radius = framing?.distance ?? 2.4;
    offset.set(radius*Math.sin(yaw), 0, radius*Math.cos(yaw)).applyQuaternion(new Quaternion(...torso.orientation));
    eye.position.set(x,y+.28,z).add(offset);
    eye.lookAt(x,y+(framing?.height ?? -.27),z);
    eye.updateMatrixWorld();
    const previous = renderer.getRenderTarget(), auto = renderer.autoClear;
    try {
      view.uniforms.tileCfg.value.x = 0;
      live.setShellEnabled(false);
      live.setDepthPreEnabled(false);
      view.object.visible = true;
      light.update(eye);
      spotPos.value.copy(light.spot.position);
      eye.getWorldDirection(spotAxis.value);
      bounceSpotCfg.value.x = 0;
      beforeRender?.(eye);
      layer.render(scene, eye);
      return { camera: eye, target, march: layer.marchTarget.texture, raw: layer.marchTarget };
    } finally {
      view.uniforms.tileCfg.value.x = tiles;
      live.setShellEnabled(shell);
      live.setDepthPreEnabled(prepass);
      view.object.visible = visible;
      light.update(camera);
      spotPos.value.copy(pos);
      spotAxis.value.copy(axis);
      bounceSpotCfg.value.x = bounce;
      renderer.setRenderTarget(previous);
      renderer.autoClear = auto;
    }
  };
}
