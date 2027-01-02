// src/lab/sdf-zombie/bullet-trails.ts
//
// Bullet-time air trails, renderer-free: the disturbed air each round leaves along its path, how it ages, and which are kept.
//
// A trail is a list of nodes, each a place and the WORLD time (sim clock) the round passed it. Times are stored, not
// worked out from the round's age, because the player's rounds and the world run at different speeds in bullet time and
// both change while it eases in. webgpu/bullet-trails.wgsl.ts draws the packed table (the layout is pack()'s).
import type { Vec3 } from './types';
import { applyTuning } from './live-tuning';
import { add, len, scale, sub } from './vec';

export const BULLET_TRAILS_DEFAULTS = {
  /** World seconds a point of the trail lasts (3 real seconds at bullet time's 0.15x). */
  lifeSec: 0.45,
  /** Radius (m) at the round, and where the trail has fully aged. */
  headRadiusM: 0.025, tailRadiusM: 0.11,
  /** How far (m, at the trail) the air shifts what is behind it, at its strongest. */
  bendM: 0.12,
  /** The player's own trails: how much they bend the picture against an enemy's, and how wide they are against one. They
   *  are seen end on, many at once, so they are thin and mostly vapour: wide or strongly bent ones clump into one blob. */
  ownMul: 0.3, ownSize: 0.2,
  /** Metres between ripples. */
  rippleM: 0.1,
  /** How much the ripples lighten and darken what is behind them. */
  shade: 0.5,
  /** Light the ripples catch (scene light units), so a trail still reads where there is nothing behind it to bend. */
  sheen: 0.06,
  /** How much of what is behind a trail its pale vapour hides, at its thickest. */
  haze: 0.85,
};
export type BulletTrailTuning = typeof BULLET_TRAILS_DEFAULTS;
/** The LIVE tuning: change it through applyBulletTrailTuning. */
export const BULLET_TRAILS: BulletTrailTuning = { ...BULLET_TRAILS_DEFAULTS };
/** [min, max] inclusive. */
export const BULLET_TRAILS_RANGES: Readonly<Record<keyof BulletTrailTuning, readonly [number, number]>> = {
  lifeSec: [0.05, 3], headRadiusM: [0.005, 0.3], tailRadiusM: [0.005, 0.6], bendM: [0, 0.3], ownMul: [0, 3], ownSize: [0.1, 5],
  rippleM: [0.02, 1], shade: [0, 1], sheen: [0, 1], haze: [0, 1],
};

/** Retune `T` (live-tuning.ts applyTuning). */
export const applyBulletTrailTuning = (partial: Record<string, unknown>, T: BulletTrailTuning = BULLET_TRAILS) =>
  applyTuning(partial, T, BULLET_TRAILS_DEFAULTS, BULLET_TRAILS_RANGES);

export const TRAIL_CAP = 48, TRAIL_NODES = 16;
/** Metres between nodes, until a long path thins them. */
export const NODE_M = 1;
/** The player's trails start this far (m) from the eye. */
export const OWN_START_M = 1.2;
/** One row per trail: TRAIL_NODES texels (xyz, age 0..1), then (node count, strength, seed, width), then (origin xyz, 0). */
export const TRAIL_TEXELS = TRAIL_NODES + 2;

/** What a round must offer. The object itself is the key, so it must be the same one from step to step. */
export interface TrailRound { pos: Vec3 }
interface Node { pos: Vec3; at: number }
interface Trail { round: TrailRound | null; own: boolean; nodes: Node[]; origin: Vec3; spacing: number; born: number; /** Where an own round is while still too near the eye. */ near: Node | null }

export interface BulletTrails {
  /** Before the rounds move: notes where new ones start, at world time `now` (the step's start). */
  begin(own: readonly TrailRound[], enemy: readonly TrailRound[], now: number): void;
  /** After they moved. A round no longer listed ends where it stopped. */
  end(own: readonly TrailRound[], enemy: readonly TrailRound[], now: number, eye: Vec3): void;
  /** Writes the table; returns how many rows to draw (0: none). */
  pack(out: Float32Array, now: number): number;
  clear(): void;
  stats(): { live: number; flying: number; own: number; dropped: number };
}

/** Where a -> b first gets `r` from `eye`, 0..1; null when it stays inside. */
function leaves(a: Vec3, b: Vec3, eye: Vec3, r: number): number | null {
  if (len(sub(a, eye)) >= r) return 0;
  if (len(sub(b, eye)) < r) return null;
  let lo = 0, hi = 1;
  for (let i = 0; i < 20; i++) { const m = (lo + hi) / 2; if (len(sub(add(a, scale(sub(b, a), m)), eye)) < r) lo = m; else hi = m; }
  return hi;
}

export function createBulletTrails(T: BulletTrailTuning = BULLET_TRAILS, cap = TRAIL_CAP): BulletTrails {
  const slots: (Trail | null)[] = Array.from({ length: cap }, () => null);
  const known = new Map<TrailRound, Trail>();
  /** Rounds that lost or never got a slot: they stay without a trail, rather than taking another's next step. */
  const without = new WeakSet<TrailRound>();
  let count = 0, dropped = 0;

  /** A free slot, else the oldest player trail's, else (for an enemy round) the oldest enemy trail's. */
  function slotFor(own: boolean): number {
    let free = slots.indexOf(null);
    if (free >= 0) return free;
    for (const o of own ? [true] : [true, false]) {
      for (let i = 0; i < cap; i++) if (slots[i]!.own === o && (free < 0 || slots[i]!.born < slots[free]!.born)) free = i;
      if (free >= 0) break;
    }
    if (free >= 0) { const t = slots[free]!; if (t.round) { known.delete(t.round); without.add(t.round); } }
    dropped++;
    return free;
  }
  function start(round: TrailRound, own: boolean, now: number): void {
    if (known.has(round) || without.has(round)) return;
    const i = slotFor(own);
    if (i < 0) { without.add(round); return; }
    const first: Node = { pos: [...round.pos], at: now };
    const t: Trail = { round, own, nodes: own ? [] : [first], origin: first.pos, spacing: NODE_M, born: count++, near: own ? first : null };
    slots[i] = t; known.set(round, t);
  }
  function extend(t: Trail, pos: Vec3, now: number, eye: Vec3): void {
    if (t.near) {
      const k = leaves(t.near.pos, pos, eye, OWN_START_M);
      if (k === null) { t.near = { pos: [...pos], at: now }; return; }
      t.origin = add(t.near.pos, scale(sub(pos, t.near.pos), k));
      t.nodes.push({ pos: t.origin, at: t.near.at + (now - t.near.at) * k });
      t.near = null;
    }
    const n = t.nodes, last = n[n.length - 1]!, before = n[n.length - 2];
    if (pos[0] === last.pos[0] && pos[1] === last.pos[1] && pos[2] === last.pos[2]) return;
    // The last node rides with the round until it is a full spacing from the one before it.
    if (before && len(sub(last.pos, before.pos)) < t.spacing) { last.pos = [...pos]; last.at = now; return; }
    if (n.length === TRAIL_NODES) {
      t.nodes = n.filter((_, i) => i === 0 || i === n.length - 1 || i % 2 === 0);
      t.spacing *= 2;
    }
    t.nodes.push({ pos: [...pos], at: now });
  }

  return {
    begin(own, enemy, now) {
      for (const r of enemy) start(r, false, now);
      for (const r of own) start(r, true, now);
    },
    end(own, enemy, now, eye) {
      const flying = new Set<TrailRound>([...own, ...enemy]);
      for (let i = 0; i < cap; i++) {
        const t = slots[i];
        if (!t) continue;
        if (t.round) {
          extend(t, t.round.pos, now, eye);
          if (!flying.has(t.round)) { known.delete(t.round); t.round = null; }
        }
        // Spent air at the old end: a node goes once the one after it is spent too.
        while (t.nodes.length > 1 && now - t.nodes[1]!.at >= T.lifeSec) t.nodes.shift();
        if (!t.round && (t.nodes.length < 2 || now - t.nodes[t.nodes.length - 1]!.at >= T.lifeSec)) slots[i] = null;
      }
    },
    pack(out, now) {
      let rows = 0, any = false;
      for (let i = 0; i < cap; i++) {
        const t = slots[i], row = i * TRAIL_TEXELS * 4, meta = row + TRAIL_NODES * 4;
        out.fill(0, row, row + TRAIL_TEXELS * 4);
        if (!t || t.nodes.length < 2) continue;
        t.nodes.forEach((n, k) => { out.set(n.pos, row + k * 4); out[row + k * 4 + 3] = Math.min(1, Math.max(0, (now - n.at) / T.lifeSec)); });
        out[meta] = t.nodes.length; out[meta + 1] = t.own ? T.ownMul : 1; out[meta + 2] = (t.born * 0.61803398875) % 1; out[meta + 3] = t.own ? T.ownSize : 1;
        out.set(t.origin, meta + 4);
        any ||= !t.own || T.ownMul > 0;
        rows = i + 1;
      }
      return any ? rows : 0;
    },
    clear() { slots.fill(null); known.clear(); },
    stats() {
      const live = slots.filter((t): t is Trail => t !== null);
      return { live: live.length, flying: live.filter(t => t.round).length, own: live.filter(t => t.own).length, dropped };
    },
  };
}
