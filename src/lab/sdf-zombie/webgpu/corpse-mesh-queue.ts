// src/lab/sdf-zombie/webgpu/corpse-mesh-queue.ts
//
// Decide which dead bodies are drawn as meshes: who converts next, who goes back to the march, and when.
//
// A body converts once it has lain unchanged for a while. Any change (a hit, a shove, a flame) sends it back to the
// march in the same frame, and it queues again from zero. Pure: no renderer, no three.

export interface CorpseState {
  id: number;
  /** Changes with every wound, sever or pose: any difference means the mesh no longer matches. */
  key: string;
  /** The body can be a mesh at all, right now. */
  eligible: boolean;
  /** It can start this frame: its data is on the GPU (only drawn bodies are uploaded) and its type's shaders are built. */
  ready: boolean;
  /** Metres from the camera. */
  distance: number;
  /** Seconds it must stay unchanged first, if not CALM_SECONDS. */
  calm?: number;
}

/** Seconds a body must lie unchanged. Fresh wounds still bleed and settle for a moment. */
export const CALM_SECONDS = 0.75;
/** Meshes kept at once, about 2 MB each. */
export const MAX_CORPSE_MESHES = 40;

export function createCorpseQueue() {
  const seen = new Map<number, { key: string; calm: number }>();
  const meshed = new Set<number>();
  let converting: number | null = null;
  return {
    /** One frame. `drop`: bodies whose mesh or conversion is no longer good. `next`: a body to start on, if none runs. */
    update(bodies: readonly CorpseState[], dt: number): { drop: number[]; next: number | null } {
      const drop: number[] = [], here = new Set<number>();
      let best: CorpseState | null = null;
      for (const b of bodies) {
        here.add(b.id);
        const s = seen.get(b.id);
        if (!b.eligible || s?.key !== b.key) {
          if (meshed.has(b.id) || converting === b.id) drop.push(b.id);
          if (b.eligible) seen.set(b.id, { key: b.key, calm: 0 }); else seen.delete(b.id);
          continue;
        }
        s.calm += dt;
        if (!b.ready || converting === b.id || s.calm < (b.calm ?? CALM_SECONDS) || meshed.has(b.id)) continue;
        if (!best || b.distance < best.distance) best = b;
      }
      for (const id of [...seen.keys()]) if (!here.has(id)) seen.delete(id);
      for (const id of [...meshed.keys(), ...(converting === null ? [] : [converting])]) if (!here.has(id)) drop.push(id);
      for (const id of drop) { meshed.delete(id); if (converting === id) converting = null; }
      return { drop, next: converting === null && best && meshed.size < MAX_CORPSE_MESHES ? best.id : null };
    },
    start(id: number) { converting = id; },
    /** It could not start: leave the others a turn before asking again. */
    later(id: number) { const s = seen.get(id); if (s) s.calm = -0.25; },
    /** The running conversion ended. A failed body waits for a change before it is tried again. */
    finish(ok: boolean) {
      if (converting === null) return;
      if (ok) meshed.add(converting);
      else { const s = seen.get(converting); if (s) s.calm = -Infinity; }
      converting = null;
    },
    clear() { seen.clear(); meshed.clear(); converting = null; },
  };
}
