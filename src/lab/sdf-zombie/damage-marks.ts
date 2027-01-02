// Damage marks, renderer-free: what a round or a blast leaves on the level's surfaces, where, and which marks are kept.
//
// A mark is projected onto the level's own triangles and clipped to them (projectMark), so at a wall's edge or a corner
// it stops with the wall. Marks live in a ring of packed vertices (MarkRing): a fixed number of marks and of vertices,
// the oldest dropped first. A blast marks the nearest few planes round it (blastMarks), each cut to what the blast
// could see (sightLimits), so soot never shows in the next room or behind a pillar.
import type { Vec3 } from './types';
import { add, basisFromAxis, cross, dot, len, normalize, scale, sub } from './vec';
import { clipPolygon } from './blood-surface';
import { markTile } from './mark-atlas';
import type { WallClass } from './wall-class';
import { offsetOf, surfaceTriangles, sweepSurfaces, type MarkHit, type MarkSurface } from './mark-surfaces';

export type MarkKind = 'pellet' | 'slug' | 'round' | 'scorch';

/** Sizes and limits. Half-sizes in metres: the whole decal, chips and dust included (the hole is about a third). */
export const MARKS = {
  pellet: 0.075, round: 0.06, slug: 0.24,
  /** The bite a slab leaves where it broke out of the wall (wall-debris.ts VOLLEY): a slug's hole, this big, for every so many
   *  rounds that land in one step. */
  bite: 0.3, biteEvery: 6,
  /** A mark's size varies by up to this share either way. */
  vary: 0.22,
  /** A round at a shallow angle leaves a longer mark, up to this many times its width. */
  maxStretch: 2.2,
  /** How far a blast leaves soot (m): a plane at distance d gets a disc of radius sqrt(reach^2 - d^2). */
  blastReach: 1.7,
  /** Planes a blast marks at most, nearest first, and the smallest disc worth laying. */
  blastPlanes: 4, blastMin: 0.35,
  /** Soot covers what stands this far (m) in front of or behind its plane: the ribs, panels and rails of one wall. */
  sootDepth: 0.16,
};

/** In a surface's REST frame (mark-surfaces.ts). */
export interface Mark {
  kind: MarkKind; surface: number; pos: Vec3; normal: Vec3; tangent: Vec3;
  /** Half-extents along the tangent and across it. */
  width: number; height: number;
  /** [0, 1): its own shape. */
  seed: number;
  /** 0..1: how strongly it marks (soot fades with distance from the blast). */
  strength: number;
  /** A hole's picture (mark-atlas.ts); -1: soot. */
  tile: number;
}

/** Seeded [0, 1) for mark `n`. Marks never draw from the game's random streams, so a replay is the same with them off. */
export function markHash(n: number, salt: number): number {
  const x = Math.sin(n * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function tangentAt(normal: Vec3, turn: number): Vec3 {
  const f = basisFromAxis(normal), a = turn * Math.PI * 2;
  return add(scale(f.u, Math.cos(a)), scale(f.v, Math.sin(a)));
}

/** Across the planks' length is not known, so the grain runs upright on a wall and along z on a floor. */
function grainAt(n: Vec3): Vec3 {
  const up: Vec3 = Math.abs(n[1]) > 0.7 ? [0, 0, 1] : [0, 1, 0];
  return normalize(sub(up, scale(n, dot(up, n))));
}

/** Whether the `nth` round of a step takes a bite out of what it hits. Steel and flesh only hole. */
export const bites = (nth: number, wall: WallClass): boolean => nth % MARKS.biteEvery === 0 && (wall === 'stone' || wall === 'wood');

/** The mark round number `n` leaves at `hit`, flying along `dir`. */
export function shotMark(surfaces: readonly MarkSurface[], hit: MarkHit, dir: Vec3, kind: Exclude<MarkKind, 'scorch'>, n: number, wall: WallClass = 'stone', bite = false): Mark {
  const d = normalize(dir), into = Math.abs(dot(d, hit.normal));
  // Wood splits along its grain whichever way the round came.
  const stretch = wall === 'wood' ? 1 : Math.min(MARKS.maxStretch, 1 / Math.max(into, 1e-3));
  const slide = sub(d, scale(hit.normal, dot(d, hit.normal)));
  const half = (bite ? MARKS.bite : MARKS[kind]) * (1 + (markHash(n, 1) * 2 - 1) * MARKS.vary);
  // Head on, the hole is turned at random; at an angle it is gouged along the round's path.
  const tangent = wall === 'wood' ? grainAt(hit.normal) : stretch > 1.15 ? normalize(slide) : tangentAt(hit.normal, markHash(n, 2));
  return { kind, surface: hit.surface, pos: sub(hit.pos, offsetOf(surfaces[hit.surface]!)), normal: hit.normal, tangent,
    width: half * stretch, height: half, seed: markHash(n, 3), strength: 1, tile: markTile(wall, bite || kind === 'slug', markHash(n, 4)) };
}

const ROUND = 12;
/** What a blast at `at` marks: the nearest planes round it, each as one soot disc. `n` seeds the shapes. */
export function blastMarks(surfaces: readonly MarkSurface[], at: Vec3, n: number, reach = MARKS.blastReach): Mark[] {
  const dirs: Vec3[] = [[0, -1, 0], [0, 1, 0]];
  for (let k = 0; k < ROUND; k++) { const a = (k / ROUND) * Math.PI * 2; dirs.push([Math.cos(a), 0, Math.sin(a)]);
    dirs.push([Math.cos(a) * 0.77, 0.64, Math.sin(a) * 0.77]); } // what starts above a blast on the floor
  /** `on`: the surfaces met in the plane, every one that moves and one of the fixed (projectMark covers the rest). */
  const planes: { hit: MarkHit; dist: number; on: number[] }[] = [];
  const join = (on: number[], id: number) => {
    if (!on.some(s => s === id || (!surfaces[s]!.own && !surfaces[id]!.own))) on.push(id);
  };
  for (const dir of dirs) {
    const hit = sweepSurfaces(surfaces, at, add(at, scale(dir, reach)));
    if (!hit) continue;
    const dist = dot(sub(at, hit.pos), hit.normal);
    const same = planes.find(p => dot(p.hit.normal, hit.normal) > 0.95 && Math.abs(dot(sub(hit.pos, p.hit.pos), hit.normal)) < MARKS.sootDepth);
    if (!same) { planes.push({ hit, dist, on: [hit.surface] }); continue; }
    join(same.on, hit.surface);
    if (hit.t < same.hit.t) { same.hit = hit; same.dist = dist; }
  }
  const out: Mark[] = [];
  let laid = 0;
  for (const { hit, dist, on } of planes.sort((a, b) => a.dist - b.dist || a.hit.surface - b.hit.surface)) {
    if (laid >= MARKS.blastPlanes) break;
    // Straight across from the blast if the plane is there; otherwise (past its edge) where the ray met it.
    const foot = sub(at, scale(hit.normal, dist)), across = sweepSurfaces(surfaces, at, sub(foot, scale(hit.normal, MARKS.sootDepth)));
    const centred = across !== null && dot(across.normal, hit.normal) > 0.95 && Math.abs(dot(sub(across.pos, foot), hit.normal)) < MARKS.sootDepth;
    if (centred) join(on, across.surface);
    const centre = centred ? across : hit, d = centred ? dist : len(sub(hit.pos, at)), k = n + laid;
    const half = Math.sqrt(Math.max(0, reach * reach - d * d)) * (1 - markHash(k, 1) * 0.15);
    if (half < MARKS.blastMin) continue;
    laid++;
    for (const surface of on) out.push({ kind: 'scorch', surface, pos: sub(centre.pos, offsetOf(surfaces[surface]!)), normal: centre.normal,
      tangent: tangentAt(centre.normal, markHash(k, 2)), width: half, height: half, seed: markHash(k, 3), strength: 1 - 0.6 * (d / reach), tile: -1 });
  }
  return out;
}

/** Where the ray 0 -> `d` first meets a front face of `near` (9 floats a triangle: corner, two edges), or 1. */
function firstHit(near: readonly number[], d: Vec3): number {
  const [dx, dy, dz] = d;
  let best = 1;
  for (let i = 0; i < near.length; i += 9) {
    const ax = near[i]!, ay = near[i + 1]!, az = near[i + 2]!, ux = near[i + 3]!, uy = near[i + 4]!, uz = near[i + 5]!, vx = near[i + 6]!, vy = near[i + 7]!, vz = near[i + 8]!;
    const px = dy * vz - dz * vy, py = dz * vx - dx * vz, pz = dx * vy - dy * vx, det = ux * px + uy * py + uz * pz;
    if (det < 1e-9) continue;
    const u = -(ax * px + ay * py + az * pz);
    if (u < 0 || u > det) continue;
    const qx = az * uy - ay * uz, qy = ax * uz - az * ux, qz = ay * ux - ax * uy, w = dx * qx + dy * qy + dz * qz;
    if (w < 0 || u + w > det) continue;
    const t = (vx * qx + vy * qy + vz * qz) / det;
    if (t >= 0 && t < best) best = t;
  }
  return best;
}

export const SIGHT_RAYS = 32;
/** Sight runs just above the relief the soot covers. */
const SIGHT_LIFT = MARKS.sootDepth + 0.01;
/** How far the mark can spread each way (SIGHT_RAYS directions from the tangent, as shares of its half-extents) before
 *  something standing on the surface stops it: a wall, a pillar, a door. Null when nothing does. */
export function sightLimits(surfaces: readonly MarkSurface[], m: Mark): number[] | null {
  const v = cross(m.normal, m.tangent), o = offsetOf(surfaces[m.surface]!), from = add(add(m.pos, o), scale(m.normal, SIGHT_LIFT));
  // The triangles near it once, flat (corner, two edges), then every ray against those: no allocation per test.
  const size = Math.max(m.width, m.height), e: Vec3 = [0, 1, 2].map(k => size * Math.sqrt(Math.max(0, 1 - m.normal[k]! ** 2)) + 0.01) as unknown as Vec3;
  const near: number[] = [];
  for (const s of surfaces) {
    if (s.gone) continue;
    const at = offsetOf(s), c = sub(from, at);
    surfaceTriangles(s, sub(c, e), add(c, e), (p, q, d) => {
      near.push(p[0] + at[0] - from[0], p[1] + at[1] - from[1], p[2] + at[2] - from[2], q[0] - p[0], q[1] - p[1], q[2] - p[2], d[0] - p[0], d[1] - p[1], d[2] - p[2]);
    });
  }
  const out: number[] = [];
  let cut = false;
  for (let k = 0; k < SIGHT_RAYS; k++) {
    const a = (k / SIGHT_RAYS) * Math.PI * 2;
    const ray = add(scale(m.tangent, Math.cos(a) * m.width), scale(v, Math.sin(a) * m.height)), t = firstHit(near, ray);
    // A centimetre more, so the soot meets the wall rather than stopping short of it.
    out.push(t < 1 ? Math.min(1, t + 0.01 / len(ray)) : 1);
    if (t < 1) cut = true;
  }
  return cut ? out : null;
}

/** Keep the side of the line a -> b (through the origin's plane, z ignored) that is on its left. */
function clipLeft(polygon: Vec3[], ax: number, ay: number, bx: number, by: number): Vec3[] {
  const out: Vec3[] = [], side = (p: Vec3) => (bx - ax) * (p[1] - ay) - (by - ay) * (p[0] - ax);
  for (let k = 0; k < polygon.length; k++) {
    const p = polygon[k]!, q = polygon[(k + 1) % polygon.length]!, dp = side(p), dq = side(q);
    if (dp >= 0) out.push(p);
    if ((dp >= 0) !== (dq >= 0)) out.push(add(p, scale(sub(q, p), dp / (dp - dq))));
  }
  return out;
}

/** Floats per vertex: position 3, uv 2, data 4 (tile or -1 for soot, seed, a hole's stretch or soot's strength, half-size), normal 3, tangent 3. */
export const MARK_STRIDE = 15;
const DEPTH = 0.025, LIFT = 0.0015;

/** The mark as packed triangles in its surface's rest frame, clipped to the level's triangles; empty when it lies on
 *  none. A mark on fixed level spreads over every fixed surface in its plane (two floor meshes meeting under it); one
 *  on a surface that moves stays on that surface. */
export function projectMark(surfaces: readonly MarkSurface[], m: Mark, limits: readonly number[] | null = null): number[] {
  const u = m.tangent, n = m.normal, v = cross(n, u), home = surfaces[m.surface]!, depth = m.kind === 'scorch' ? MARKS.sootDepth : DEPTH;
  const e = [0, 1, 2].map(k => Math.abs(u[k]!) * m.width + Math.abs(v[k]!) * m.height + Math.abs(n[k]!) * depth) as unknown as Vec3;
  const min = sub(m.pos, e), max = add(m.pos, e), out: number[] = [];
  const emit = (polygon: Vec3[], norm: Vec3) => {
    for (let k = 1; k + 1 < polygon.length; k++) for (const p of [polygon[0]!, polygon[k]!, polygon[k + 1]!]) {
      const at = add(add(m.pos, scale(norm, LIFT)), add(scale(u, p[0]), add(scale(v, p[1]), scale(n, p[2]))));
      out.push(at[0], at[1], at[2], p[0] / m.width, p[1] / m.height, m.tile, m.seed, m.tile < 0 ? m.strength : m.width / m.height, m.height,
        norm[0], norm[1], norm[2], u[0], u[1], u[2]);
    }
  };
  // The shape a mark is cut to: its square, or the fan of what its centre can see.
  const rim = limits?.map((t, k) => {
    const a = (k / limits.length) * Math.PI * 2, r = t >= 1 ? 1 / Math.cos(Math.PI / limits.length) : t;
    return [Math.cos(a) * m.width * r, Math.sin(a) * m.height * r] as const;
  });
  for (const s of home.own ? [home] : surfaces) {
    if (s !== home && (s.own || s.gone)) continue;
    surfaceTriangles(s, min, max, (a, b, c, norm) => {
      if (dot(norm, n) < 0.8) return;
      const local = [a, b, c].map(p => { const r = sub(p, m.pos); return [dot(r, u), dot(r, v), dot(r, n)] as Vec3; });
      const polygon = clipPolygon(local, [-m.width, -m.height, -depth], [m.width, m.height, depth]);
      if (polygon.length < 3) return;
      if (!rim) { emit(polygon, norm); return; }
      for (let k = 0; k < rim.length; k++) {
        const p = rim[k]!, q = rim[(k + 1) % rim.length]!;
        // Most wedges miss most triangles: every corner right of one edge means nothing is left.
        if (polygon.every(c => p[0] * c[1] - p[1] * c[0] < 0) || polygon.every(c => q[0] * c[1] - q[1] * c[0] > 0)) continue;
        const wedge = clipLeft(clipLeft(clipLeft(polygon, 0, 0, p[0], p[1]), p[0], p[1], q[0], q[1]), q[0], q[1], 0, 0);
        if (wedge.length >= 3) emit(wedge, norm);
      }
    });
  }
  return out;
}

interface Slot { start: number; count: number; surface: number; amount: number; rest: Float32Array | null }
export interface MarkRing {
  /** Packed vertices, MARK_STRIDE floats each; a dropped mark's are all zero (no area, never drawn). */
  readonly data: Float32Array;
  /** Vertex ranges [start, count] changed since the view last emptied it. */
  dirty: [number, number][];
  /** Vertices ever used: what has to be drawn. */
  high: number;
  live(): number;
  dropped(): number;
  /** Add a mark's packed vertices; `slide` is set for a surface that moves, `amount` its travel now. False if it has
   *  none or could never fit. */
  add(packed: readonly number[], surface: number, slide: Vec3 | null, amount: number): boolean;
  /** Move the marks on a sliding surface to where it stands now. */
  move(surface: number, slide: Vec3, amount: number): void;
  /** Drop every mark on a surface. */
  clearSurface(surface: number): void;
  clear(): void;
}

/** A ring of at most `maxMarks` marks in `maxVertices` vertices: a new mark drops as many of the oldest as it needs.
 *  `data` may be a stretch of a larger buffer (maxVertices x MARK_STRIDE floats). */
export function createMarkRing(maxMarks: number, maxVertices: number, data = new Float32Array(maxVertices * MARK_STRIDE)): MarkRing {
  const slots: Slot[] = [];
  let head = 0, dropped = 0;
  const wipe = (s: Slot) => {
    if (!s.count) return;
    data.fill(0, s.start * MARK_STRIDE, (s.start + s.count) * MARK_STRIDE);
    ring.dirty.push([s.start, s.count]);
    s.count = 0; s.rest = null;
  };
  const dropOldest = () => { const s = slots.shift()!; if (s.count) dropped++; wipe(s); };
  const place = (s: Slot, slide: Vec3, amount: number) => {
    for (let i = 0; i < s.count; i++) for (let k = 0; k < 3; k++) data[(s.start + i) * MARK_STRIDE + k] = s.rest![i * 3 + k]! + slide[k]! * amount;
    s.amount = amount;
  };
  const ring: MarkRing = {
    data, dirty: [], high: 0,
    live: () => slots.reduce((n, s) => n + (s.count ? 1 : 0), 0),
    dropped: () => dropped,
    add(packed, surface, slide, amount) {
      const count = packed.length / MARK_STRIDE;
      if (count === 0 || count > maxVertices) return false;
      // The oldest slot always sits at or after the head, so dropping from the front frees the space ahead of it.
      if (head + count > maxVertices) {
        while (slots.length && slots[0]!.start >= head) dropOldest();
        head = 0;
      }
      while (slots.length && (slots.length >= maxMarks || (slots[0]!.start >= head && slots[0]!.start < head + count))) dropOldest();
      data.set(packed, head * MARK_STRIDE);
      const s: Slot = { start: head, count, surface, amount: 0, rest: null };
      if (slide) {
        s.rest = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) s.rest[i * 3 + k] = packed[i * MARK_STRIDE + k]!;
        place(s, slide, amount);
      }
      slots.push(s); ring.dirty.push([head, count]);
      head += count; ring.high = Math.max(ring.high, head);
      return true;
    },
    move(surface, slide, amount) {
      for (const s of slots) if (s.surface === surface && s.count && s.rest && s.amount !== amount) {
        place(s, slide, amount); ring.dirty.push([s.start, s.count]);
      }
    },
    clearSurface(surface) { for (const s of slots) if (s.surface === surface) wipe(s); },
    clear() { for (const s of slots) wipe(s); slots.length = 0; head = 0; dropped = 0; },
  };
  return ring;
}
