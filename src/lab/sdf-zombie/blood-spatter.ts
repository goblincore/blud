// Spatter rules (blood paint, spec docs/superpowers/specs/2026-12-09-blood-paint-design.md part 1): one landing
// of blood on a surface becomes zero or one stamp. Pure; no three. The paint store bakes floor stamps; the
// surface-blood view sends the rest to its geometry stains.
import type { Vec3 } from './types';
import { add, basisFromAxis, dot, len, scale, sub } from './vec';

export type SurfaceKind = 'floor' | 'wall' | 'other' | 'ceiling';
/** One drop or burst piece meeting a surface, in world space. */
export interface Landing { pos: Vec3; normal: Vec3; vel: Vec3; size: number; burst: boolean }
export interface Stamp {
  pos: Vec3; normal: Vec3; kind: SurfaceKind;
  /** Unit direction in the surface plane the stamp is laid along: the slide, or a seeded one. */
  dir: Vec3;
  radius: number; shape: 'splat' | 'streak';
  /** Streak length in metres from the impact point along `dir` (0 for a splat). */
  length: number;
  seed: number;
}

/** Tuning; mutable so `__sdfGame.setSpatter` can retune it live in phase A.
 *  bigDrop / smallShare retuned in the phase A look check (docs/dev-notes/2026-12-09-blood-paint/NOTES.md): the game's
 *  wound drops are 0.05..0.18 m, so the spec's 0.045 made every one of them stamp (52 a slug, 109 a volley in 3 s);
 *  0.16 and 0.3 give 18 and 29, inside the spec's 12..25 and 20..40. */
export const SPATTER = {
  bigDrop: 0.16, smallShare: 0.3,
  sizeMul: 0.8, dropRadius: [0.01, 0.06] as [number, number],
  burstMul: 1.2, burstRadius: [0.02, 0.1] as [number, number],
  streakSpeed: 1.5, streakRatio: 1.2, streakPerSpeed: 0.5, maxStreak: 8, burstMinStreak: 2,
};

export type SpatterTuning = typeof SPATTER;

/** Merge a console partial into the tuning `t` (the `__sdfGame.setSpatter` seam): only keys `t` already has; numbers
 *  must be finite, the `*Radius` keys a pair of finite numbers; anything else is ignored. Returns a copy. */
export function mergeSpatter(t: SpatterTuning, partial: Partial<SpatterTuning>): SpatterTuning {
  const into = t as unknown as Record<string, number | [number, number]>;
  for (const [k, v] of Object.entries(partial as Record<string, unknown>)) {
    if (!Object.prototype.hasOwnProperty.call(t, k)) continue;
    const cur = into[k];
    if (Array.isArray(cur)) {
      if (Array.isArray(v) && v.length === 2 && v.every(x => typeof x === 'number' && Number.isFinite(x))) into[k] = [v[0], v[1]];
    } else if (typeof v === 'number' && Number.isFinite(v)) into[k] = v;
  }
  return { ...t, dropRadius: [...t.dropRadius], burstRadius: [...t.burstRadius] };
}

/** Seeded [0, 1). Salts in use: 1 share, 2 seed, 3 satellite count, 5..7 satellites (blood-paint.ts). */
export function spatterHash(n: number, salt: number): number {
  const x = Math.sin(n * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/** Smallest n.y that counts as floor; the paint overlay filters its triangles by the same number. */
export const FLOOR_MIN_NY = 0.8;

export function surfaceKind(n: Vec3): SurfaceKind {
  if (n[1] >= FLOOR_MIN_NY) return 'floor';
  if (n[1] < -0.7) return 'ceiling';
  if (Math.abs(n[0]) > 0.7 || Math.abs(n[2]) > 0.7) return 'wall';
  return 'other';
}

const clampTo = (x: number, [lo, hi]: [number, number]) => Math.min(hi, Math.max(lo, x));

/** `n` is the landing's running number (the caller counts landings); it seeds the share and the look. */
export function spatterStamp(l: Landing, n: number, t = SPATTER): Stamp | null {
  if (!l.burst && l.size < t.bigDrop && spatterHash(n, 1) >= t.smallShare) return null;
  const kind = surfaceKind(l.normal);
  const along = dot(l.vel, l.normal);
  const slide = sub(l.vel, scale(l.normal, along));
  const speed = len(slide), seed = spatterHash(n, 2);
  const radius = l.burst ? clampTo(l.size * t.burstMul, t.burstRadius) : clampTo(l.size * t.sizeMul, t.dropRadius);
  let dir: Vec3;
  if (speed > 0.05) dir = scale(slide, 1 / speed);
  else { const f = basisFromAxis(l.normal), a = seed * Math.PI * 2; dir = add(scale(f.u, Math.cos(a)), scale(f.v, Math.sin(a))); }
  const streak = l.burst || (speed > t.streakSpeed && speed > Math.abs(along) * t.streakRatio);
  if (!streak) return { pos: l.pos, normal: l.normal, kind, dir, radius, shape: 'splat', length: 0, seed };
  const stretch = Math.min(t.maxStreak, Math.max(l.burst ? t.burstMinStreak : 1, 1 + speed * t.streakPerSpeed));
  return { pos: l.pos, normal: l.normal, kind, dir, radius, shape: 'streak', length: radius * stretch, seed };
}
