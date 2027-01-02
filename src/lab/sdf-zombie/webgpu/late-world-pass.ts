// src/lab/sdf-zombie/webgpu/late-world-pass.ts
//
// Meshes drawn when the world is complete: the SD skins and the held weapon are painted after the SDF layer's late
// scene, and would cover anything drawn there. They are tested against the finished depth. Their pipelines are compiled in the
// background when the effect is switched on, and nothing is drawn before that is done or while all of them are hidden.
import * as THREE from 'three/webgpu';
import { setPassLabel } from './gpu-pass-timing';

export interface LateWorldPass {
  /** Compiles for `target`, once. */
  prepare(renderer: THREE.WebGPURenderer, camera: THREE.Camera, target: THREE.RenderTarget): void;
  /** Over what the current target holds. */
  render(renderer: THREE.WebGPURenderer, camera: THREE.Camera): void;
  readonly ready: boolean;
}

export function createLateWorldPass(meshes: readonly THREE.Mesh[], label: string): LateWorldPass {
  const scene = new THREE.Scene();
  scene.add(...meshes);
  let state: 'idle' | 'compiling' | 'ready' | 'failed' = 'idle', drawn = false;
  return {
    get ready() { return state === 'ready'; },
    prepare(renderer, camera, target) {
      if (state !== 'idle') return;
      state = 'compiling';
      const warm = new THREE.Scene(), previous = renderer.getRenderTarget();
      for (const m of meshes) { const stand = new THREE.Mesh(m.geometry, m.material); stand.frustumCulled = false; warm.add(stand); }
      renderer.setRenderTarget(target);
      try {
        renderer.compileAsync(warm, camera).then(() => { state = 'ready'; }, (e: unknown) => { state = 'failed'; console.warn(`[${label}] could not compile`, e); });
      } finally { renderer.setRenderTarget(previous); }
    },
    render(renderer, camera) {
      if (state !== 'ready' || (drawn && !meshes.some(m => m.visible))) return;
      // The first draw makes the buffers, bindings and frame copies. Done at once with everything shown (an empty record
      // draws nothing), it falls in the level's opening frames and not on the first shot.
      const hidden = drawn ? [] : meshes.filter(m => !m.visible);
      for (const m of hidden) m.visible = true;
      drawn = true;
      const autoClear = renderer.autoClear;
      renderer.autoClear = false;
      setPassLabel(label);
      try { void renderer.render(scene, camera); } finally { for (const m of hidden) m.visible = false; renderer.autoClear = autoClear; setPassLabel(`${label}:tail`); }
    },
  };
}
