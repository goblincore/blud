// src/lab/sdf-zombie/wound-rip.ts
//
// RIPPED WOUNDS (?woundlook=, docs/dev-notes/2027-01-02-organic-wounds): the chainsaw's flesh on a gun crater. Pure: which
// shape each wound takes (weapon, body part, angle, a seed of its own) and the shape itself on the CPU. The WGSL twin is
// webgpu/march/rip-walls.ts. Gameplay never reads any of it: severing, traces and injury use the plain crater.
import type { Primitive, Vec3 } from './types';
import type { Wound } from './damage';
import { noise3 } from './validate';

/** today: the shipped craters. torn: a ragged oval ringed by fine uneven flaps. burst: split into a star, broad petals
 *  peeled back between the splits. gash: a long tear with strands across it. mixed: one of the three per wound, and for one splash round
 *  in four the shipped crown. calm: mixed, with small wounds (pellets) kept low and tight so close ones stay apart. */
export const RIP_LOOKS = ['today', 'torn', 'burst', 'gash', 'mixed', 'calm'] as const;
export type RipLook = (typeof RIP_LOOKS)[number];
type Shape = 'torn' | 'burst' | 'gash';

export const ripLookNamed = (v: string | null | undefined): RipLook => RIP_LOOKS.find(l => l === v) ?? 'today';

/** What made the wound, for a look of its own. flail: any blow that tears; blast: explosions. */
export const RIP_KINDS = ['pellet', 'slug', 'splash', 'flail', 'blast'] as const;
export type RipKind = (typeof RIP_KINDS)[number];
/** One look for every wound, and the weapons that keep another. */
export type RipChoice = { all: RipLook } & Partial<Record<RipKind, RipLook>>;
export const ripKind = (w: Wound): RipKind =>
  w.crown || (w.shot && 'splash' in w.shot && w.shot.splash) ? 'splash' : w.shot?.weapon === 'slug' ? 'slug' : w.type === 'pellet' ? 'pellet' : w.tear ? 'flail' : 'blast';
/** 'mixed,pellet:today,slug:burst' */
export function ripChoice(text: string | null | undefined): RipChoice {
  const c: RipChoice = { all: 'today' };
  for (const part of (text ?? '').split(',')) {
    const [a, b] = part.split(':'), kind = RIP_KINDS.find(k => k === a);
    if (b === undefined) c.all = ripLookNamed(a); else if (kind) c[kind] = ripLookNamed(b);
  }
  return c;
}
export const ripLookFor = (w: Wound, c: RipChoice): RipLook => c[ripKind(w)] ?? c.all;

/** Shape constants, shared with the shader. Lengths in metres, or in the crater's radius where said. */
export const RIP = {
  /** The outline: how far it strays (share of the radius) and how far a split runs past it. */
  ragged: 0.5, split: 0.6,
  /** The radius (m) past which the outline strays no further in metres: a slug's hole is most of a chest already. */
  ample: 0.075,
  /** Below this radius (m) it strays less, so five pellets read as five holes. */
  small: 0.08,
  /** The flaps' root ring over the outline, and the sizes of a finger and of a group of them: metres, so a flap is as
   *  big on a pellet hole as on a slug's. That sameness of grain is what the saw's cut has and the crown had not. */
  root: 1.06, finger: 0.011, lobe: 0.034,
  /** Lean (tan) of the flaps that stand and of those that fold back, and the curl on top. */
  leanLo: 0.15, leanHi: 1.2, curl: 0.3,
  /** One side taller than the other. */
  bias: 0.3,
  thickRoot: 0.0075, thickTip: 0.0032, blend: 0.005,
  strand: 0.0032,
  entrySide: 0.7, otherPart: 0.35,
  carveK: 0.5, lipschitz: 0.6,
  /** The largest stretch (long over short axis). */
  maxStretch: 2,
  gapStep: 0.015,
  /** The stain round a pellet hole's flaps is the crown's, this many times narrower (a wider crater's, 1.4). */
  stain: 3,
  /** Colour: how much of the torn red a flap keeps under the crown's dark, and how dark the hole goes. */
  fresh: 0.6, pit: 0.45, pitBone: 0.8,
} as const;

/** Up fast, then a damped settle, on the wound's age. */
export const RIP_MOTION = { rise: 0.07, peak: 1.35, settle: 0.28, wobble: 0.3 } as const;

export interface RipShape {
  /** Long over short axis. */
  stretch: number;
  /** Splits round the rim, strands across the mouth. 2 is the gash's: one at each end of the long axis. From 3 up the
   *  flesh between them stands as broad petals; below, as fine flaps. */
  splits: number;
  strands: number;
  /** Flap height over the radius, before the wound's own rim scale. */
  height: number;
  /** 0..1, this wound's own. */
  seed: number;
}

/** A hash to 0..1; `k` picks an independent draw. */
function draw(seed: number, k: number): number {
  let h = (Math.round(seed * 0xffffff) ^ Math.imul(k + 1, 0x9e3779b1)) | 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b); h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** The wound's seed: its shot and its place, never its age or its slot, so it keeps its shape for life and a replay
 *  deals the same wounds without drawing on a game random stream. */
export function ripSeed(w: Pick<Wound, 'primIdx' | 'local' | 'radius' | 'shot'>): number {
  let h = Math.imul(w.primIdx + 1, 0x9e3779b1) ^ Math.round(w.radius * 1e5);
  const shot = w.shot && 'shotId' in w.shot ? w.shot.shotId ?? 0 : 0;
  for (const v of [Math.round(w.local[0] * 2000), Math.round(w.local[1] * 2000), Math.round(w.local[2] * 2000), shot]) {
    h = Math.imul(h ^ v, 0x85ebca6b); h ^= h >>> 15;
  }
  return ((h >>> 0) % 65521) / 65521;
}

/** Whether a wound can be ripped: a crater in flesh, not a cut, burn, cloth hole, decal or a crater with no lip. */
export const rippable = (w: Wound): boolean =>
  !w.shape && w.type !== 'burn' && !w.decal && !w.cloth && !w.injuryIgnored && w.rimScale !== 0 && !!w.carveN;

/** The shape wound `w` takes under `look`; null = leave it as it is. `part` is the limb it is on. */
export function ripShape(w: Wound, look: RipLook, part: string | undefined): RipShape | null {
  if (look === 'today' || !rippable(w)) return null;
  const seed = ripSeed(w), r = (k: number) => draw(seed, k);
  const small = w.radius < 0.07, big = w.radius > 0.12, limb = part !== 'torso' && part !== 'head';
  const mix = look === 'mixed' || look === 'calm', calm = look === 'calm' && small;
  if (mix && w.crown && r(6) < 0.25) return null;
  const shape: Shape = !mix ? look as Shape : calm ? 'torn' : small ? (r(1) < 0.55 ? 'torn' : 'gash') : r(1) < 0.5 ? 'burst' : r(1) < 0.8 ? 'torn' : 'gash';
  // A crater with energy behind it throws its flesh higher: the splash round's crown, then a pellet, then a slug's
  // cavity, whose radius is already most of a chest.
  const height = (w.crown ? 0.7 : big ? 0.28 : small ? 0.26 : 0.45) * (0.75 + 0.5 * r(2)) * (calm ? 0.45 : 1);
  const at = { torn: [1.05, 1.35], burst: [1, 1.2], gash: [1.6, RIP.maxStretch] }[shape] as [number, number];
  return {
    seed, height,
    stretch: Math.min(RIP.maxStretch, at[0] + (at[1] - at[0]) * r(3) + (limb ? 0.1 : 0)),
    splits: shape === 'burst' ? (small ? 3 : 4) + Math.floor(r(4) * 3) : shape === 'gash' ? 2 : r(4) < 0.35 ? 1 : 0,
    strands: shape === 'gash' ? 1 + Math.floor(r(5) * (small ? 2 : 3)) : big ? 2 : !calm && r(5) < 0.3 ? 1 : 0,
  };
}

/** The long axis before it is laid on the skin: with the shot if it came in at a slant, along a limb, else any way.
 *  `graze` and `limb` are world directions, `local` maps a direction of the wound's own frame to the world. */
export function ripAxis(s: RipShape, n: Vec3, local: (v: Vec3) => Vec3, graze?: Vec3, limb?: Vec3): Vec3 {
  const any = (k: number): Vec3 => local([draw(s.seed, k) - 0.5, draw(s.seed, k + 1) - 0.5, draw(s.seed, k + 2) - 0.5]);
  const lead = graze ?? limb, a = any(20), m = lead ? 0.5 : 1;
  let v: Vec3 = [a[0] * m + (lead?.[0] ?? 0), a[1] * m + (lead?.[1] ?? 0), a[2] * m + (lead?.[2] ?? 0)];
  for (let i = 0; i < 2; i++) {
    const k = v[0] * n[0] + v[1] * n[1] + v[2] * n[2];
    v = [v[0] - n[0] * k, v[1] - n[1] * k, v[2] - n[2] * k];
    const l = Math.hypot(...v);
    if (l > 1e-3) return [v[0] / l, v[1] / l, v[2] / l];
    v = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  }
  return v;
}

/** The row's last float: the whole part is splits + 8 strands, the fraction the seed. */
export const ripCode = (s: RipShape): number => s.splits + 8 * s.strands + s.seed * 0.999;

/** THE PART BESIDE THE WOUND. A flap stands on the nearest skin, so a chest wound's ring that reaches past the chest's
 *  side grew flaps on the arm hanging there. This is the nearest other part's side of the wound, an angle from the long
 *  axis `a` (towards b) and how far off its skin is, and how far off the nearest part is on the opposite side (the other
 *  arm), as one float (0 = nothing near); the shader stops the flaps there. `n` points into the body.
 *  Whole part: 1 + the angle in 64ths of a turn + 64 x the opposite gap in RIP.gapStep (31 = none). Fraction: the gap. */
export function ripSide(prims: readonly Primitive[], prim: Primitive, at: Vec3, n: Vec3, a: Vec3, radius: number): number {
  const b: Vec3 = [n[2] * a[1] - n[1] * a[2], n[0] * a[2] - n[2] * a[0], n[1] * a[0] - n[0] * a[1]];
  const near: { gap: number; turn: number }[] = [];
  for (const q of prims) {
    if (q.dead || q.cluster === prim.cluster || (q.op && q.op !== 'add')) continue;
    // On the trunk only the arms hang beside it; the hips and the neck grow out of it, and would be found first.
    if (prim.limb === 'torso' && !q.limb.startsWith('arm')) continue;
    const d: Vec3 = [q.b[0] - q.a[0], q.b[1] - q.a[1], q.b[2] - q.a[2]], ll = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
    const k = ll > 0 ? clamp(((at[0] - q.a[0]) * d[0] + (at[1] - q.a[1]) * d[1] + (at[2] - q.a[2]) * d[2]) / ll, 0, 1) : 0;
    const v: Vec3 = [q.a[0] + d[0] * k - at[0], q.a[1] + d[1] * k - at[1], q.a[2] + d[2] * k - at[2]];
    const x = v[0] * a[0] + v[1] * a[1] + v[2] * a[2], y = v[0] * b[0] + v[1] * b[1] + v[2] * b[2];
    const gap = Math.hypot(x, y) - mix(q.radius, q.radiusB ?? q.radius, k) * Math.max(...q.scale) - 0.02;
    if (gap < radius * 4) near.push({ gap, turn: Math.atan2(y, x) });
  }
  if (!near.length) return 0;
  const first = near.reduce((p, q) => (q.gap < p.gap ? q : p));
  let other = 31;
  for (const q of near) if (Math.cos(q.turn - first.turn) < -0.5) other = Math.min(other, clamp(Math.floor(q.gap / RIP.gapStep), 1, 30));
  return 1 + Math.round((first.turn / (2 * Math.PI) + 1) * 64) % 64 + 64 * other + clamp(first.gap, 0.02, 0.99);
}

/** The height multiplier at `age` seconds. */
export function ripGrowth(age: number): number {
  const m = RIP_MOTION, x = Math.min(Math.max(age / m.rise, 0), 1), tau = Math.max(age - m.rise, 0);
  return x * x * (3 - 2 * x) * (1 + (m.peak - 1) * Math.exp(-tau / m.settle) * Math.cos(2 * Math.PI * tau / m.wobble));
}

/** The tallest a flap can stand (m) for a crater of `radius` and an uploaded height. */
export const ripPeak = (radius: number, height: number): number => radius * height * RIP_MOTION.peak * (1 + RIP.bias);

const clamp = (x: number, lo: number, hi: number) => Math.min(Math.max(x, lo), hi);
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const smooth = (a: number, b: number, x: number) => { const k = clamp((x - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };

/** The outline at direction (cx, cy) of a crater of `radius`: its radius as a multiple of the crater's, how deep in a split it is (0..1), and
 *  the slow noise the lean shares. Mirrors ripOutline in the shader. */
export function ripOutline(cx: number, cy: number, s: RipShape, radius: number): [number, number, number] {
  const k = s.seed * 0.999;
  const a = noise3([cx * 1.5, cy * 1.5, k * 97]) * 0.5 + 0.5, b = noise3([cx * 4.2, cy * 4.2, k * 131 + 5]) * 0.5 + 0.5;
  let split = 0;
  if (s.splits > 0) {
    const gash = s.splits === 2, c = 0.5 + 0.5 * Math.cos(Math.atan2(cy, cx) * s.splits + (gash ? (a - 0.5) * 1.2 : k * 40 + (a - 0.5) * 3));
    split = c ** (gash ? 4 : 6) * mix(gash ? 0.7 : 0.35, 1, b);
  }
  return [1 + Math.min(1, RIP.ample / radius, radius / RIP.small) * (RIP.ragged * (0.6 * a + 0.4 * b - 0.3) + RIP.split * split), split, a];
}

/** The ripped crater at a point of its own frame: u along the long axis, v across, up out of the skin (m), on a flat
 *  skin. `carve` is above 0 inside the hole; `wall` is the distance to the flaps and strands. Mirrors the shader; tests
 *  only. */
export function ripField(u: number, v: number, up: number, radius: number, s: RipShape, age = 9): { carve: number; wall: number } {
  const c = RIP, q = Math.sqrt(s.stretch), x = u / q, y = v * q, rho = Math.hypot(x, y), rE = Math.max(Math.hypot(rho, up), 1e-6);
  const cx = x / Math.max(rho, 1e-6), cy = y / Math.max(rho, 1e-6), [S, split, slow] = ripOutline(cx, cy, s, radius), petal = s.splits > 2;
  const carve = -(rE / mix(1, S, (rho / rE) ** 2) - radius) * c.carveK;
  const k = s.seed * 0.999, R = radius * S * c.root;
  const lobe = petal ? 0.6 : noise3([cx * radius / c.lobe, cy * radius / c.lobe, k * 211 + 9]) * 0.5 + 0.5;
  const fing = petal ? mix(0.6, 1, slow) : smooth(-0.35, 0.45, noise3([cx * radius / c.finger, cy * radius / c.finger, k * 173 + 3]));
  const h = radius * s.height * ripGrowth(age) * (1 + c.bias * cx) * smooth(0.1, 0.75, lobe) * mix(0.35, 1, fing) * (1 - 0.92 * split);
  const t = clamp(up, 0, h), share = t / Math.max(h, 1e-5), lean = mix(c.leanLo, c.leanHi, slow);
  // The true distance across the stretched ring: the long axis is q times longer than the ring's own units.
  const dh = (rho - (R + t * lean + c.curl * t * share)) / q / Math.hypot(1, lean + 2 * c.curl * share);
  const thick = mix(c.thickRoot, c.thickTip, share) * mix(1, fing, smooth(0.35, 0.95, share)) * Math.min(1, h / 0.006);
  let wall = (Math.hypot(dh, up - t) - thick) * c.lipschitz;
  for (let i = 0; i < s.strands; i++) {
    const a = draw3(k, i), b = draw3(k, i + 4), e = y / (radius * 1.1);
    const du = (x - radius * (a - 0.5) * 1.1 - y * (b - 0.5) * 1.2) / q / Math.hypot(1, (b - 0.5) * 1.2);
    const sag = -radius * (0.12 + 0.35 * b) * (1 - e * e);
    wall = Math.min(wall, Math.max((Math.hypot(du, up - sag) - c.strand * (0.75 + 1.8 * e * e)) * c.lipschitz, (Math.abs(y) - radius * 1.1) / q));
  }
  return { carve, wall };
}
/** The strands' draws, cheap enough for the shader: fract(sin). */
const draw3 = (k: number, i: number) => { const s = Math.sin((k * 71 + i) * 12.9898) * 437.585; return s - Math.floor(s); };
