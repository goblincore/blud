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
  /** Changes a mesh may lag behind: the old one stays up while a new one is made. */
  minor?: string | number;
}

/** Seconds a body must lie unchanged. Fresh wounds still bleed and settle for a moment. */
export const CALM_SECONDS = 0.75;
/** Meshes kept at once, about 2 MB each. */
export const MAX_CORPSE_MESHES = 40;

export function createCorpseQueue() {
  const seen = new Map<number, { key: string; calm: number; minor: string | number | undefined }>();
  /** Each mesh, with the `minor` it was made at. */
  const meshed = new Map<number, string | number | undefined>();
  let converting: number | null = null, startedAt: string | number | undefined;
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
          if (b.eligible) seen.set(b.id, { key: b.key, calm: 0, minor: b.minor }); else seen.delete(b.id);
          continue;
        }
        if (s.minor !== b.minor) { s.minor = b.minor; s.calm = 0; } else s.calm += dt;
        const stale = meshed.has(b.id) && meshed.get(b.id) !== b.minor;
        if (!b.ready || converting === b.id || s.calm < (stale ? 0 : b.calm ?? CALM_SECONDS) || (meshed.has(b.id) && !stale)) continue;
        if (!best || b.distance < best.distance) best = b;
      }
      for (const id of [...seen.keys()]) if (!here.has(id)) seen.delete(id);
      for (const id of [...meshed.keys(), ...(converting === null ? [] : [converting])]) if (!here.has(id)) drop.push(id);
      for (const id of drop) { meshed.delete(id); if (converting === id) converting = null; }
      return { drop, next: converting === null && best && (meshed.size < MAX_CORPSE_MESHES || meshed.has(best.id)) ? best.id : null };
    },
    start(id: number) { converting = id; startedAt = seen.get(id)?.minor; },
    /** It could not start: leave the others a turn before asking again. */
    later(id: number) { const s = seen.get(id); if (s) s.calm = -0.25; },
    /** The running conversion ended. A failed body waits for a change before it is tried again. */
    finish(ok: boolean) {
      if (converting === null) return;
      if (ok) meshed.set(converting, startedAt);
      else { meshed.delete(converting); const s = seen.get(converting); if (s) s.calm = -Infinity; }
      converting = null;
    },
    clear() { seen.clear(); meshed.clear(); converting = null; },
  };
}
