// src/lab/sdf-zombie/skull-fire.ts
//
// THE HOMUNCULUS'S FIRE, placed: which flame quads each burning skull wears, how big, which way, and the light it throws.
//
// Pure: no three. Each live skull is two licks and a halo; a dead one is a burst that swells and goes out. The look is
// webgpu/skull-fire.wgsl.ts and the drawing webgpu/skull-fire-view.ts. The fire streams AWAY from where the skull is
// going and rises when it is still, so a charge reads as a comet and a stunned one as a coal.
import type { Vec3 } from './types';
import { cross, len, scale, sub } from './vec';

export const SKULL_FIRE = {
  /** Skulls drawn at once (the nearest), and bursts alive at once. */
  maxSkulls: 16, maxBursts: 6,
  /** A lick's length (m): at rest, per unit of glow, and per m/s of speed. */
  lick: { length: 0.26, perGlow: 0.5, perSpeed: 0.055, width: 0.56, root: 0.15 },
  /** How much its speed bends the fire back against its rise. */
  stream: 0.3,
  halo: { size: 0.8, perGlow: 0.75 },
  burst: { sec: 0.55, from: 0.5, to: 1.9 },
  /** The light: how strong at full glow (0..1 of the rocket light's peaks), how many skulls may cast one, and how far up
   *  the fire it sits (m): inside the skull it bleached the bone white. */
  light: { level: 0.42, lit: 3, burst: 1.3, up: 0.8 },
  /** A flame this near the eye is not drawn, and one this far is whole (m): a hit must not fill the screen with fire. */
  eye: { none: 0.7, whole: 1.8 },
} as const;

export type FireKind = 'lick' | 'halo' | 'burst';
export const FIRE_KIND: Record<FireKind, number> = { lick: 0, halo: 1, burst: 2 };

/** One quad: its centre, its half-sides across and along (world vectors), and what it shows. */
export interface FireQuad {
  kind: FireKind;
  at: Vec3;
  across: Vec3;
  along: Vec3;
  /** 0..1: how hot it burns; a burst's is what is left of it. */
  glow: number;
  seed: number;
  /** 0..1: how much of it is drawn (SKULL_FIRE.eye). */
  show: number;
}

export interface BurningSkull { id: number; at: Vec3; vel: Vec3; glow: number }
export interface SkullBurst { at: Vec3; age: number; seed: number }

const norm = (v: Vec3, or: Vec3): Vec3 => { const l = len(v); return l > 1e-5 ? scale(v, 1 / l) : or; };
const seedOf = (id: number): number => (id * 0.61803) % 1;

/** Which way its fire goes: up, and back off the way it flies. Unit. */
export const fireAxis = (vel: Vec3): Vec3 =>
  norm([-vel[0] * SKULL_FIRE.stream, 1 - vel[1] * SKULL_FIRE.stream, -vel[2] * SKULL_FIRE.stream], [0, 1, 0]);

const near2 = (p: Vec3, eye: Vec3): number => { const d = sub(p, eye); return d[0] * d[0] + d[1] * d[1] + d[2] * d[2]; };
export const nearestFirst = <T extends { at: Vec3 }>(list: readonly T[], eye: Vec3, n: number): T[] =>
  [...list].sort((a, b) => near2(a.at, eye) - near2(b.at, eye)).slice(0, n);

/** Every quad this frame, for an eye at `eye`. */
export function fireQuads(skulls: readonly BurningSkull[], bursts: readonly SkullBurst[], eye: Vec3): FireQuad[] {
  const F = SKULL_FIRE, out: FireQuad[] = [];
  const shown = (at: Vec3): number => Math.min(1, Math.max(0, (len(sub(eye, at)) - F.eye.none) / (F.eye.whole - F.eye.none)));
  const facing = (at: Vec3, size: number): { across: Vec3; along: Vec3 } => {
    const view = norm(sub(eye, at), [0, 0, 1]);
    const across = norm(cross([0, 1, 0], view), [1, 0, 0]);
    return { across: scale(across, size / 2), along: scale(cross(view, across), size / 2) };
  };
  for (const s of nearestFirst(skulls, eye, F.maxSkulls)) {
    const seed = seedOf(s.id), axis = fireAxis(s.vel), view = norm(sub(eye, s.at), [0, 0, 1]);
    const across = norm(cross(axis, view), [1, 0, 0]);
    const show = shown(s.at), length = F.lick.length + F.lick.perGlow * s.glow + F.lick.perSpeed * len(s.vel);
    for (let i = 0; i < 2; i++) {
      // The second lick is shorter and wider: together they have a body, and never move as one.
      const l = length * (i ? 0.72 : 1) + F.lick.root, w = F.lick.width * (i ? 1.2 : 0.9);
      const mid = l / 2 - F.lick.root;
      out.push({
        kind: 'lick', glow: s.glow, seed: (seed + i * 0.37) % 1, show,
        at: [s.at[0] + axis[0] * mid, s.at[1] + axis[1] * mid, s.at[2] + axis[2] * mid],
        across: scale(across, w / 2), along: scale(axis, l / 2),
      });
    }
    out.push({ kind: 'halo', at: s.at, ...facing(s.at, F.halo.size + F.halo.perGlow * s.glow), glow: s.glow, seed, show });
  }
  for (const b of bursts) {
    const k = b.age / F.burst.sec;
    if (k < 0 || k >= 1) continue;
    const size = F.burst.from + (F.burst.to - F.burst.from) * (1 - (1 - k) ** 3);
    out.push({ kind: 'burst', at: b.at, ...facing(b.at, size), glow: 1 - k, seed: b.seed, show: shown(b.at) });
  }
  return out;
}

/** The bursts after `dt`, the dead ones gone. */
export const stepBursts = (bursts: readonly SkullBurst[], dt: number): SkullBurst[] =>
  bursts.map(b => ({ ...b, age: b.age + dt })).filter(b => b.age < SKULL_FIRE.burst.sec).slice(-SKULL_FIRE.maxBursts);

/** The lights it throws: the nearest few skulls, flickering, and each burst. */
export function fireLights(skulls: readonly BurningSkull[], bursts: readonly SkullBurst[], eye: Vec3, t: number): { pos: Vec3; level: number }[] {
  const L = SKULL_FIRE.light;
  const out = bursts.map(b => ({ pos: b.at, level: L.burst * Math.max(0, 1 - b.age / SKULL_FIRE.burst.sec) ** 2 }));
  for (const s of nearestFirst(skulls, eye, L.lit)) {
    const p = seedOf(s.id) * 40, flicker = 0.85 + 0.1 * Math.sin(t * 17 + p) + 0.05 * Math.sin(t * 41 + p * 2.1);
    const axis = fireAxis(s.vel);
    out.push({ pos: [s.at[0] + axis[0] * L.up, s.at[1] + axis[1] * L.up, s.at[2] + axis[2] * L.up], level: L.level * s.glow * flicker });
  }
  return out;
}
