// src/lab/sdf-zombie/impact-mist.ts
//
// Impact mist: the soft red cloud of one hit as a few large puffs, closed-form in event time, renderer-free.
//
// The fine haze round a squib: it is there at the instant of impact, hangs for a few tenths of a second, and
// thins as it swells, drifts out along the spray and sinks. Each event gets IMPACT_MIST.back puffs thrown into
// a cone about the spray axis, drawn BEHIND the hit's big shapes so they frame them, and IMPACT_MIST.front
// short-lived puffs on the wound, drawn in FRONT, that veil the first tenth of a second (when a baked burst
// is still a knot growing out of a point). Where a puff is, how big and how opaque is a pure function of
// (origin, direction, seed, time, strength): time can be scrubbed, and nothing here reads a clock or Math.random.
// webgpu/impact-mist-view.ts draws the puffs; webgpu/impact-mist.wgsl.ts shades them from the numbers below.
import type { Vec3 } from './types';
import { basisFromAxis } from './vec';

export const IMPACT_MIST = {
  /** Puffs per event behind the burst, and on the wound in front of it. */
  back: 6,
  front: 2,
  /** Events drawn at once (the newest win). */
  maxEvents: 8,
  /** Seconds over which a puff comes up to its full opacity: short, so the cloud is there with the hit. */
  bloomSec: 0.03,
  /** A back puff holds its opacity until holdSec and is gone at lifeSec (each puff's end is 0.8 to 1 of it). */
  holdSec: 0.16,
  lifeSec: 0.62,
  /** A front puff starts fading at frontHoldSec and is gone at frontLifeSec. */
  frontHoldSec: 0.05,
  frontLifeSec: 0.24,
  /** A puff's diameter in metres at birth and at the end of its growth, and the growth's time constant. */
  size0: 0.2,
  size1: 0.62,
  growTau: 0.2,
  frontSize0: 0.2,
  frontSize1: 0.4,
  /** Half-angle of the cone the back puffs are thrown into, radians. */
  cone: 0.6,
  /** Metres the farthest back puff travels along its direction before drag stops it, and the drag's time constant. */
  reach: 0.28,
  dragTau: 0.14,
  /** Metres the front puffs sit out of the wound. */
  frontOut: 0.07,
  /** The cloud sinks at this many m/s2: far less than the liquid's fall, it is a haze. */
  sink: 0.9,
  /** Peak opacity of one back puff and of one front puff at strength 1. */
  opacity: 0.3,
  frontOpacity: 0.4,
  /** Strength to size: sizeAt0 at strength 0, +sizePerStrength per unit. Strength scales opacity directly, up to opacityMax. */
  sizeAt0: 0.5,
  sizePerStrength: 0.55,
  opacityMax: 0.8,
  /** A puff under this opacity is not drawn. */
  cull: 0.004,
  /** Metres over which a puff fades into the scene surface behind it (soft-fade.ts). */
  softFadeM: 0.18,
  // ---- shading (impact-mist.wgsl.ts) ----
  /** Haze colour where the puff is thin (its rim) and where it is dense (its middle), linear RGB. They sit
   *  between the baked sheet's thin and deep reds (blood-sheet-shade.ts) so the cloud and the liquid agree. */
  thin: [0.5, 0.03, 0.035] as const,
  dense: [0.3, 0.008, 0.012] as const,
  /** Light that reaches all of the cloud, and how much of the key wraps round it (0.5 + 0.5 n.l, times this). */
  ambient: 0.38,
  wrap: 0.75,
  /** The puff's outline: its radius dips by up to `lobe` of itself, in three sines round the rim. */
  lobe: 0.22,
  /** Density is 1 inside `core` (as a fraction of the radius) and falls to 0 at the rim. */
  core: 0.05,
};

export interface ImpactMistEventIn {
  origin: Vec3;
  /** Outward wound normal: the spray axis. Any length; a zero vector means straight up. */
  direction: Vec3;
  seed: number;
  /** Seconds since the hit. */
  time: number;
  /** Mist strength, 0 = none (blood-mix.ts BloodMix.mist). */
  strength: number;
}

export interface ImpactMistPuff {
  center: Vec3;
  /** Diameter in metres. */
  size: number;
  opacity: number;
  /** Radians the quad is rolled about the view axis. */
  roll: number;
  /** 0..1, the puff's own outline. */
  seed: number;
  /** True for the puffs drawn in front of the burst. */
  front: boolean;
}

/** Integer hash of a seed and a salt, in [0, 1). Imul and shifts only (the same as blood-sheet-cards.ts). */
const hash01 = (seed: number, i: number): number => {
  let h = (seed | 0) ^ Math.imul(i | 0, 374761393);
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
};
const smooth = (a: number, b: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Size multiplier and opacity multiplier of a strength. */
export function impactMistStrength(strength: number): { size: number; opacity: number } {
  const s = Number.isFinite(strength) ? Math.max(0, strength) : 0;
  return { size: IMPACT_MIST.sizeAt0 + IMPACT_MIST.sizePerStrength * s, opacity: s };
}

/** One puff's diameter (metres, at strength-size 1) and opacity (at strength 1) `t` seconds after the hit.
 *  `end` is the puff's own 0..1 draw that shortens its life. */
export function impactMistEnvelope(t: number, front: boolean, end = 1): { size: number; opacity: number } {
  const M = IMPACT_MIST;
  if (!(t > 0)) return { size: front ? M.frontSize0 : M.size0, opacity: 0 };
  const grow = 1 - Math.exp(-t / M.growTau);
  const size = front ? M.frontSize0 + (M.frontSize1 - M.frontSize0) * grow : M.size0 + (M.size1 - M.size0) * grow;
  const life = (front ? M.frontLifeSec : M.lifeSec) * (0.8 + 0.2 * end);
  const hold = front ? M.frontHoldSec : M.holdSec;
  const opacity = (front ? M.frontOpacity : M.opacity) * smooth(0, M.bloomSec, t) * (1 - smooth(hold, life, t));
  return { size, opacity };
}

/** The puffs of one event at its time, back puffs first. Empty at strength 0, before the hit and once all have faded. */
export function buildImpactMistPuffs(ev: ImpactMistEventIn): ImpactMistPuff[] {
  const M = IMPACT_MIST;
  const k = impactMistStrength(ev.strength);
  const t = ev.time;
  if (!(k.opacity > 0) || !(t > 0)) return [];
  const { u, v, w } = basisFromAxis(ev.direction);
  const out: ImpactMistPuff[] = [];
  const sink = 0.5 * M.sink * t * t;
  const n = M.back + M.front;
  for (let i = 0; i < n; i++) {
    const front = i >= M.back;
    const h = (salt: number): number => hash01(ev.seed, 900 + i * 8 + salt);
    const env = impactMistEnvelope(t, front, h(4));
    const opacity = Math.min(M.opacityMax, env.opacity * k.opacity);
    if (opacity < M.cull) continue;
    let center: Vec3;
    if (front) {
      const a = h(0) * Math.PI * 2, r = 0.03 * h(1);
      const out0 = M.frontOut * (1 + 1.5 * (1 - Math.exp(-t / M.dragTau)));
      center = [
        ev.origin[0] + w[0] * out0 + (u[0] * Math.cos(a) + v[0] * Math.sin(a)) * r,
        ev.origin[1] + w[1] * out0 + (u[1] * Math.cos(a) + v[1] * Math.sin(a)) * r - sink,
        ev.origin[2] + w[2] * out0 + (u[2] * Math.cos(a) + v[2] * Math.sin(a)) * r,
      ];
    } else {
      // uniform in the cone's disc; the reach is spread so the cloud is longer along the spray than across it
      const c = M.cone * Math.sqrt(h(0)), a = h(1) * Math.PI * 2;
      const sc = Math.sin(c), cc = Math.cos(c);
      const dir: Vec3 = [
        w[0] * cc + (u[0] * Math.cos(a) + v[0] * Math.sin(a)) * sc,
        w[1] * cc + (u[1] * Math.cos(a) + v[1] * Math.sin(a)) * sc,
        w[2] * cc + (u[2] * Math.cos(a) + v[2] * Math.sin(a)) * sc,
      ];
      const travel = M.reach * k.size * (0.3 + 0.7 * (i + h(2)) / M.back) * (1 - Math.exp(-t / M.dragTau));
      center = [ev.origin[0] + dir[0] * travel, ev.origin[1] + dir[1] * travel - sink, ev.origin[2] + dir[2] * travel];
    }
    out.push({ center, size: env.size * k.size * (0.8 + 0.4 * h(3)), opacity, roll: h(5) * Math.PI * 2, seed: h(6), front });
  }
  return out;
}

/** The puffs of several events, capped at the newest IMPACT_MIST.maxEvents (the list is oldest first). */
export function buildImpactMist(events: readonly ImpactMistEventIn[]): ImpactMistPuff[] {
  const out: ImpactMistPuff[] = [];
  for (const ev of events.filter((e) => e.strength > 0).slice(-IMPACT_MIST.maxEvents)) out.push(...buildImpactMistPuffs(ev));
  return out;
}

/** The most puffs buildImpactMist returns: the size of the view's instance buffers. */
export const IMPACT_MIST_MAX_PUFFS = IMPACT_MIST.maxEvents * (IMPACT_MIST.back + IMPACT_MIST.front);

/** CPU twin of the shader's density (impact-mist.wgsl.ts): 0..1 at a point of the quad, `p` in -1..1. */
export function impactMistDensityCpu(px: number, py: number, seed: number): number {
  const M = IMPACT_MIST;
  const a = Math.atan2(py, px), s = seed * 6.2831853;
  const lobes = Math.sin(a * 3 + s) * 0.5 + Math.sin(a * 5 + s * 2.3) * 0.3 + Math.sin(a * 8 + s * 4.1) * 0.2;
  const edge = 1 - M.lobe * (0.5 + 0.5 * lobes);
  const d = 1 - smooth(M.core, 1, Math.hypot(px, py) / edge);
  return d * d;
}
