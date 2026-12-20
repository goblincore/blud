// src/lab/sdf-zombie/webgpu/post-processing/fullscreen.ts
//
// Draw post-processing passes with one owned fullscreen quad geometry and orthographic camera.

import * as THREE from 'three/webgpu';
import { setPassLabel } from '../gpu-pass-timing';

export type Swizzled = { xyz: unknown };

export function createFullscreen(renderer: THREE.WebGPURenderer) {
  const geometry = new THREE.PlaneGeometry(2, 2);
  const materials: THREE.Material[] = [];
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
  camera.position.z = 1;

  function quadScene(material: THREE.MeshBasicNodeMaterial) {
    materials.push(material);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    const scene = new THREE.Scene();
    scene.add(mesh);
    return scene;
  }

  // Keep one timing label for the whole initialization batch.
  function initialize(targets: readonly THREE.RenderTarget[], emptyScene: THREE.Scene) {
    setPassLabel('init');
    for (const target of targets) {
      renderer.setRenderTarget(target);
      void renderer.render(emptyScene, camera);
    }
  }

  function draw(label: string, scene: THREE.Scene, target: THREE.RenderTarget | null) {
    setPassLabel(label);
    renderer.setRenderTarget(target);
    void renderer.render(scene, camera);
  }

  function composite(label: string, scene: THREE.Scene, target: THREE.RenderTarget | null) {
    setPassLabel(label);
    renderer.setRenderTarget(target);
    const saved = renderer.autoClear;
    renderer.autoClear = false;
    try {
      void renderer.render(scene, camera);
    } finally {
      renderer.autoClear = saved;
    }
  }

  function dispose() {
    geometry.dispose();
    for (const material of materials) material.dispose();
  }

  return { renderer, quadScene, initialize, draw, composite, dispose };
}

export type Fullscreen = ReturnType<typeof createFullscreen>;
