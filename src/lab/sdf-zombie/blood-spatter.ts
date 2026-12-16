// Spatter rules (blood paint): one landing of blood on a surface becomes one stamp, sized and shaped as the old
// geometry stains were (blood-surface.ts depositStain). Spec docs/superpowers/specs/2026-12-09-blood-paint-design.md,
// "Revision 2026-12-10: bake the old look". Pure; no three. The paint store bakes floor stamps; the
// surface-blood view sends the rest to its geometry stains.
import type { Vec3 } from './types';
import { add, basisFromAxis, dot, len, scale, sub } from './vec';

export type SurfaceKind = 'floor' | 'wall' | 'other' | 'ceiling';
/** One drop or burst piece meeting a surface, in world space. */
export interface Landing { pos: Vec3; normal: Vec3; vel: Vec3; size: number; burst: boolean }
export type StampLook = 'wet' | 'smear';
export interface Stamp {
  pos: Vec3; normal: Vec3; kind: SurfaceKind;
  /** Unit direction in the surface plane the stamp is laid along (the old decal's tangent): the slide, or a seeded one. */
  dir: Vec3;
  /** Half-extents in metres, as the old decal quad: `width` along `dir`, `height` across it. */
  width: number; height: number;
  look: StampLook;
  /** [0, 1): picks the mask's rim, satellites and fingers (blood-paint-mask.ts). */
  seed: number;
}

/** Tuning (the old stain rules); mutable so `__sdfGame.setSpatter` can retune it live. */
export const SPATTER = {
  /** Smear when the slide is faster than this (m/s) and than smearRatio x the speed into the surface. */
  smearSpeed: 2.5, smearRatio: 1.3,
  /** radius = clamp(size x sizeMul + |v| x speedMul, radius); width = radius x the look's aspect, height = radius. */
  radius: [0.075, 0.34] as [number, number], sizeMul: 2.8, speedMul: 0.009,
  wetAspect: 1.15, smearAspect: 2.4,
};

export type SpatterTuning = typeof SPATTER;

/** Merge a console partial into the tuning `t` (the `__sdfGame.setSpatter` seam): only keys `t` already has; numbers
 *  must be finite, pair keys a pair of finite numbers; anything else is ignored. Returns a copy. */
export function mergeSpatter(t: SpatterTuning, partial: Partial<SpatterTuning>): SpatterTuning {
  const into = t as unknown as Record<string, number | [number, number]>;
  for (const [k, v] of Object.entries(partial as Record<string, unknown>)) {
    if (!Object.prototype.hasOwnProperty.call(t, k)) continue;
    const cur = into[k];
    if (Array.isArray(cur)) {
      if (Array.isArray(v) && v.length === 2 && v.every(x => typeof x === 'number' && Number.isFinite(x))) into[k] = [v[0], v[1]];
    } else if (typeof v === 'number' && Number.isFinite(v)) into[k] = v;
  }
  return { ...t, radius: [...t.radius] };
}

/** Seeded [0, 1). Salt 2 is the stamp seed. */
export function spatterHash(n: number, salt: number): number {
  const x = Math.sin(n * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/** Smallest n.y that counts as floor. */
export const FLOOR_MIN_NY = 0.8;
/** Smallest n.y blood paint bakes (about 5.7 degrees): a tile is one plane, and its overlay keeps only triangles
 *  within 3 cm of it, so paint on a steeper slope would show as a thin strip. Floor landings steeper than this (coal
 *  heaps, props) become old stains; the overlay filters its triangles by the same number. */
export const PAINT_MIN_NY = 0.995;

export function surfaceKind(n: Vec3): SurfaceKind {
  if (n[1] >= FLOOR_MIN_NY) return 'floor';
  if (n[1] < -0.7) return 'ceiling';
  if (Math.abs(n[0]) > 0.7 || Math.abs(n[2]) > 0.7) return 'wall';
  return 'other';
}

/** `n` is the landing's running number (the caller counts landings); it seeds the stamp. Every landing stamps (no
 *  thinning). `look` forces one (the surface-blood panel's wet / smear); otherwise the old impact rule picks it. */
export function spatterStamp(l: Landing, n: number, t = SPATTER, look?: StampLook): Stamp {
  const kind = surfaceKind(l.normal);
  const along = dot(l.vel, l.normal);
  const slide = sub(l.vel, scale(l.normal, along));
  const speed = len(slide), seed = spatterHash(n, 2);
  const style: StampLook = look ?? (speed > t.smearSpeed && speed > Math.abs(along) * t.smearRatio ? 'smear' : 'wet');
  const radius = Math.max(t.radius[0], Math.min(t.radius[1], l.size * t.sizeMul + len(l.vel) * t.speedMul));
  let dir: Vec3;
  if (speed > 0.05) dir = scale(slide, 1 / speed);
  else { const f = basisFromAxis(l.normal), a = seed * Math.PI * 2; dir = add(scale(f.u, Math.cos(a)), scale(f.v, Math.sin(a))); }
  return { pos: l.pos, normal: l.normal, kind, dir, width: radius * (style === 'smear' ? t.smearAspect : t.wetAspect),
    height: radius, look: style, seed };
}
