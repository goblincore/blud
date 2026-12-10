// Blood paint (spec docs/superpowers/specs/2026-12-09-blood-paint-design.md part 2): stamps baked into
// world-space tiles. Pure; no three. Phase A: floor tiles only; at maxTiles new tiles are dropped (fade and
// reuse is phase B). The texel store is the CPU copy the view uploads from: R thickness, G wet time
// (0 = dry, 1..255 = base + G x 0.25 s).
import type { Vec3 } from './types';
import { spatterHash, type Stamp } from './blood-spatter';
import { clipPolygon, queryTriangles, type TriangleIndex } from './blood-surface';
import { add, cross, dot, len, normalize, scale, sub } from './vec';

export const PAINT = {
  tile: 0.5, res: 128, heightStep: 0.05, timeStep: 0.25,
  /** A tile painted more than this long after its base is rebased to `rebaseTo` seconds before now. */
  rebaseAfter: 63, rebaseTo: 62,
  initialLayers: 64, maxTiles: 1024,
  /** New thickness (0..255) at or above which a texel's wet time is refreshed. */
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
}

export function createPaintStore(opts: Partial<{ initialLayers: number; maxTiles: number; res: number; tile: number }> = {}): PaintStore {
  const res = opts.res ?? PAINT.res, maxTiles = opts.maxTiles ?? PAINT.maxTiles;
  const capacity = Math.min(maxTiles, opts.initialLayers ?? PAINT.initialLayers);
  return {
    res, tileSize: opts.tile ?? PAINT.tile, maxTiles, capacity,
    texels: new Uint8Array(capacity * res * res * 2), base: new Float32Array(maxTiles),
    tiles: new Map(), byLayer: [], dirty: new Set(), added: [], grew: false,
    stamps: 0, dropped: 0, texelWrites: 0, grows: 0,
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
  const capacity = Math.min(s.maxTiles, s.capacity * 2);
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

/** Move a tile's base up to `clock - rebaseTo`, shifting its G values down; any that reach 0 are dry. */
export function rebaseTile(s: PaintStore, layer: number, clock: number): void {
  const steps = Math.ceil((clock - PAINT.rebaseTo - s.base[layer]!) / PAINT.timeStep);
  if (steps <= 0) return;
  s.base[layer] = s.base[layer]! + steps * PAINT.timeStep;
  const start = layer * s.res * s.res * 2, end = start + s.res * s.res * 2;
  for (let k = start + 1; k < end; k += 2) { const g = s.texels[k]!; if (g) s.texels[k] = g > steps ? g - steps : 0; }
  s.dirty.add(layer);
}

/** The G value for blood landing now on this layer (1..255), rebasing the tile first if it must. */
export function encodeWet(s: PaintStore, layer: number, clock: number): number {
  if (clock - s.base[layer]! > PAINT.rebaseAfter) rebaseTile(s, layer, clock);
  const steps = Math.ceil((clock - s.base[layer]!) / PAINT.timeStep - 1e-9);
  return Math.min(255, Math.max(1, steps));
}

/** Seconds since that texel was wet (what the shader computes), or null for dry (G = 0). */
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
  s.dirty.clear(); s.added = []; s.grew = false; s.stamps = 0; s.dropped = 0; s.texelWrites = 0;
}

/** Thickness profile of a disc at distance d (in radii): a soft rim, a thick core. 0 outside. */
function blob(d: number): number {
  const e = 1 - d;
  if (e <= 0) return 0;
  return Math.min(1, e / 0.12) * (0.35 + 0.65 * Math.sqrt(e));
}

/** Thickness 0..1 of a stamp at (a, b) metres from its impact point: a along `dir`, b across it. */
export function brushAt(s: Pick<Stamp, 'radius' | 'shape' | 'length' | 'seed'>, a: number, b: number): number {
  const r = s.radius, seed = s.seed, key = seed * 9973;
  const theta = Math.atan2(b, a);
  const ragged = 1 + 0.12 * Math.sin(theta * 5 + seed * 40) + 0.07 * Math.sin(theta * 9 - seed * 23)
    + 0.035 * Math.sin(theta * 17 + seed * 7);
  let value = blob(Math.hypot(a, b) / (r * ragged));
  const streak = s.shape === 'streak';
  if (streak && a > 0 && a < s.length) {
    const p = a / s.length;
    const w = r * (1 - 0.75 * p) * (1 + 0.1 * Math.sin((a / r) * 7 + seed * 31));
    value = Math.max(value, blob(Math.abs(b) / w) * (1 - 0.6 * p));
  }
  const count = 2 + Math.floor(spatterHash(key, 3) * 4); // 2..5 satellites
  for (let k = 0; k < count; k++) {
    const h1 = spatterHash(key + k, 5), h2 = spatterHash(key + k, 6), h3 = spatterHash(key + k, 7);
    // a splat throws them all round; a streak throws them on ahead, within ±0.5 rad of dir
    const ang = streak ? (h1 - 0.5) : h1 * Math.PI * 2;
    const dist = streak ? s.length + r * (0.3 + h2) : r * (1.3 + 0.9 * h2);
    const sr = r * (0.12 + 0.18 * h3);
    value = Math.max(value, 0.5 * blob(Math.hypot(a - Math.cos(ang) * dist, b - Math.sin(ang) * dist) / sr));
  }
  return value;
}

/** Furthest the brush reaches from the impact point, metres (rim 1.225 r; satellites to 2.5 r, or L + 1.6 r). */
export function brushExtent(s: Pick<Stamp, 'radius' | 'shape' | 'length'>): number {
  return (s.shape === 'streak' ? s.length : 0) + 2.6 * s.radius;
}

export function blendThickness(old: number, add: number): number {
  return Math.min(255, Math.round(Math.max(old, add) + 0.25 * Math.min(old, add)));
}

/** Bake one stamp. Phase A paints floors only; returns false (nothing done) for any other kind. */
export function paintStamp(s: PaintStore, stamp: Stamp, clock: number): boolean {
  if (stamp.kind !== 'floor') return false;
  s.stamps++;
  const T = s.tileSize, res = s.res, E = brushExtent(stamp);
  const [px, py, pz] = stamp.pos;
  const dl = Math.hypot(stamp.dir[0], stamp.dir[2]) || 1, ux = stamp.dir[0] / dl, uz = stamp.dir[2] / dl;
  for (let i = Math.floor((px - E) / T); i <= Math.floor((px + E) / T); i++) {
    for (let j = Math.floor((pz - E) / T); j <= Math.floor((pz + E) / T); j++) {
      const x0 = i * T, z0 = j * T;
      const tx0 = Math.max(0, Math.floor(((px - E - x0) / T) * res)), tx1 = Math.min(res - 1, Math.floor(((px + E - x0) / T) * res));
      const tz0 = Math.max(0, Math.floor(((pz - E - z0) / T) * res)), tz1 = Math.min(res - 1, Math.floor(((pz + E - z0) / T) * res));
      let tile: Tile | null | undefined, g = 0, rowBase = 0;
      for (let tz = tz0; tz <= tz1 && tile !== null; tz++) {
        const wz = z0 + ((tz + 0.5) / res) * T - pz;
        for (let tx = tx0; tx <= tx1; tx++) {
          const wx = x0 + ((tx + 0.5) / res) * T - px;
          const v = brushAt(stamp, wx * ux + wz * uz, -wx * uz + wz * ux);
          const add = Math.round(v * 255);
          if (add <= 0) continue;
          if (tile === undefined) {
            // made on the first texel that gets paint, so a corner of the bounds costs no tile
            tile = ensureTile(s, floorFrameAt(i, j, py, T), clock);
            if (tile === null) break;
            tile.lastPainted = clock; g = encodeWet(s, tile.layer, clock); rowBase = tile.layer * res * res;
            s.dirty.add(tile.layer);
          }
          const k = (rowBase + tz * res + tx) * 2;
          s.texels[k] = blendThickness(s.texels[k]!, add);
          if (add >= PAINT.wetThreshold) s.texels[k + 1] = g;
          s.texelWrites++;
        }
      }
    }
  }
  return true;
}

export interface OverlaySoup { positions: number[]; normals: number[]; uvs: number[]; tangents: number[] }
export const emptyOverlay = (): OverlaySoup => ({ positions: [], normals: [], uvs: [], tangents: [] });

/** Append the triangles of a world-space receiver index that lie in a tile, clipped to its square: what the
 *  view draws the tile's paint on. Faces must face the tile's normal (dot > 0.8) and lie within 3 cm of its
 *  plane. Lifted 1.5 mm off the surface, as the geometry stains are. */
export function tileOverlay(index: TriangleIndex, f: TileFrame, tile: number, out: OverlaySoup): void {
  const depth = 0.03, o = f.origin;
  const corner = add(o, add(scale(f.u, tile), scale(f.v, tile)));
  const min: Vec3 = [Math.min(o[0], corner[0]) - depth, Math.min(o[1], corner[1]) - depth, Math.min(o[2], corner[2]) - depth];
  const max: Vec3 = [Math.max(o[0], corner[0]) + depth, Math.max(o[1], corner[1]) + depth, Math.max(o[2], corner[2]) + depth];
  queryTriangles(index, min, max, (a, b, c) => {
    const norm = normalize(cross(sub(b, a), sub(c, a)));
    if (dot(norm, f.normal) < 0.8) return;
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
