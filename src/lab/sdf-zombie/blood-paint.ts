// Blood paint (spec docs/superpowers/specs/2026-12-09-blood-paint-design.md part 2): stamps baked into
// world-space tiles. Since "Revision 2026-12-10: bake the old look" a stamp is the old stain's mask. Pure; no three. Phase A: floor tiles only; at maxTiles new
// tiles are dropped (fade and reuse is phase B). The texel store is the CPU copy the view uploads from: R the old
// stain's coverage x (0.55 + 0.45 x thickness), G the time it landed (0 = long ago, 1..255 = base + G x 0.25 s),
// which only drives the fade-in: paint never dries.
import type { Vec3 } from './types';
import { PAINT_MIN_NY, type Stamp } from './blood-spatter';
import { MASK_BANK, MASK_REACH, maskSprite, maskSpriteJob } from './blood-paint-mask';
import { clipPolygon, queryTriangles, type TriangleIndex } from './blood-surface';
import { add, cross, dot, len, normalize, scale, sub } from './vec';

export const PAINT = {
  tile: 0.5, res: 128, heightStep: 0.05, timeStep: 0.25,
  /** A tile painted more than this long after its base is rebased to `rebaseTo` seconds before now. */
  rebaseAfter: 63, rebaseTo: 62,
  /** 256 layers (8 MB, CPU and GPU) up front: a store that reaches 1,024 grows at most twice, each a whole-texture
   *  upload (a GPU-side copy of the old layers is phase B). Clamped to maxTiles, so a 256-layer device never grows. */
  initialLayers: 256, maxTiles: 1024,
  /** New R (0..255) at or above which a texel's landing time is refreshed. */
  wetThreshold: 13,
};

export interface TileFrame {
  kind: 'floor'; i: number; j: number; h: number;
  /** World corner of the tile, and the in-plane axes u (texel x) and v (texel y). */
  origin: Vec3; u: Vec3; v: Vec3; normal: Vec3;
}
export interface Tile { key: string; layer: number; frame: TileFrame; lastPainted: number }
export interface PaintStore {
  res: number; tileSize: number; maxTiles: number;
  /** Layers allocated in `texels`. */
  capacity: number;
  /** capacity x res x res x 2 bytes. */
  texels: Uint8Array;
  /** Per layer, seconds: the time G counts from. Sized maxTiles so it never moves. */
  base: Float32Array;
  tiles: Map<string, Tile>;
  byLayer: Tile[];
  dirty: Set<number>; added: Tile[]; grew: boolean;
  stamps: number; dropped: number; texelWrites: number; grows: number;
  /** Brush evaluations (texels inside a stamp's reach ellipse); texelWrites / brushEvals is the work efficiency. */
  brushEvals: number;
}

export function createPaintStore(opts: Partial<{ initialLayers: number; maxTiles: number; res: number; tile: number }> = {}): PaintStore {
  const res = opts.res ?? PAINT.res, maxTiles = opts.maxTiles ?? PAINT.maxTiles;
  const capacity = Math.max(1, Math.min(maxTiles, opts.initialLayers ?? PAINT.initialLayers));
  return {
    res, tileSize: opts.tile ?? PAINT.tile, maxTiles, capacity,
    texels: new Uint8Array(capacity * res * res * 2), base: new Float32Array(maxTiles),
    tiles: new Map(), byLayer: [], dirty: new Set(), added: [], grew: false,
    stamps: 0, dropped: 0, texelWrites: 0, grows: 0, brushEvals: 0,
  };
}

export function floorFrameAt(i: number, j: number, y: number, tile = PAINT.tile): TileFrame {
  const h = Math.round(y / PAINT.heightStep);
  return { kind: 'floor', i, j, h, origin: [i * tile, h * PAINT.heightStep, j * tile], u: [1, 0, 0], v: [0, 0, 1], normal: [0, 1, 0] };
}
export function floorFrame(pos: Vec3, tile = PAINT.tile): TileFrame {
  return floorFrameAt(Math.floor(pos[0] / tile), Math.floor(pos[2] / tile), pos[1], tile);
}
export const frameKey = (f: TileFrame): string => `f:${f.i}:${f.j}:${f.h}`;

function grow(s: PaintStore): void {
  const capacity = Math.min(s.maxTiles, Math.max(s.capacity + 1, s.capacity * 2));
  const texels = new Uint8Array(capacity * s.res * s.res * 2);
  texels.set(s.texels);
  s.texels = texels; s.capacity = capacity; s.grew = true; s.grows++;
}

/** The tile for a frame, made (base = clock) if new; null when the budget is full. */
export function ensureTile(s: PaintStore, frame: TileFrame, clock: number): Tile | null {
  const key = frameKey(frame);
  const old = s.tiles.get(key); if (old) return old;
  if (s.byLayer.length >= s.maxTiles) { s.dropped++; return null; }
  const layer = s.byLayer.length;
  if (layer >= s.capacity) grow(s);
  const tile: Tile = { key, layer, frame, lastPainted: clock };
  s.base[layer] = clock; s.tiles.set(key, tile); s.byLayer.push(tile); s.added.push(tile); s.dirty.add(layer);
  return tile;
}

/** Move a tile's base up to `clock - rebaseTo`, shifting its G values down; any that reach 0 are simply old. */
export function rebaseTile(s: PaintStore, layer: number, clock: number): void {
  const steps = Math.ceil((clock - PAINT.rebaseTo - s.base[layer]!) / PAINT.timeStep);
  if (steps <= 0) return;
  s.base[layer] = s.base[layer]! + steps * PAINT.timeStep;
  const start = layer * s.res * s.res * 2, end = start + s.res * s.res * 2;
  for (let k = start + 1; k < end; k += 2) { const g = s.texels[k]!; if (g) s.texels[k] = g > steps ? g - steps : 0; }
  s.dirty.add(layer);
}

/** The G value for blood landing now on this layer (1..255), rebasing the tile first if it must. Fresh paint
 *  (`repaint` false) rounds up, so its age starts just under 0 and the shader fades it in; paint over paint
 *  (`repaint` true) rounds down, so its age is already >= 0 and old blood does not blink out. */
export function encodeWet(s: PaintStore, layer: number, clock: number, repaint = false): number {
  if (clock - s.base[layer]! > PAINT.rebaseAfter) rebaseTile(s, layer, clock);
  const x = (clock - s.base[layer]!) / PAINT.timeStep;
  const steps = repaint ? Math.floor(x) : Math.ceil(x - 1e-9);
  return Math.min(255, Math.max(1, steps));
}

/** Seconds since blood landed on that texel (what the shader computes), or null for long ago (G = 0). */
export function wetAge(s: PaintStore, layer: number, g: number, clock: number): number | null {
  return g === 0 ? null : clock - (s.base[layer]! + g * PAINT.timeStep);
}

export function takeChanges(s: PaintStore): { added: Tile[]; dirty: number[]; grew: boolean } {
  const out = { added: s.added, dirty: [...s.dirty], grew: s.grew };
  s.added = []; s.dirty.clear(); s.grew = false;
  return out;
}

export function clearPaint(s: PaintStore): void {
  s.texels.fill(0); s.base.fill(0); s.tiles.clear(); s.byLayer.length = 0;
  s.dirty.clear(); s.added = []; s.grew = false; s.stamps = 0; s.dropped = 0; s.texelWrites = 0; s.brushEvals = 0;
}

export function blendThickness(old: number, add: number): number {
  return Math.min(255, Math.round(Math.max(old, add) + 0.25 * Math.min(old, add)));
}

/** The tile for floor cell (i, j) at height y: the one in y's own bucket, else a neighbouring bucket whose plane is
 *  within half a step of y (so a floor sitting on a bucket edge is one tile), else a new one. Null if over budget. */
export function floorTileFor(s: PaintStore, i: number, j: number, y: number, clock: number): Tile | null {
  const h = Math.round(y / PAINT.heightStep);
  const exact = s.tiles.get(`f:${i}:${j}:${h}`);
  if (exact) return exact;
  for (const n of [h - 1, h + 1]) {
    if (Math.abs(n * PAINT.heightStep - y) > PAINT.heightStep / 2 + 1e-3) continue;
    const near = s.tiles.get(`f:${i}:${j}:${n}`);
    if (near) return near;
  }
  return ensureTile(s, floorFrameAt(i, j, y, s.tileSize), clock);
}

/** Bake one stamp: the old stain mask (blood-paint-mask.ts, sampled from its sprite bank) in the old decal's frame,
 *  x along `dir` over `width` and y across (cross(normal, dir)) over `height`, written as R = 255 x coverage x
 *  (0.55 + 0.45 x thickness). Phase A paints floors only; returns false (nothing written) for any other kind or no
 *  texel. */
export function paintStamp(s: PaintStore, stamp: Stamp, clock: number): boolean {
  if (stamp.kind !== 'floor') return false;
  const T = s.tileSize, res = s.res, W = stamp.width, H = stamp.height, sprite = maskSprite(stamp.seed, stamp.look);
  const [px, py, pz] = stamp.pos;
  const dl = Math.hypot(stamp.dir[0], stamp.dir[2]) || 1, ux = stamp.dir[0] / dl, uz = stamp.dir[2] / dl;
  // the old decal's axes on a floor: u = dir, v = cross(up, u) = (uz, -ux). A texel at offset (wx, wz) from the
  // impact point is a = wx ux + wz uz along, b = wx uz - wz ux across
  // the AABB of the ellipse the mask lives in (semi-axes MASK_REACH W along u, MASK_REACH H along v)
  const ex = MASK_REACH * Math.hypot(ux * W, uz * H), ez = MASK_REACH * Math.hypot(uz * W, ux * H);
  const minX = px - ex, maxX = px + ex, minZ = pz - ez, maxZ = pz + ez;
  const iW = 1 / W, iH = 1 / H, step = T / res;
  const N = sprite.size, sd = sprite.data, half = 0.5 * N, dfx = step * ux * iW * half, dfy = step * uz * iH * half;
  let evals = 0, writes = 0, texels = s.texels;
  for (let i = Math.floor(minX / T); i <= Math.floor(maxX / T); i++) {
    for (let j = Math.floor(minZ / T); j <= Math.floor(maxZ / T); j++) {
      const x0 = i * T, z0 = j * T;
      const tz0 = Math.max(0, Math.floor(((minZ - z0) / T) * res)), tz1 = Math.min(res - 1, Math.floor(((maxZ - z0) / T) * res));
      let tile: Tile | null | undefined, g = 0, gOver = 0, rowBase = 0;
      for (let tz = tz0; tz <= tz1 && tile !== null; tz++) {
        const wz = z0 + (tz + 0.5) * step - pz;
        // this row's texels inside the ellipse (a / W)^2 + (b / H)^2 <= MASK_REACH^2 (the mask is empty past it):
        // a = A wx + B, b = C wx + D, so q2 wx^2 + 2 q1 wx + q0 <= 0
        const A = ux * iW, B = wz * uz * iW, C = uz * iH, D = -wz * ux * iH;
        const q2 = A * A + C * C, q1 = A * B + C * D, q0 = B * B + D * D - MASK_REACH * MASK_REACH;
        const disc = q1 * q1 - q2 * q0;
        if (disc < 0) continue;
        const root = Math.sqrt(disc), lo = (-q1 - root) / q2, hi = (-q1 + root) / q2;
        const tx0 = Math.max(0, Math.ceil((lo + px - x0) / step - 0.5)), tx1 = Math.min(res - 1, Math.floor((hi + px - x0) / step - 0.5));
        // sprite coordinates are linear in tx: f = (p + 1) N / 2 - 0.5 (sampleSprite's bilinear, inlined; inside
        // the reach ellipse they stay within the sprite's texel centres)
        const wx0 = x0 + 0.5 * step - px, fx0 = ((wx0 * ux + wz * uz) * iW + 1) * half - 0.5, fy0 = ((wx0 * uz - wz * ux) * iH + 1) * half - 0.5;
        evals += Math.max(0, tx1 - tx0 + 1);
        for (let tx = tx0; tx <= tx1; tx++) {
          const fx = fx0 + tx * dfx, fy = fy0 + tx * dfy;
          if (fx < 0 || fy < 0 || fx >= N - 1 || fy >= N - 1) continue;
          const sx = Math.floor(fx), sy = Math.floor(fy), ax = fx - sx, ty = fy - sy, r0 = sy * N + sx, r1 = r0 + N;
          const top = sd[r0]! + (sd[r0 + 1]! - sd[r0]!) * ax, bot = sd[r1]! + (sd[r1 + 1]! - sd[r1]!) * ax;
          const add = Math.round((top + (bot - top) * ty) * 255);
          if (add <= 0) continue;
          if (tile === undefined) {
            // made on the first texel that gets paint, so a corner of the bounds costs no tile
            tile = floorTileFor(s, i, j, py, clock);
            // budget full: this tile's part of the stamp is lost and the rest still paints (the stamp counts as
            // painted, so it gets no stain). Acceptable in phase A; phase B fades and reuses old tiles instead
            if (tile === null) break;
            tile.lastPainted = clock; g = encodeWet(s, tile.layer, clock); gOver = encodeWet(s, tile.layer, clock, true);
            rowBase = tile.layer * res * res; texels = s.texels; // a new tile may have grown the store
            s.dirty.add(tile.layer);
          }
          const k = (rowBase + tz * res + tx) * 2, old = texels[k]!;
          texels[k] = old === 0 ? add : blendThickness(old, add);
          // fresh paint on clean floor gets this moment's time (and fades in); a weak add over old paint keeps its
          // time; a strong one refreshes it with an age >= 0, so it does not fade in again
          // (paint still fading in, a later G, keeps its fade)
          if (old === 0) texels[k + 1] = g;
          else if (add >= PAINT.wetThreshold) texels[k + 1] = Math.max(texels[k + 1]!, gOver);
          writes++;
        }
      }
    }
  }
  s.brushEvals += evals; s.texelWrites += writes;
  if (writes === 0) return false;
  s.stamps++;
  return true;
}

/** Ready stamping before play: every brush sprite, then WARM_STAMPS scratch stamps of both looks so the engine has
 *  compiled paintStamp. Scratch bench (Node 22, the paint store allocated first, as in the game): no warm-up, the
 *  first stamp took ~15 ms and the next few 5 to 6 ms; sprites only, the first few 4.5 to 5.5 ms; sprites and 48
 *  stamps, no stamp of the first slug over 2 ms and steady state ~0.3 ms a stamp. ~75 to 150 ms in all, so the game
 *  spreads it over frames (createPaintWarmup). */
export const WARM_STAMPS = 48;

/** The warm-up in time-boxed steps, one a frame: each step works until `budgetMs` (1.5) has gone, building sprites a
 *  row at a time (at least one row), then, the bank full, scratch stamps (at least one), smallest first so a
 *  cold paintStamp's first calls are cheap. step() returns true once everything is warm. */
export function createPaintWarmup(opts: { budgetMs?: number; now?: () => number } = {}): { step(): boolean; done(): boolean } {
  const budgetMs = opts.budgetMs ?? 1.5, now = opts.now ?? (() => performance.now());
  const looks = ['wet', 'smear'] as const;
  let bucket = 0, stamped = 0, store: PaintStore | null = null;
  let job: ReturnType<typeof maskSpriteJob> = null;
  const done = () => stamped >= WARM_STAMPS;
  return {
    done,
    step() {
      if (done()) return true;
      const t0 = now(), left = () => budgetMs - (now() - t0);
      while (bucket < MASK_BANK.buckets * 2) {
        job ??= maskSpriteJob((Math.floor(bucket / 2) + 0.5) / MASK_BANK.buckets, looks[bucket % 2]!);
        // null: already built (by a stamp); else a band of rows within what is left of the budget
        if (!job || job.step(Math.max(0, left()), now)) { job = null; bucket++; }
        if (left() <= 0) return false;
      }
      store ??= createPaintStore({ initialLayers: 16, maxTiles: 16 });
      do {
        // sizes rise in four groups of 12 (0.075, 0.155, 0.235, 0.315 m), the looks alternate
        const k = stamped, r = 0.075 + Math.floor((k * 4) / WARM_STAMPS) * 0.08, look = looks[k % 2]!, a = k * 2.4;
        paintStamp(store, { pos: [0.75, 0, 0.75], normal: [0, 1, 0], kind: 'floor', dir: [Math.cos(a), 0, Math.sin(a)],
          width: r * (look === 'smear' ? 2.4 : 1.15), height: r, look, seed: (k * 0.618) % 1 }, k * 0.1);
        stamped++;
      } while (!done() && left() > 0);
      if (done()) store = null;
      return done();
    },
  };
}

/** The whole warm-up at once (tests and benches). */
export function warmPaint(): void {
  const w = createPaintWarmup({ budgetMs: Infinity });
  while (!w.step()) { /* next step */ }
}

export interface OverlaySoup { positions: number[]; normals: number[]; uvs: number[]; tangents: number[] }
export const emptyOverlay = (): OverlaySoup => ({ positions: [], normals: [], uvs: [], tangents: [] });

/** Append the triangles of a world-space receiver index that lie in a tile, clipped to its square: what the
 *  view draws the tile's paint on. Faces must face the tile's normal (dot >= PAINT_MIN_NY) and lie within 3 cm of its
 *  plane. Lifted 1.5 mm off the surface, as the geometry stains are. */
export function tileOverlay(index: TriangleIndex, f: TileFrame, tile: number, out: OverlaySoup): void {
  const depth = 0.03, o = f.origin;
  const corner = add(o, add(scale(f.u, tile), scale(f.v, tile)));
  const min: Vec3 = [Math.min(o[0], corner[0]) - depth, Math.min(o[1], corner[1]) - depth, Math.min(o[2], corner[2]) - depth];
  const max: Vec3 = [Math.max(o[0], corner[0]) + depth, Math.max(o[1], corner[1]) + depth, Math.max(o[2], corner[2]) + depth];
  queryTriangles(index, min, max, (a, b, c) => {
    const norm = normalize(cross(sub(b, a), sub(c, a)));
    if (dot(norm, f.normal) < PAINT_MIN_NY) return;
    const local = [a, b, c].map(p => { const r = sub(p, o); return [dot(r, f.u), dot(r, f.v), dot(r, f.normal)] as Vec3; });
    const poly = clipPolygon(local, [0, 0, -depth], [tile, tile, depth]);
    for (let k = 1; k + 1 < poly.length; k++) {
      const tri = [poly[0]!, poly[k]!, poly[k + 1]!];
      // the clipper can emit coincident or collinear points; a zero-area triangle draws nothing
      if (len(cross(sub(tri[1]!, tri[0]!), sub(tri[2]!, tri[0]!))) < 1e-10) continue;
      for (const p of tri) {
        const at = add(o, add(scale(f.u, p[0]), add(scale(f.v, p[1]), scale(f.normal, p[2]))));
        out.positions.push(...add(at, scale(norm, 0.0015)));
        out.normals.push(...norm); out.tangents.push(...f.u);
        out.uvs.push(p[0] / tile, p[1] / tile);
      }
    }
  });
}
