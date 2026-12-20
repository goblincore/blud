// src/lab/sdf-zombie/webgpu/sdf-layer/composite.ts
//
// Composite flesh and late effects and weave mesh or frame fields back into the output.

import type { LayerResources } from './resources';
import * as THREE from 'three/webgpu';
import { setPassLabel } from '../gpu-pass-timing';
import { layerOn } from '../light-layers';
import { FIELD_MESH_LAYER } from './layers';
import { rotateHeldCameras } from './frame-policy';

export function compositeLayer(layer: LayerResources, scene: THREE.Scene, camera: THREE.PerspectiveCamera, restore: number) {
  const { renderer, frame, march, fields, screens } = layer;
  const { uHeldInv, uHeldInv1, uHeldInv2, _ringVp } = frame;
  const { target } = march;
  const {
    meshScene, fieldRing1, fieldRing0, fieldMeshRing1, fieldMeshRing0, fieldMesh, fieldMeshPrev,
    fieldScene, fieldFull, fieldPrev,
  } = fields;
  const { uFogColor, uFogCfg, uCamClip, quadScene, lateScene, quadCam } = screens;

  // Pass 3 — composite up. autoClear off, or this wipes pass 1.
  setPassLabel('sdf:composite');
  {
    const fog = scene.fog as THREE.Fog | null;
    const pc = camera as THREE.PerspectiveCamera;
    if (fog && (fog as THREE.Fog).isFog) {
      uFogColor.value.set(fog.color.r, fog.color.g, fog.color.b);
      uFogCfg.value.set(layerOn('bodyFog') ? 1 : 0, fog.near, fog.far, 0);   // LIGHT LAYERS 'bodies take the fog'
    } else uFogCfg.value.x = 0;
    uCamClip.value.set(pc.near ?? 0.1, pc.far ?? 100);
  }
  camera.layers.mask = restore;
  renderer.setRenderTarget(frame.fieldStyle === 'frame' ? fieldFull : frame.outputTarget);
  const prevAutoClear = renderer.autoClear;
  renderer.autoClear = false;
  void renderer.render(quadScene, quadCam);
  // LATE EFFECTS over the flesh (see SdfLayer.lateScene).
  if (lateScene.children.length > 0) {
    setPassLabel('sdf:late-fx');
    lateScene.fog = scene.fog;
    void renderer.render(lateScene, camera);
  }
  renderer.autoClear = prevAutoClear;

  if (frame.fieldStyle === 'bodies') {
    // The skeleton's own half-height field, at this frame's jitter, then
    // woven over the frame. Its depth buffer resolves bone against bone;
    // the interleave's depth TEST resolves it against level and flesh.
    setPassLabel('sdf:field-mesh');
    camera.layers.set(FIELD_MESH_LAYER);
    renderer.setRenderTarget(fieldMesh);
    // ALPHA 0, not the renderer's default 1: the weave's coverage test is
    // "did anything draw here", and a clear alpha of 1 would claim every
    // empty pixel is bone.
    const prevAlpha = renderer.getClearAlpha();
    renderer.setClearAlpha(0);
    renderer.clear();
    renderer.setClearAlpha(prevAlpha);
    // autoClear OFF for the draw, exactly as the march does after its own
    // clear(): with it on, render() clears AGAIN with the renderer's clear
    // alpha (1) and the alpha-0 clear above is undone before a single
    // bone is drawn. Every empty texel then passes the coverage gate and
    // the weave paints the clear colour over every held scanline of the
    // whole frame — the see-through, striped bodies.
    const prevMeshAuto = renderer.autoClear;
    renderer.autoClear = false;
    void renderer.render(scene, camera);
    renderer.autoClear = prevMeshAuto;
    camera.layers.mask = restore;

    setPassLabel('sdf:field-mesh-weave');
    renderer.setRenderTarget(frame.outputTarget);
    const prevAuto = renderer.autoClear;
    renderer.autoClear = false;
    void renderer.render(meshScene, quadCam);
    renderer.autoClear = prevAuto;

    // RING ROTATION: shift slot0 -> slot1 -> slot2 BEFORE overwriting slot 0,
    // so a held row's own sample is still reachable the frame after next.
    renderer.copyTextureToTexture(fieldRing0.texture, fieldRing1.texture);
    renderer.copyTextureToTexture(fieldPrev.texture, fieldRing0.texture);
    renderer.copyTextureToTexture(target.texture, fieldPrev.texture);
    // The per-slot CAMERAS rotate with the textures, in the SAME ORDER and
    // for the same reason (source -> destination reads as slot2 <- slot1,
    // then slot1 <- slot0, then slot0 <- this frame). Getting the order
    // wrong is silent: every held row would be reprojected through its
    // neighbour's camera, which is a plausible-looking smear rather than an
    // error. The current VP is captured HERE because this is the last moment
    // the JITTERED projection is still installed (clearViewOffset follows):
    // the retained field was marched with the field jitter applied, so a
    // camera without it reprojects every held row half a row off.
    _ringVp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).invert();
    rotateHeldCameras(
      [uHeldInv.value as THREE.Matrix4, uHeldInv1.value as THREE.Matrix4, uHeldInv2.value as THREE.Matrix4],
      _ringVp,
    );
    // Depth is retained WITH colour: a held row is a snapshot of one
    // instant, not last frame's pixels at this frame's depth.
    renderer.copyTextureToTexture(fieldMeshRing0.texture, fieldMeshRing1.texture);
    renderer.copyTextureToTexture(fieldMeshPrev.texture, fieldMeshRing0.texture);
    renderer.copyTextureToTexture(fieldMesh.texture, fieldMeshPrev.texture);
    renderer.copyTextureToTexture(fieldMesh.depthTexture!, fieldMeshPrev.depthTexture!);
    camera.clearViewOffset();
  } else if (frame.fieldStyle === 'sdf') {
    // Flesh-only: the composite already wove it. Retain the march target
    // so the next frame has the other field. Same true-copy rule as below.
    renderer.copyTextureToTexture(target.texture, fieldPrev.texture);
    camera.clearViewOffset();
  } else if (frame.fieldStyle === 'frame') {
    // Weave this half-height frame with the last one, into the real
    // full-height output. post-aa downstream sees exactly what it always
    // has, which is why its byte-identical all-off path is untouched.
    setPassLabel('sdf:field-interleave');
    renderer.setRenderTarget(frame.outputTarget);
    void renderer.render(fieldScene, quadCam);
    // Retain by TRUE TEXTURE COPY, never a quad blit. fieldFull is written
    // by the rasteriser; a quad sampling uv() writes with the opposite Y
    // origin, and blitting produced a vertically MIRRORED retained field —
    // an upside-down ghost of the body woven with the right-way-up one
    // (owner-caught). Do not "fix" a future flip by mirroring the row
    // index in the shader: that hard-codes one platform's convention,
    // which is how this bug class keeps coming back.
    renderer.copyTextureToTexture(fieldFull.texture, fieldPrev.texture);
    renderer.copyTextureToTexture(fieldFull.depthTexture!, fieldPrev.depthTexture!);
    camera.clearViewOffset();
  }
}
