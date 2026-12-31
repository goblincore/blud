// src/lab/sdf-zombie/webgpu/game-seams-corpse-mesh.ts
//
// Starts the dead-body meshes (on unless ?corpsemesh=0) and gives __sdfGame their switch and numbers.

import type { GameContext } from './game-context';
import { createCorpseMeshes } from './corpse-mesh';

export function createCorpseMeshSeams(ctx: GameContext) {
  const query = new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
  // ?livemesh=1 also meshes enemies that are still up (a test); ?livecell= is its cell in millimetres,
  // ?livecrowd= how many must be in view first (0 = always).
  const living = query.get('livemesh') === '1' ? { cell: (Number(query.get('livecell')) || 22) / 1000, crowd: query.has('livecrowd') ? Number(query.get('livecrowd')) || 0 : undefined } : null;
  // The deferred experiment draws bodies through other targets.
  const meshes = query.get('corpsemesh') === '0' || ctx.boot.deferredMode ? null : createCorpseMeshes(ctx, living);
  // ?meshcorpse=1: M swaps every dead body between mesh and march, for judging by eye.
  if (meshes && (living || query.get('meshcorpse') === '1')) {
    const label = document.createElement('div');
    label.style.cssText = 'position:fixed;top:44px;left:50%;transform:translateX(-50%);z-index:50;padding:4px 10px;background:#000b;color:#ffe;font:14px monospace';
    document.body.append(label);
    addEventListener('keydown', e => { 
      if (e.code !== 'KeyM' || e.repeat) return;
      // Living meshes are kept while hidden, so the same pose can be compared at once.
      const s = meshes.stats();
      if (s.living) meshes.showLiving(!s.living.shown); else meshes.setEnabled(!s.enabled);
    });
    setInterval(() => {
      const s = meshes.stats();
      const rest = Object.entries(s.refused).map(([why, n]) => `, ${n} ${why}`).join('');
      label.textContent = !s.enabled ? 'M: use meshes. All bodies are marched'
        : s.off ? `No meshes: ${s.off}`
        : s.living && !s.living.shown ? 'M: use meshes. The living are marched'
        : `M: march them. ${s.meshes.length} of ${s.dead} dead${s.living ? ` and ${s.living.showing.length} of ${s.living.alive} living` : ''} bodies are meshes${s.converting === null ? '' : ', converting one'}${rest}`;
    }, 200);
  }
  return {
    /** Dead bodies as meshes (true, the default) or all marched. */
    setCorpseMeshes: (on: boolean) => meshes?.setEnabled(on),
    /** How often a living mesh's points are nudged onto the body: 0 leaves them where the bones put them, `all` nudges every
     *  point of every body and not just the shared ones up close. */
    setLiveNudges: (n: number, all?: boolean) => meshes?.setNudges(n, all),
    /** Diagnostic: how much of a living mesh is pulled out of shape (live-mesh.ts stretch). */
    liveMeshStretch: (id: number) => meshes?.stretch(id) ?? null,
    /** The rules for who keeps the true SDF and when a change is allowed (true, the default); false meshes every living body. */
    setLiveMix: (on: boolean) => meshes?.setMix(on),
    /** Living enemies that must be in view before any becomes a mesh; 0 = always. */
    setLiveCrowd: (n: number) => meshes?.setCrowd(n),
    showLiveMeshes: (on: boolean) => meshes?.showLiving(on),
    corpseMeshes: () => meshes?.stats() ?? null,
  };
}
