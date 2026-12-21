// src/lab/sdf-zombie/webgpu/level-chain.ts
//
// LEVEL CHAIN (2026-12-21, the Freedoom E1M1-E1M3 slice): a level's optional `next` names the level its exit leads to.
// The exit loads it with a page navigation, so the browser frees everything the old level held (GPU buffers, sector
// meshes, crowd types, pipelines); what the player carries over (health, as Doom carries it) rides in sessionStorage,
// keyed by the level it is meant for, and is taken once. Pure apart from the Storage handed in.

export interface ChainCarry { health: number }

const KEY = 'blud.levelChain';

/** Remember what the player carries into `nextId`. */
export function saveCarry(store: Pick<Storage, 'setItem'>, nextId: string, carry: ChainCarry): void {
  store.setItem(KEY, JSON.stringify({ for: nextId, ...carry }));
}

/** What the player carried into `levelId`, once: a stale or foreign entry (another level, a fresh boot) is dropped. */
export function takeCarry(store: Pick<Storage, 'getItem' | 'removeItem'>, levelId: string): ChainCarry | null {
  const raw = store.getItem(KEY);
  if (raw === null) return null;
  store.removeItem(KEY);
  try {
    const o = JSON.parse(raw) as { for?: unknown; health?: unknown };
    if (o.for !== levelId || typeof o.health !== 'number' || !Number.isFinite(o.health)) return null;
    return { health: o.health };
  } catch {
    return null;
  }
}
