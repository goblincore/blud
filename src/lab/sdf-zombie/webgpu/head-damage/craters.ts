// src/lab/sdf-zombie/webgpu/head-damage/craters.ts
//
// Trace region anchors and limit wound depth against the posed skull.

import type { Vec3 } from '../../types';
import type { BuildResult } from '../../build-body';
import { clothifyWound, tearWound, woundCarveNormal, worldHitToWound, type Wound } from '../../damage';
import { flailTear } from '../../torn-lips';
import { sdPrimitive } from '../../validate';
import { HEAD_REGIONS, REGION_TUNING, isSkullRegion, type HeadRegion, type SkullRegion } from '../../head-damage';
import { rotate, type HeadFrame } from '../../head-deform';
import { eyeRayStart } from '../../head-eye';
import { snapToSurface, traceRaySurface } from '../flail-strike';
import type { ActorHead } from './contract';
import { HEAD_LEAF } from './tuning';
import { add, sub } from '../../vec';
import { unit, normalAt } from './geometry';

/** Outside the head on a region's hs line: the leaf traces from here toward the head centre. The orbits use
 *  eyeRayStart (in front of the face on the eye's line, as v1's socket did); the rest start 1.5 head radii
 *  out along their hs direction — `anchor`'s when the region has one (state.anchor), else the centre's. */
export function regionRayStart(frame: HeadFrame, r: HeadRegion, anchor?: readonly [number, number, number]): Vec3 {
  if (r === 'orbitL') return eyeRayStart(frame, 'L');
  if (r === 'orbitR') return eyeRayStart(frame, 'R');
  const hs = anchor && Math.hypot(anchor[0], anchor[1], anchor[2]) > 0.2 ? anchor : HEAD_REGIONS[r];
  const k = 1.5 / (Math.hypot(hs[0], hs[1], hs[2]) || 1);
  return add(frame.centre, rotate(frame.quat, [hs[0] * frame.axes[0] * k, hs[1] * frame.axes[1] * k, hs[2] * frame.axes[2] * k]));
}

/** A region crater's carve depth at `flesh` (HEAD_LEAF.carve): `full` is worldHitToWound's depth, `skull` the
 *  measured anchor-to-skull depth along the inward normal (Infinity: no skull under it). */
export function regionCarve(r: HeadRegion, flesh: number, full: number, skull = Infinity): number {
  const C = HEAD_LEAF.carve;
  const bone = r === 'orbitL' || r === 'orbitR' ? REGION_TUNING.orbitExposed : REGION_TUNING.skullExposed;
  if (flesh < bone) return Number.isFinite(skull) ? Math.max(full, skull + C.skullBite) : full;
  const t = Math.min(1, Math.max(0, (1 - flesh) / (1 - bone)));
  const ramp = C.shallow + (C.preBone - C.shallow) * t;
  return Math.min(full, Math.max(C.minDepth, Math.min(ramp, skull - C.skullGap)));
}

export function createCraters() {
  let traceMissWarned = false;

  /** Trace from `from` toward the head centre onto the posed surface; a miss falls back to the nearest
   *  point on the head (snapToSurface) and warns once. */
  function surfaceToward(field: (p: Vec3) => number, from: Vec3, frame: HeadFrame, along?: Vec3): Vec3 {
    const d = along ?? sub(frame.centre, from);
    const l = Math.hypot(d[0], d[1], d[2]);
    const hit = l > 1e-6 ? traceRaySurface(field, from, [d[0] / l, d[1] / l, d[2] / l], l + 0.1) : null;
    if (hit) return hit;
    if (!traceMissWarned) {
      traceMissWarned = true;
      console.warn('[head-damage] a head trace missed the posed surface; snapping to the nearest point instead');
    }
    return snapToSurface(field, from);
  }

  interface Kit {
    surfaceOf: (reg: HeadRegion) => Vec3;
    crater: (reg: HeadRegion | 'brain' | 'burst-exit', at: Vec3, radius: number, carveAs?: SkullRegion) => Wound;
  }
  /** The per-hit surface tracer and crater stamper. `carveAs`: carve this crater as that skull region at flesh 0
   *  (the burst's exit crater has no region of its own). */
  function forHit(h: ActorHead, frame: HeadFrame, posed: BuildResult, yaw: number, field: (q: Vec3) => number): Kit {
    // Region surface points, traced once per hit on the posed (un-carved) surface.
    const surf = new Map<HeadRegion, Vec3>();
    const surfaceOf = (reg: HeadRegion): Vec3 => {
      let p = surf.get(reg);
      // An orbit is traced straight back along the head's forward (on the painted eye's line: toward the centre
      // it would land ~2 cm nearer the nose); the other regions toward the head centre.
      const back = reg === 'orbitL' || reg === 'orbitR' ? rotate(frame.quat, [0, 0, -1]) : undefined;
      const anchor = isSkullRegion(reg) ? h.model.anchor[reg] : undefined;
      if (!p) { p = surfaceToward(field, regionRayStart(frame, reg, anchor), frame, back); surf.set(reg, p); }
      return p;
    };
    // The shallowest depth below the anchor plane at which the carve (a sphere of `radius` round the anchor, clipped
    // by a slab along the inward normal) first cuts the skull — the head's bone prims, the field the mesh skeleton
    // is extracted from. Sampled over the carve's whole footprint (a centre column + rings at 1/3, 2/3 and 0.95 of
    // the radius, 8 columns each), not just under the anchor: the brow ridge sits 9 mm shallower off-axis.
    const skullBones = (posed.bonePrims ?? []).filter(p => p.op === 'bone' && p.limb === 'head' && !p.dead);
    const skullDepth = (at: Vec3, radius: number): number => {
      if (!skullBones.length) return Infinity;
      const n = normalAt(field, at);
      const t1 = unit(Math.abs(n[1]) < 0.9 ? [n[2], 0, -n[0]] : [0, -n[2], n[1]]);
      const t2: Vec3 = [n[1] * t1[2] - n[2] * t1[1], n[2] * t1[0] - n[0] * t1[2], n[0] * t1[1] - n[1] * t1[0]];
      let best = Infinity;
      const column = (u: number, v: number): void => {
        const lat2 = u * u + v * v;
        for (let d = 0; d < best && d * d + lat2 < radius * radius; d += 0.0005) {
          const q: Vec3 = [
            at[0] + t1[0] * u + t2[0] * v - n[0] * d, at[1] + t1[1] * u + t2[1] * v - n[1] * d, at[2] + t1[2] * u + t2[2] * v - n[2] * d,
          ];
          if (skullBones.some(p => sdPrimitive(q, p) < 0)) { best = d; return; }
        }
      };
      column(0, 0);
      for (const f of [1 / 3, 2 / 3, 0.95]) {
        for (let k = 0; k < 8; k++) column(Math.cos(k * Math.PI / 4) * f * radius, Math.sin(k * Math.PI / 4) * f * radius);
      }
      return best;
    };
    const crater = (reg: HeadRegion | 'brain' | 'burst-exit', at: Vec3, radius: number, carveAs?: SkullRegion): Wound => {
      const w = worldHitToWound(posed.prims, at, radius, 'blast', yaw, field);
      w.headSlot = 'keep'; w.headRegion = reg; w.severRadius = 0;
      let skull: number | null = null;
      const as: HeadRegion | undefined = carveAs ?? (reg === 'brain' || reg === 'burst-exit' ? undefined : reg);
      if (as !== undefined && w.carveDepth !== undefined) {
        const sd = skullDepth(at, radius);
        skull = Number.isFinite(sd) ? sd : null;
        // The carve's depth slab clips the sphere (radius `radius`): deeper than the radius carves nothing more.
        w.carveDepth = Math.min(radius, regionCarve(as, carveAs ? 0 : h.model.flesh[as], w.carveDepth, sd));
      }
      h.craters[reg] = { radius: w.radius, carveDepth: w.carveDepth ?? null, skull, at: [at[0], at[1], at[2]], inward: woundCarveNormal(posed.prims, w, yaw) };
      // TORN LIPS (v1.5b, torn-lips.ts): every region crater (and the brain's) is torn at full.
      return tearWound(clothifyWound(posed.prims, w, 'heavy'), flailTear('head'));
    };
    return { surfaceOf, crater };
  }

  return { forHit, surfaceToward };
}

export type Craters = ReturnType<typeof createCraters>;
