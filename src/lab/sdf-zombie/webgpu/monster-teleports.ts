// src/lab/sdf-zombie/webgpu/monster-teleports.ts
//
// MONSTER TELEPORTS (2026-12-30). Doom's ambush: monsters wait in a room with no way out, notice the player (through a
// window, or by a shot), walk over a line and appear beside them. Ours skip the walk: once anyone in a sealed room (a
// `group`) has noticed the player, its living members go one by one, each when its landing spot is clear.
//
// Pure: no three.js, no DOM. game-monster-teleports.ts moves the bodies and plays the flash.

import type { ArrivalDef } from './level-def';

/** From the first notice to the first arrival, and between two of one group (s). */
export const ARRIVAL_FIRST_S = 0.45, ARRIVAL_GAP_S = 0.55;
/** No arrival within this of the player or of a standing body (m). */
export const ARRIVAL_CLEAR_M = 1.1;

export interface ArrivalState {
  /** Groups under way: seconds until the next of them may go. */
  readonly awake: Map<string, number>;
  /** Spawns that have gone, or died waiting. */
  readonly done: Set<string>;
}
export const makeArrivals = (): ArrivalState => ({ awake: new Map(), done: new Set() });

export interface ArrivalQuery {
  /** The spawn's body is up and alive. */
  alive(spawn: string): boolean;
  /** It has noticed the player. */
  alerted(spawn: string): boolean;
  /** Nobody stands on the landing spot. */
  clear(to: ArrivalDef): boolean;
}

/** One step; the arrivals that happen now. Mutates `st`. */
export function stepArrivals(defs: readonly ArrivalDef[], st: ArrivalState, dt: number, q: ArrivalQuery): ArrivalDef[] {
  const out: ArrivalDef[] = [];
  if (st.done.size === defs.length) return out;
  for (const d of defs) {
    if (st.done.has(d.spawn)) continue;
    if (!q.alive(d.spawn)) st.done.add(d.spawn);
    else if (!st.awake.has(d.group) && q.alerted(d.spawn)) st.awake.set(d.group, ARRIVAL_FIRST_S + dt);
  }
  for (const [group, left] of st.awake) {
    const t = Math.max(0, left - dt);
    st.awake.set(group, t);
    if (t > 0) continue;
    // Two groups may share a pad: one landing a step on each.
    const next = defs.find(d => d.group === group && !st.done.has(d.spawn) && q.clear(d)
      && !out.some(o => Math.hypot(o.pos[0] - d.pos[0], o.pos[2] - d.pos[2]) < ARRIVAL_CLEAR_M));
    if (!next) continue;
    st.done.add(next.spawn);
    st.awake.set(group, ARRIVAL_GAP_S);
    out.push(next);
  }
  return out;
}
