// src/lab/sdf-zombie/body-field/flesh-index.ts
//
// Bound flesh queries with nearby solids and fall back to the full field for uncertain samples.

import type { Primitive, Vec3 } from '../types';
import { boxReach, shellReach, strandReach } from '../extent';
import { bendCtrl, len, lerp, sub } from '../vec';
import { sdGroove, smax } from './blend';
import type { Body } from './contract';
import { sdBody } from './distance';
import { sdPrimitive } from './primitive';

/**
 * THE CHEAP SIDE OF A THRESHOLD TEST (2026-10-26). Bone containment and the
 * connectivity probe never need the flesh field's VALUE, only which side of a
 * threshold it is on, and on a body carrying a `.detail` file's ~1,300 relief
 * prims a full `sdBody` per sample made `buildBody` take minutes (every derived
 * bone, 156 samples, each folding every prim).
 *
 * The test is decided EXACTLY, never approximated: the answer equals
 * `sdBody(p, body) > t` for every input (flesh-above.test.ts holds every shipped
 * character's samples to it). It works from an UPPER bound, which the fold
 * provides for free:
 *
 *   - ADDITIVE PASS. Each step is `smin(d, x, k) = min(d, x) - h*h*kk/4` with
 *     `h*h*kk/4 >= 0`, or a chamfer `min(min(d, x), ...)`; in floats as in
 *     reals, neither returns more than `min(d, x)`. So the running value never
 *     rises, and after the pass it is <= EVERY additive prim's own distance:
 *     the min over any SUBSET of them is a rigorous bound. The subset is the
 *     solids whose bounding sphere holds `p` (the ones that can be negative
 *     there), found per sampling station so a sample walks a few dozen
 *     prims, not all.
 *   - CARVE PASS. `smax` and `sdGroove` are monotone non-decreasing in the
 *     running value with slope <= 1, so pushing the bound through every live
 *     carve in fold order bounds the carved result, plus CARVE_SLACK per carve
 *     for float rounding (a few ulps at these magnitudes, ~1e-16; the slack is
 *     seven orders larger). Carves are few, so this pass evaluates them all.
 *
 * Bound <= t settles "not above"; otherwise the full `sdBody` decides. Inside
 * samples settle cheaply, so the full fold runs only where the bound is too
 * loose (within a blend width of the surface) and on the one breaching sample
 * a breaching bone stops at.
 */
const CARVE_SLACK = 1e-9;

export interface FleshSolid { prim: Primitive; c: Vec3; r: number }

/** The prims an upper bound reads: live additive solids with bounding spheres, live carves in fold order. Null
 *  for a split body, whose field is not the prim fold. */
export interface FleshIndex { solids: FleshSolid[]; carves: Primitive[] }

export function fleshIndex(body: Body): FleshIndex | null {
  if (body.split) return null;
  const solids: FleshSolid[] = [];
  const carves: Primitive[] = [];
  for (const cl of body.clusters) {
    if (!cl.alive) continue;
    for (let i = cl.start; i < cl.start + cl.count; i++) {
      const prim = body.prims[i]!;
      if (prim.dead || prim.op === 'bone' || prim.op === 'organ') continue;
      if (prim.op === 'sub' || prim.op === 'groove') { carves.push(prim); continue; }
      const s = primSphere(prim);
      solids.push({ prim, c: s.c, r: s.r });
    }
  }
  return { solids, carves };
}

/** A sphere holding the prim's surface: centred on the chord midpoint (orientation rotates about it), out to the
 *  farthest end or control point plus the outer reach. Only steers which prims bound a sample, so a loose fit
 *  costs speed, never correctness. */
function primSphere(prim: Primitive): { c: Vec3; r: number } {
  const c = lerp(prim.a, prim.b, 0.5);
  let far = len(sub(prim.a, c));
  if (prim.bend !== undefined) far = Math.max(far, len(sub(bendCtrl(prim.a, prim.b, prim.bend), c)));
  const maxScale = Math.max(prim.scale[0], prim.scale[1], prim.scale[2]);
  const rMax = Math.max(prim.radius, prim.radiusB ?? prim.radius) * boxReach(prim.box) * strandReach(prim.strand);
  return { c, r: far + rMax * maxScale + shellReach(prim) };
}

/** The solids whose sphere reaches within `reach` of `c`: a region's candidates for fleshAbove. */
export function solidsNear(index: FleshIndex, c: Vec3, reach: number): FleshSolid[] {
  const out: FleshSolid[] = [];
  for (const s of index.solids) {
    const dx = s.c[0] - c[0], dy = s.c[1] - c[1], dz = s.c[2] - c[2], r = s.r + reach;
    if (dx * dx + dy * dy + dz * dz <= r * r) out.push(s);
  }
  return out;
}

/** Exactly `sdBody(p, body) > t`, settled by the upper bound when it can be (see CARVE_SLACK). `solids` must come
 *  from `index` (any subset is sound); a null index means the full field. */
export function fleshAbove(p: Vec3, body: Body, t: number, index: FleshIndex | null, solids?: FleshSolid[]): boolean {
  if (index !== null) {
    let u = Infinity;
    for (const s of solids ?? index.solids) {
      const dx = p[0] - s.c[0], dy = p[1] - s.c[1], dz = p[2] - s.c[2];
      if (dx * dx + dy * dy + dz * dz > s.r * s.r) continue;
      const x = sdPrimitive(p, s.prim);
      if (x < u) u = x;
    }
    if (u !== Infinity) {
      for (const prim of index.carves) {
        u = prim.op === 'sub'
          ? smax(u, -sdPrimitive(p, prim), prim.blendK)
          : sdGroove(u, sdPrimitive(p, prim), prim.grooveDepth ?? 0, prim.grooveWidth ?? 0);
        u += CARVE_SLACK;
      }
      if (u <= t) return false;
    }
  }
  return sdBody(p, body) > t;
}
