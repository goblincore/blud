// Blood paint (spec docs/superpowers/specs/2026-12-09-blood-paint-design.md part 2): stamps baked into
// world-space tiles. Pure; no three. Phase A: floor tiles only; at maxTiles new tiles are dropped (fade and
// reuse is phase B). The texel store is the CPU copy the view uploads from: R thickness, G wet time
// (0 = dry, 1..255 = base + G x 0.25 s).
import type { Vec3 } from './types';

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
