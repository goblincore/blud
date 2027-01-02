// src/lab/sdf-zombie/webgpu/painted-surfaces.ts
//
// PAINTED SURFACES (owner, 2027-01-01): level textures cut out of whole lit rooms painted by SD 1.5
// (scripts/levels/paint_level_scenes.py), then shown under REAL lights. Painted light shown as it is read flat (owner, same
// day), so the script evens it out of the colour and the shape comes back as a normal map: the relief each room was painted
// over plus the painting's own cracks. The mood is the Rooms' one: almost no ambient, a beam or a low lamp raking a wall.
// Wetness answers only to three's own lights (the torch, muzzle flashes): the cheap lamp tier (level-tier.ts) is matte.
//
// A family `paint-<theme>-<surface>` in a sector level draws public/assets/lab/painted/<theme>-<surface>.webp with
// <theme>-<surface>.n.webp (red, green: the normal's x and y; blue: roughness). One picture is two maze cells across
// (4.8 m); a wall runs floor to ceiling once.
//
// Pure: no three.js, no DOM.

import type { SurfaceLook } from './sector-materials';

export const PAINTED_SURFACES = [
  'base-panel', 'base-rib', 'base-console', 'base-door', 'base-floor', 'base-ceiling',
  'keep-rubble', 'keep-block', 'keep-door', 'keep-floor', 'keep-ceiling',
  'hive-sinew', 'hive-rib', 'hive-floor', 'hive-ceiling',
  'ward-tile', 'ward-plaster', 'ward-cabinet', 'ward-curtain', 'ward-door', 'ward-floor', 'ward-ceiling',
  'womb-wall', 'womb-cord', 'womb-floor', 'womb-ceiling',
  'gut-lining', 'gut-membrane', 'gut-silt',
  'hold-enamel', 'hold-plate', 'hold-crate', 'hold-smear', 'hold-sheet', 'hold-pipes', 'hold-melt', 'hold-door', 'hold-floor', 'hold-ceiling',
] as const;
export type PaintedSurface = typeof PAINTED_SURFACES[number];
export type PaintedKind = `paint-${PaintedSurface}`;

export const PAINT_TILE_M = 4.8;
/** The `gut` surfaces are skins: one square tile that repeats both ways with no up or down, for projecting onto a mesh from
 *  three sides. They are painted to be seen at this size, not at PAINT_TILE_M. */
export const PAINT_SKIN_TILE_M = 2.4;
/** The wall height the pictures were painted at. */
export const PAINT_WALL_M = 2.6;
/** Where a maze cell starts in a picture: half the overhang the script fades away (LAP / 2). */
export const PAINT_CELL_U = 0.08;
/** What evens out three's tangent frame, which shortens the axis whose uv runs slower over the surface: a wall is 4.8 m
 *  to one u and about 2.5 m to one v, a door leaf 1.2 m to one u and 2.3 m to one v. */
export const PAINT_WALL_RELIEF = [PAINT_TILE_M / 2.5, 1] as const;
export const PAINT_LEAF_RELIEF = [1, 2.3 / 1.2] as const;

const KINDS: ReadonlySet<string> = new Set(PAINTED_SURFACES.map(s => `paint-${s}`));
export const isPainted = (k: string): k is PaintedKind => KINDS.has(k);
export const paintedUrl = (k: PaintedKind): string => `/assets/lab/painted/${k.slice('paint-'.length)}.webp`;
export const paintedMapsUrl = (k: PaintedKind): string => `/assets/lab/painted/${k.slice('paint-'.length)}.n.webp`;

const LOOK: SurfaceLook = { tileM: PAINT_TILE_M, roughness: 1, metalness: 0, normalScale: 1, gain: 1, glow: 0 };
export const PAINTED_LOOKS = Object.fromEntries(PAINTED_SURFACES.map(s => [`paint-${s}`, LOOK])) as Readonly<Record<PaintedKind, SurfaceLook>>;

/** v on a wall quad from y0 to y1: whole pictures stretched to the height, and a short piece (the lintel over a door)
 *  hangs from its ceiling at the true scale instead, so it is never a squashed wall. */
export function paintedWallV(y: number, y0: number, y1: number): number {
  const h = y1 - y0;
  if (h < PAINT_WALL_M * 0.6) return 1 - (y1 - y) / PAINT_WALL_M;
  return ((y - y0) / h) * Math.max(1, Math.round(h / PAINT_WALL_M));
}

/** The door leaf that goes with a sector's wall, null on a level that is not painted (the steel leaf stays). */
export function paintedDoor(wallFamily: string): PaintedKind | null {
  if (!isPainted(wallFamily)) return null;
  const door = `paint-${wallFamily.split('-')[1]}-door`;
  return isPainted(door) ? door : wallFamily;
}

export interface PaintedConfig {
  /** Strength of the normal maps: 0 is a flat picture. */
  relief: number;
  /** How wet the surfaces look: roughness is divided by it. */
  wet: number;
  /** The colour's brightness under any light. */
  gain: number;
}
export const DEFAULT_PAINTED: Readonly<PaintedConfig> = { relief: 1, wet: 1, gain: 1 };

/** `?paintrelief=`, `?paintwet=`, `?paintgain=`. */
export function paintedConfig(search: URLSearchParams): PaintedConfig {
  const n = (key: keyof PaintedConfig) => {
    const v = Number(search.get(`paint${key}`) ?? NaN);
    return Number.isFinite(v) && v >= 0 ? v : DEFAULT_PAINTED[key];
  };
  return { relief: n('relief'), wet: n('wet'), gain: n('gain') };
}
