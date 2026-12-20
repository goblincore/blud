// src/lab/sdf-zombie/webgpu/sdf-layer/field-targets.ts
//
// Allocate field history and build the mesh and full-frame interleave materials.

import type { FrameState } from './frame-state';
import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { fieldInterleave } from './shader-nodes';
import { texture, uv, uniform, vec4 } from 'three/tsl';

export function createFieldTargets(frame: FrameState) {
  const { uFlipY, uFieldParity, uFieldComb, uOutHeight, uFieldCount } = frame;
  /** The WHOLE layer's half-height output in field mode — polys, march and
   *  composite all land here, so nothing on screen is at a different cadence
   *  from anything else. Needs its own depth: the composite depth-tests the
   *  flesh against the polygonal pass exactly as it does at full height. */
  // FloatType, NOT HalfFloat: fieldPrev retains EITHER this or the march
  // target depending on fieldStyle, and copyTextureToTexture demands identical
  // formats. `target` is RGBA32Float (the march needs float depth in alpha),
  // so everything the retain can touch must be too — a HalfFloat fieldPrev
  // made the 'sdf' retain fail every frame with a copy-compatibility error
  // while the picture still looked plausible.
  const fieldFull = new THREE.RenderTarget(1, 1, {
    type: THREE.FloatType, format: THREE.RGBAFormat,
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
    depthBuffer: true,
  });
  // SAMPLEABLE depth, because the interleave has to REPUBLISH it.
  // `sdfLayer.render` has always left valid depth in the output target, and
  // the goo layer depth-tests its blood against exactly that. Routing the
  // frame through a half-height buffer broke that contract and blood drew
  // over everything, viewmodel included (owner-caught). A plain depthBuffer
  // is an attachment, not a texture; DepthTexture is what makes it readable.
  fieldFull.depthTexture = new THREE.DepthTexture(1, 1);
  /** Last frame's half-height output, woven with this frame's. */
  // THE HISTORY RING (deeper interlace fields, step 3, 2026-09-10). `fieldPrev`
  // is slot 0 — the field drawn one frame ago — and these two hold the fields
  // before it, so at h/3 and h/4 a held row can read its OWN sample instead of
  // being interpolated from the bracketing marched rows. Only allocated to the
  // depth a deeper field needs; at nf = 2 the shader never reads past slot 0, so
  // their CONTENT is irrelevant to the shipped path (they still cost two 1x1
  // textures at h/2, which is nothing).
  const fieldRing0 = new THREE.RenderTarget(1, 1, {
    type: THREE.FloatType, format: THREE.RGBAFormat,
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
  });
  const fieldRing1 = new THREE.RenderTarget(1, 1, {
    type: THREE.FloatType, format: THREE.RGBAFormat,
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
  });
  const fieldPrev = new THREE.RenderTarget(1, 1, {
    type: THREE.FloatType, format: THREE.RGBAFormat,
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
    depthBuffer: true,
  });
  fieldPrev.depthTexture = new THREE.DepthTexture(1, 1);
  /** 'bodies' style: the skeleton meshes' own half-height field, and the
   *  previous frame's. Its depth resolves mesh-against-mesh only; the
   *  interleave below republishes depth and depth-tests for everything else. */
  const fieldMesh = new THREE.RenderTarget(1, 1, {
    type: THREE.FloatType, format: THREE.RGBAFormat,
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
    depthBuffer: true,
  });
  fieldMesh.depthTexture = new THREE.DepthTexture(1, 1);
  // The MESH ring, parallel to the flesh ring: this weave reconstructs held bone
  // rows the same way, so it needs the same depth of history or bone and flesh
  // reconstruct from different fields.
  const fieldMeshRing0 = new THREE.RenderTarget(1, 1, {
    type: THREE.FloatType, format: THREE.RGBAFormat,
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
  });
  const fieldMeshRing1 = new THREE.RenderTarget(1, 1, {
    type: THREE.FloatType, format: THREE.RGBAFormat,
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
  });
  const fieldMeshPrev = new THREE.RenderTarget(1, 1, {
    type: THREE.FloatType, format: THREE.RGBAFormat,
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
    depthBuffer: true,
  });
  fieldMeshPrev.depthTexture = new THREE.DepthTexture(1, 1);
  const meshWoven = fieldInterleave({
    curTex: texture(fieldMesh.texture),
    prevTex: texture(fieldMeshPrev.texture),
    curDepth: texture(fieldMesh.depthTexture),
    prevDepth: texture(fieldMeshPrev.depthTexture),
    texCoord: uv(),
    flipY: uFlipY,
    parity: uFieldParity,
    comb: uFieldComb,
    gateAlpha: uniform(1),
    outHeight: uOutHeight,
    fieldCount: uFieldCount,
    prevTex1: texture(fieldMeshRing0.texture),
    prevTex2: texture(fieldMeshRing1.texture),
  }) as unknown as { xyz: unknown; w: unknown };
  const meshQuadMat = new MeshBasicNodeMaterial();
  meshQuadMat.colorNode = vec4(meshWoven.xyz as never, 1.0);
  meshQuadMat.depthNode = meshWoven.w as never;
  // depthTest ON is the whole trick: this republishes each woven pixel's own
  // depth and lets the hardware resolve it against the level and the flesh
  // already in the output. Without it the skeleton would draw through walls.
  meshQuadMat.depthTest = true;
  meshQuadMat.depthWrite = true;
  // NOT transparent: coverage is resolved by discard, not by blending. A
  // transparent material that also writes depth is what let this paint over
  // the scene in black scanlines.
  meshQuadMat.transparent = false;
  const meshQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), meshQuadMat);
  meshQuad.frustumCulled = false;
  const meshScene = new THREE.Scene();
  meshScene.add(meshQuad);

  const fieldQuadMat = new MeshBasicNodeMaterial();
  const woven = fieldInterleave({
    curTex: texture(fieldFull.texture),
    prevTex: texture(fieldPrev.texture),
    curDepth: texture(fieldFull.depthTexture),
    prevDepth: texture(fieldPrev.depthTexture),
    texCoord: uv(),
    flipY: uFlipY,
    parity: uFieldParity,
    comb: uFieldComb,
    gateAlpha: uniform(0),
    outHeight: uOutHeight,
    fieldCount: uFieldCount,
    // 'frame' refuses fields > 2, so this path never reads past slot 0; the ring is
    // bound for shape only.
    prevTex1: texture(fieldRing0.texture),
    prevTex2: texture(fieldRing1.texture),
  }) as unknown as { xyz: unknown; w: unknown };
  fieldQuadMat.colorNode = vec4(woven.xyz as never, 1.0);
  // Republishes the depth the layer has always left behind, so the goo layer
  // occludes blood exactly as it did before fields existed.
  fieldQuadMat.depthNode = woven.w as never;
  fieldQuadMat.depthTest = false;
  fieldQuadMat.depthWrite = true;
  const fieldQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), fieldQuadMat);
  fieldQuad.frustumCulled = false;
  const fieldScene = new THREE.Scene();
  fieldScene.add(fieldQuad);

  return {
    meshQuadMat, meshQuad, fieldQuadMat, fieldQuad, fieldScene, meshScene, fieldMeshRing1,
    fieldMeshRing0, fieldMeshPrev, fieldMesh, fieldFull, fieldRing1, fieldRing0, fieldPrev,
  };
}

export type FieldTargets = ReturnType<typeof createFieldTargets>;
