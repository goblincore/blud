// src/lab/sdf-zombie/webgpu/goo/resources.ts
//
// Construct and dispose the shared goo render targets, materials, geometry and fullscreen camera.

import * as THREE from 'three/webgpu';
import type { GooLightRig } from './contract';
import { createDensityMesh } from './density';
import { createGooFilters } from './filters';
import { createLowResolutionSurface } from './low-resolution';
import { createSurfaceMaterials } from './surface';
import { createGooTargets } from './targets';
import { createGooUniforms } from './uniforms';

export function createGooResources(rig: GooLightRig) {
  const targets = createGooTargets();
  const uniforms = createGooUniforms();
  const density = createDensityMesh();
  const surface = createSurfaceMaterials(rig, targets, uniforms);
  const low = createLowResolutionSurface(targets, surface);

  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), surface.surfMats.overlay.raw);
  quad.frustumCulled = false;
  const quadScene = new THREE.Scene();
  quadScene.add(quad);
  // z = 1 so the plane at z = 0 sits inside the [0,1] depth range rather
  // than exactly on the near plane, which is degenerate. (sdf-layer's trap.)
  // Shared by the blur quads below — an ortho camera is scene-independent.
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
  quadCam.position.z = 1;
  const filters = createGooFilters(targets, uniforms);

  function dispose() {
    const { target, blurA, blurB, streamTarget, streamBlurA, streamBlurB, perStreamField } = targets;
    const { quads, densMat, densStreamMat } = density;
    const { surfMats, smoothSurfMats, surfMatsStream, smoothSurfMatsStream, streamDebugMat, layerMats } = surface;
    const { surfaceLow, lowQuad, lowMats, upMats } = low;
    target.dispose();
    blurA.dispose();
    blurB.dispose();
    surfaceLow.dispose();
    streamTarget.dispose();
    streamBlurA.dispose();
    streamBlurB.dispose();
    perStreamField.dispose();
    quads.geometry.dispose();
    densMat.dispose();
    densStreamMat.dispose();
    quad.geometry.dispose();
    lowQuad.geometry.dispose();
    for (const table of [surfMats, smoothSurfMats, layerMats, lowMats]) {
      for (const variants of Object.values(table)) {
        for (const material of Object.values(variants)) material.dispose();
      }
    }
    for (const m of Object.values(surfMatsStream)) m.dispose();
    for (const m of Object.values(smoothSurfMatsStream)) m.dispose();
    streamDebugMat.dispose();
    upMats.overlay.dispose();
    upMats.depth.dispose();
    filters.dispose();
  }

  return { targets, uniforms, density, surface, low, filters, quad, quadScene, quadCam, dispose };
}

export type GooResources = ReturnType<typeof createGooResources>;
