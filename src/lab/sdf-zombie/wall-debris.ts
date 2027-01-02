// src/lab/sdf-zombie/wall-debris.ts
//
// Wall debris, renderer-free: the chunks, sparks and dust a round knocks out of the level, by what it is made of
// (wall-class.ts), and which are kept.
//
// LAUNCHED ONCE. A hit writes each piece's whole flight (an arc, one bounce, where it rests) and nothing is stepped
// after that: webgpu/wall-debris.wgsl.ts works out where a piece is at the current WORLD time, so bullet time slows it
// smoothly and rubble costs no CPU. chunkAt(), dustAt() and sparkAt() are that arithmetic in TypeScript: change one, change both.
import type { Vec3 } from './types';
import { add, basisFromAxis, dot, len, normalize, scale, sub } from './vec';
import { markHash } from './damage-marks';
import { applyTuning } from './live-tuning';
import { wallOf, type Wall, type WallClass } from './wall-class';

export type DebrisKind = 'pellet' | 'round' | 'slug';
export const WALL_DEBRIS_DEFAULTS = {
  /** Multipliers on the numbers below. */
  count: 1, size: 1, speed: 1, sparks: 1,
  /** Size of the slabs and lumps alone, on top of `size`. */
  big: 1,
  /** World seconds a dust puff lasts (8.5 real seconds at bullet time's 0.15x), its peak opacity and a size multiplier. */
  dustLifeSec: 1.3, dustOpacity: 0.7, dustSize: 1,
};
export type WallDebrisTuning = typeof WALL_DEBRIS_DEFAULTS;
/** The LIVE tuning: change it through applyWallDebrisTuning. */
export const WALL_DEBRIS: WallDebrisTuning = { ...WALL_DEBRIS_DEFAULTS };
export const WALL_DEBRIS_RANGES: Readonly<Record<keyof WallDebrisTuning, readonly [number, number]>> = {
  count: [0, 4], size: [0.2, 4], speed: [0.1, 4], sparks: [0, 4], big: [0.2, 3], dustLifeSec: [0.1, 6], dustOpacity: [0, 1], dustSize: [0.1, 4],
};
export const applyWallDebrisTuning = (partial: Record<string, unknown>, T: WallDebrisTuning = WALL_DEBRIS) =>
  applyTuning(partial, T, WALL_DEBRIS_DEFAULTS, WALL_DEBRIS_RANGES);

/** What one hit throws. Sizes are chunk lengths in metres; `big` is how many of the chunks are slabs, `bigSize` long. */
export const DEBRIS_HITS: Record<DebrisKind, { chunks: number; size: readonly [number, number]; big: number; bigSize: readonly [number, number]; spread: number; puffs: number; puff: number }> = {
  pellet: { chunks: 5, size: [0.015, 0.05], big: 0, bigSize: [0, 0], spread: 0.03, puffs: 1, puff: 0.42 },
  round: { chunks: 6, size: [0.02, 0.06], big: 1, bigSize: [0.08, 0.14], spread: 0.04, puffs: 1, puff: 0.55 },
  slug: { chunks: 18, size: [0.02, 0.07], big: 6, bigSize: [0.16, 0.4], spread: 0.1, puffs: 4, puff: 0.65 },
};
/** How each class differs from stone: shares of the chunk count, size, speed and dust opacity, the piece's width and
 *  thickness as shares of its length [least, most], a slab's size and thickness, and sparks a hit. */
export const WALL_BREAKS: Record<WallClass, { count: number; size: number; speed: number; dust: number; wide: readonly [number, number]; thick: readonly [number, number]; big: number; slab: readonly [number, number]; sparks: Record<DebrisKind, number>; style: number }> = {
  stone: { count: 1, size: 1, speed: 1, dust: 1, wide: [0.55, 0.95], thick: [0.35, 0.7], big: 1, slab: [0.2, 0.38], sparks: { pellet: 2, round: 3, slug: 8 }, style: 0 },
  metal: { count: 0.34, size: 0.8, speed: 1.2, dust: 0.33, wide: [0.45, 0.9], thick: [0.06, 0.13], big: 0.5, slab: [0.03, 0.06], sparks: { pellet: 8, round: 7, slug: 26 }, style: 1 },
  wood: { count: 1, size: 1.9, speed: 1, dust: 0.5, wide: [0.1, 0.22], thick: [0.07, 0.15], big: 1.5, slab: [0.05, 0.1], sparks: { pellet: 0, round: 0, slug: 0 }, style: 2 },
  soft: { count: 0.5, size: 1.1, speed: 0.6, dust: 0.3, wide: [0.6, 1], thick: [0.05, 0.1], big: 0.7, slab: [0.05, 0.1], sparks: { pellet: 0, round: 0, slug: 0 }, style: 3 },
};
/** Pellets that land in the same step break the wall as one blow: every so many throw a lump (m), every so many a slab
 *  of the wall, and each dust puff after the first is this much wider, and comes further out. */
export const VOLLEY = { lumpEvery: 2, lumpSize: [0.09, 0.17] as const, slabEvery: 3, slabSize: [0.24, 0.46] as const, puffGrowth: 0.11, puffOut: 1.1 };
/** What the `nth` hit of a step throws besides its small pieces. */
export const volleyPiece = (nth: number): 'slab' | 'lump' | null => (nth % VOLLEY.slabEvery === 0 ? 'slab' : nth % VOLLEY.lumpEvery === 0 ? 'lump' : null);
export const CHUNK_CAP = 1024, DUST_CAP = 128, SPARK_CAP = 512;
/** Dust puffs a step starts at most; later hits in it swell the nearest instead. */
export const PUFFS_A_STEP = 8;
/** Chunks this long (m) or longer look for walls in their way, so many line tests a step at most. */
export const CHECK_FROM_M = 0.04, CHECKS_A_STEP = 64;
export const GRAVITY = 9.8;
/** How fast dust loses its speed (1/s). */
export const DUST_DRAG = 3.2;
/** How fast sparks lose theirs (1/s), and how much of a spark's flight shows at once, as a streak (world s). */
export const SPARK_DRAG = 2.5, STREAK_SEC = 0.022;
/** A puff starts this share of its final radius. */
export const DUST_START = 0.28;
/** A chunk rests with its middle this share of its height over the floor. */
const REST = 0.36;
/** Added to a slab's style: it is drawn as a broken plate with the wall's old face on top, not as a stone. */
export const SLAB = 0.25;

/** Floats per chunk: start xyz, birth | velocity xyz, landing time | velocity after the bounce xyz, bounce time |
 *  spin axis xyz, spin (rad/s) | size xyz, seed | colour rgb, style (WALL_BREAKS). Times after the birth are seconds since it. */
export const CHUNK_STRIDE = 24;
/** Floats per puff: start xyz, birth | velocity xyz, final radius | seed, opacity share, 0, 0 | colour rgb, 0. */
export const DUST_STRIDE = 16;
/** Floats per spark: start xyz, birth | velocity xyz, life (s). */
export const SPARK_STRIDE = 8;

export interface DebrisHit { pos: Vec3; /** Unit, out of the surface. */ normal: Vec3; /** The round's flight. */ dir: Vec3; kind: DebrisKind; /** Stone when left out. */ wall?: Wall }
/** What the pieces land on and are stopped by. */
export interface DebrisLevel {
  /** The floor there; NaN off the map. */
  floorAt(x: number, z: number): number;
  blocked(from: Vec3, to: Vec3): boolean;
}

export interface WallDebris {
  readonly chunks: Float32Array; readonly dust: Float32Array; readonly sparks: Float32Array;
  /** Records written since the last upload, as [first, count]. The view empties them. */
  readonly dirtyChunks: [number, number][]; readonly dirtyDust: [number, number][]; readonly dirtySparks: [number, number][];
  /** A new step: its dust and line-test budgets start again. */
  step(): void;
  hit(h: DebrisHit, now: number, level: DebrisLevel): void;
  /** Records to draw from the start: every slot used so far. Dust and sparks are 0 once the last has faded. */
  chunkCount(): number; dustCount(now: number): number; sparkCount(now: number): number;
  clear(): void;
  stats(now: number): { chunks: number; dust: number; sparks: number; replaced: number; hits: number };
}

const arc = (p: Vec3, v: Vec3, t: number): Vec3 => [p[0] + v[0] * t, p[1] + v[1] * t - GRAVITY * t * t / 2, p[2] + v[2] * t];
const STEP = 1 / 30, LONGEST = 4, RISER = 0.06;
/** When the arc comes down to `over` above a floor; null when a wall (a riser, or the map's edge) is in the way first. */
function landing(p: Vec3, v: Vec3, over: number, floorAt: DebrisLevel['floorAt']): number | null {
  let y = p[1];
  for (let t = STEP; t < LONGEST; t += STEP) {
    const q = arc(p, v, t), floor = floorAt(q[0], q[2]);
    if (!Number.isFinite(floor)) return null;
    if (q[1] > floor + over) { y = q[1]; continue; }
    if (y < floor + over - RISER) return null;
    // Down through floor + over: the later root of the arc's height.
    return (v[1] + Math.sqrt(Math.max(0, v[1] * v[1] + 2 * GRAVITY * (p[1] - floor - over)))) / GRAVITY;
  }
  return LONGEST;
}

export function createWallDebris(caps = { chunks: CHUNK_CAP, dust: DUST_CAP, sparks: SPARK_CAP }): WallDebris {
  const chunks = new Float32Array(caps.chunks * CHUNK_STRIDE), dust = new Float32Array(caps.dust * DUST_STRIDE), sparks = new Float32Array(caps.sparks * SPARK_STRIDE);
  const dirtyChunks: [number, number][] = [], dirtyDust: [number, number][] = [], dirtySparks: [number, number][] = [];
  let sparkSlot = 0, sparkHigh = 0, sparksOut = -Infinity;
  let chunkAtSlot = 0, chunkHigh = 0, dustSlot = 0, dustHigh = 0, hits = 0, replaced = 0, lastPuff = -Infinity, checks = 0, together = 0;
  const puffs: { slot: number; grown: number; pos: Vec3 }[] = [];

  function chunk(h: DebrisHit, now: number, level: DebrisLevel, size: number, roll: (salt: number) => number, spread: number, wall: Wall, slab: boolean): void {
    const how = WALL_BREAKS[wall.kind], between = ([lo, hi]: readonly [number, number], r: number) => lo + (hi - lo) * r;
    const n = h.normal, d = normalize(h.dir), out = normalize(sub(d, scale(n, 2 * dot(d, n))));
    const wide = size * between(how.wide, roll(1)), thick = size * between(slab ? how.slab : how.thick, roll(2)), f = basisFromAxis(n);
    const a = roll(3) * Math.PI * 2, off = Math.sqrt(roll(4)) * spread;
    const from = add(add(h.pos, scale(n, (slab ? thick : size) * 0.5 + 0.005)), add(scale(f.u, Math.cos(a) * off), scale(f.v, Math.sin(a) * off)));
    // Away from the wall, towards where the round would have bounced, in a wide fan from where it broke off.
    const fan = add(scale(f.u, Math.cos(a) * (0.25 + 0.8 * roll(5))), scale(f.v, Math.sin(a) * (0.25 + 0.8 * roll(5))));
    const aim = normalize(add(add(scale(n, 1), scale(out, 0.45)), fan));
    // Small ones fly fastest.
    const speed = (1.6 + 3.6 * roll(6) ** 1.5) * (slab ? 0.9 : size > CHECK_FROM_M ? 0.7 : 1) * how.speed * WALL_DEBRIS.speed;
    let v: Vec3 = scale(aim, speed);
    if (n[1] > -0.5) v = add(v, [0, 0.7 * roll(7), 0]);
    const over = thick * (slab ? 0.5 : REST), here = level.floorAt(from[0], from[2]);
    const home = Number.isFinite(here) ? here : from[1] - 6;
    let t = landing(from, v, over, level.floorAt);
    if (t !== null && size >= CHECK_FROM_M) {
      let p = from;
      for (let k = 1; k <= 4 && t !== null && checks < CHECKS_A_STEP; k++) {
        const q = arc(from, v, t * k / 4 - (k === 4 ? 0.01 : 0)); checks++;
        if (level.blocked(p, q)) t = null;
        p = q;
      }
    }
    // Something is in the way: drop by the wall.
    if (t === null) { v = [n[0] * 0.3, Math.min(v[1], 1), n[2] * 0.3]; t = landing(from, v, over, () => home)!; }
    const land = arc(from, v, t), fall = v[1] - GRAVITY * t, up = Math.max(0, -fall) * (0.2 + 0.15 * roll(8)), t2 = 2 * up / GRAVITY;
    // It slides to a stop over the bounce (half its speed x the time), if the floor there is the same one.
    let w: Vec3 = [v[0] * 0.55, up, v[2] * 0.55];
    const end = level.floorAt(land[0] + w[0] * t2 / 2, land[2] + w[2] * t2 / 2);
    if (!(Math.abs(end + over - land[1]) < 0.02)) w = [0, up, 0];
    let axis = normalize([roll(9) - 0.5, roll(10) * 0.5 - 0.25, roll(11) - 0.5 + 1e-4]), spin = (6 + 22 * roll(12)) * Math.min(1, 0.02 / size + 0.4);
    if (slab) {
      // It leaves lying flat in the wall, old face out, and comes to rest flat on the floor: one turn about a level axis
      // from the one to the other, and as many whole ones as its tumbling has time for.
      const lean = Math.acos(Math.min(1, Math.max(-1, n[1]))), all = t + t2 / 2;
      axis = Math.hypot(n[0], n[2]) > 1e-3 ? normalize([n[2], 0, -n[0]]) : normalize([roll(9) - 0.5, 0, roll(11) - 0.5 + 1e-4]);
      spin = (lean + Math.PI * 2 * Math.round(((roll(12) * 2 - 0.7) * 8 * all - lean) / (Math.PI * 2))) / Math.max(all, 1e-3);
    }
    if (chunkHigh === caps.chunks) replaced++;
    chunks.set([...from, now, ...v, t, ...w, t2, ...axis, spin, size, thick, wide, roll(13), ...wall.chunk, how.style + (slab ? SLAB : 0)], chunkAtSlot * CHUNK_STRIDE);
    dirtyChunks.push([chunkAtSlot, 1]);
    chunkHigh = Math.max(chunkHigh, chunkAtSlot + 1);
    chunkAtSlot = (chunkAtSlot + 1) % caps.chunks;
  }
  function puff(h: DebrisHit, now: number, radius: number, k: number, roll: (salt: number) => number, wall: Wall): void {
    if (puffs.length >= PUFFS_A_STEP) {
      let near = puffs[0]!;
      for (const p of puffs) if (len(sub(p.pos, h.pos)) < len(sub(near.pos, h.pos))) near = p;
      // Twice its size at most, however many hits it stands for.
      const grown = Math.min(2, near.grown * 1.06), o = near.slot * DUST_STRIDE + 7;
      dust[o] = dust[o]! * grown / near.grown; near.grown = grown; dirtyDust.push([near.slot, 1]);
      return;
    }
    // A slug's puffs follow one another out of the wall; a pellet's single one hangs close to it.
    const nth = h.kind === 'slug' ? 0 : puffs.length, out = nth / PUFFS_A_STEP * VOLLEY.puffOut;
    const n = h.normal, f = basisFromAxis(n), a = roll(1) * Math.PI * 2, side = (0.15 + 0.5 * roll(2)) * (k || nth ? 1 : 0.4);
    const v = scale(add(scale(n, 0.7 + 0.9 * k + out), add(scale(f.u, Math.cos(a) * side), scale(f.v, Math.sin(a) * side))), WALL_DEBRIS.speed);
    const r = radius * (1 + VOLLEY.puffGrowth * nth) * (0.8 + 0.45 * roll(3)) * WALL_DEBRIS.dustSize;
    const from = add(h.pos, scale(n, r * DUST_START * 0.6));
    dust.set([...from, now, v[0], v[1] + 0.12, v[2], r, roll(4), (0.75 + 0.25 * roll(5)) * WALL_BREAKS[wall.kind].dust, 0, 0, ...wall.dust, 0], dustSlot * DUST_STRIDE);
    dirtyDust.push([dustSlot, 1]); puffs.push({ slot: dustSlot, grown: 1, pos: h.pos });
    dustHigh = Math.max(dustHigh, dustSlot + 1); dustSlot = (dustSlot + 1) % caps.dust; lastPuff = now;
  }

  function spark(h: DebrisHit, now: number, roll: (salt: number) => number): void {
    // Sparks keep to the way the round would have bounced, in a tighter and much faster fan than the chunks.
    const n = h.normal, d = normalize(h.dir), out = sub(d, scale(n, 2 * dot(d, n))), f = basisFromAxis(n), a = roll(1) * Math.PI * 2, wide = 0.15 + 0.95 * roll(2);
    const aim = normalize(add(add(scale(n, 0.45), scale(out, 0.55)), add(scale(f.u, Math.cos(a) * wide), scale(f.v, Math.sin(a) * wide))));
    const along = Math.max(0.08 - dot(aim, n), 0), v = scale(add(aim, scale(n, along)), (3 + 9 * roll(3) ** 1.6) * WALL_DEBRIS.speed), life = 0.12 + 0.28 * roll(4) ** 1.5;
    sparks.set([...add(h.pos, scale(n, 0.008)), now, ...v, life], sparkSlot * SPARK_STRIDE);
    dirtySparks.push([sparkSlot, 1]); sparksOut = Math.max(sparksOut, now + life);
    sparkHigh = Math.max(sparkHigh, sparkSlot + 1); sparkSlot = (sparkSlot + 1) % caps.sparks;
  }

  return {
    chunks, dust, sparks, dirtyChunks, dirtyDust, dirtySparks,
    step() { puffs.length = 0; checks = 0; together = 0; },
    hit(h, now, level) {
      const spec = DEBRIS_HITS[h.kind], id = hits++, wall = h.wall ?? wallOf(undefined, ''), how = WALL_BREAKS[wall.kind];
      const roll = (piece: number) => (salt: number) => markHash(id * 31 + piece, salt + 40);
      const count = Math.round(spec.chunks * how.count * WALL_DEBRIS.count);
      const joins = h.kind === 'slug' ? null : volleyPiece(++together), joined = joins && (joins === 'slab' ? VOLLEY.slabSize : VOLLEY.lumpSize);
      const big = joined ? 1 : spec.big, bigSize = joined ?? spec.bigSize;
      for (let k = 0; k < count; k++) {
        const r = roll(k), slab = k < big, [lo, hi] = slab ? bigSize : spec.size;
        chunk(h, now, level, (lo + (hi - lo) * r(0) ** (slab ? 1 : 1.6)) * (slab ? how.big * WALL_DEBRIS.big : how.size) * WALL_DEBRIS.size, r, spec.spread, wall, slab);
      }
      for (let k = 0; k < spec.puffs; k++) puff(h, now, spec.puff, k, roll(24 + k), wall);
      for (let k = 0, all = Math.round(how.sparks[h.kind] * WALL_DEBRIS.sparks); k < all; k++) spark(h, now, s => markHash(id * 131 + k, s + 80));
    },
    chunkCount: () => chunkHigh,
    dustCount: now => (now - lastPuff < WALL_DEBRIS.dustLifeSec ? dustHigh : 0),
    sparkCount: now => (now < sparksOut ? sparkHigh : 0),
    clear() {
      // Zero size draws nothing.
      chunks.fill(0); dust.fill(0); sparks.fill(0); sparkSlot = sparkHigh = 0; sparksOut = -Infinity; chunkAtSlot = chunkHigh = dustSlot = dustHigh = 0; lastPuff = -Infinity; puffs.length = 0;
      dirtyChunks.length = dirtyDust.length = dirtySparks.length = 0; dirtySparks.push([0, caps.sparks]); dirtyChunks.push([0, caps.chunks]); dirtyDust.push([0, caps.dust]);
    },
    stats(now) {
      let live = 0;
      for (let i = 0; i < dustHigh; i++) if (now - dust[i * DUST_STRIDE + 3]! < WALL_DEBRIS.dustLifeSec) live++;
      let flying = 0;
      for (let i = 0; i < sparkHigh; i++) if (now - sparks[i * SPARK_STRIDE + 3]! < sparks[i * SPARK_STRIDE + 7]!) flying++;
      return { chunks: chunkHigh, dust: live, sparks: flying, replaced, hits };
    },
  };
}

/** Runs the launch code on throwaway pieces, so it is compiled before the first shot: cold, a volley took 3 ms or more. */
export function warmWallDebris(level: DebrisLevel, at: Vec3): void {
  const d = createWallDebris({ chunks: 64, dust: 8, sparks: 32 });
  for (let i = 0; i < 24; i++) { d.step(); d.hit({ pos: add(at, [0, 1, 0]), normal: [0, 0, 1], dir: [0.3, 0.1 * (i % 3), -1], kind: i % 3 ? 'pellet' : 'slug', wall: i % 2 ? wallOf('metal', '') : undefined }, 0, level); }
}

/** Where chunk `i` is at world time `now`, and how far (rad) it still has to turn before it lies flat. */
export function chunkAt(c: Float32Array, i: number, now: number): { pos: Vec3; turn: number } {
  const o = i * CHUNK_STRIDE, g = (k: number) => c[o + k]!, t = Math.max(0, now - g(3)), first = Math.min(t, g(7));
  const s = Math.min(Math.max(t - g(7), 0), g(11)), T = Math.max(g(11), 1e-4), p = arc([g(0), g(1), g(2)], [g(4), g(5), g(6)], first);
  const slide = s - s * s / (2 * T);
  return { pos: [p[0] + g(8) * slide, p[1] + g(9) * s - GRAVITY * s * s / 2, p[2] + g(10) * slide],
    turn: g(15) * (g(7) - first + (T - s) * (T - s) / (2 * T)) };
}

/** Puff `i` at world time `now`: its middle, radius and opacity (before the eye and the walls fade it). */
export function dustAt(d: Float32Array, i: number, now: number): { pos: Vec3; radius: number; opacity: number } {
  const o = i * DUST_STRIDE, g = (k: number) => d[o + k]!, t = now - g(3), u = t / WALL_DEBRIS.dustLifeSec;
  if (!(u >= 0 && u < 1)) return { pos: [g(0), g(1), g(2)], radius: 0, opacity: 0 };
  const go = (1 - Math.exp(-DUST_DRAG * t)) / DUST_DRAG, swell = 1 - (1 - u) ** 3;
  return { pos: [g(0) + g(4) * go, g(1) + g(5) * go, g(2) + g(6) * go], radius: g(7) * (DUST_START + (1 - DUST_START) * swell),
    opacity: WALL_DEBRIS.dustOpacity * g(9) * Math.min(1, u / 0.04) * (1 - u) ** 1.4 };
}

/** Where spark `i` is at world time `now`; it is drawn from here back to where it was STREAK_SEC ago. */
export function sparkAt(s: Float32Array, i: number, now: number): Vec3 {
  const o = i * SPARK_STRIDE, t = Math.max(0, now - s[o + 3]!), go = (1 - Math.exp(-SPARK_DRAG * t)) / SPARK_DRAG;
  return [s[o]! + s[o + 4]! * go, s[o + 1]! + s[o + 5]! * go - GRAVITY * t * t / 2, s[o + 2]! + s[o + 6]! * go];
}
