// src/lab/sdf-zombie/webgpu/game-seams-corpse-mesh.ts
//
// Starts the dead-body meshes (on unless ?corpsemesh=0) and gives __sdfGame their switch and numbers.

import type { GameContext } from './game-context';
import { createCorpseMeshes } from './corpse-mesh';

export function createCorpseMeshSeams(ctx: GameContext) {
  const query = new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
  // The deferred experiment draws bodies through other targets.
  const meshes = query.get('corpsemesh') === '0' || ctx.boot.deferredMode ? null : createCorpseMeshes(ctx);
  // ?meshcorpse=1: M swaps every dead body between mesh and march, for judging by eye.
  if (meshes && query.get('meshcorpse') === '1') {
    const label = document.createElement('div');
    label.style.cssText = 'position:fixed;top:44px;left:50%;transform:translateX(-50%);z-index:50;padding:4px 10px;background:#000b;color:#ffe;font:14px monospace';
    document.body.append(label);
    addEventListener('keydown', e => { if (e.code === 'KeyM' && !e.repeat) meshes.setEnabled(!meshes.stats().enabled); });
    setInterval(() => {
      const s = meshes.stats();
      const rest = Object.entries(s.refused).map(([why, n]) => `, ${n} ${why}`).join('');
      label.textContent = !s.enabled ? 'M: use meshes. All bodies are marched'
        : s.off ? `No meshes: ${s.off}`
        : `M: march them. ${s.meshes.length} of ${s.dead} dead bodies are meshes${s.converting === null ? '' : ', converting one'}${rest}`;
    }, 200);
  }
  return {
    /** Dead bodies as meshes (true, the default) or all marched. */
    setCorpseMeshes: (on: boolean) => meshes?.setEnabled(on),
    corpseMeshes: () => meshes?.stats() ?? null,
  };
}
