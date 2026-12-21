// src/lab/sdf-zombie/body-field/containment.ts
//
// Sample bone and organ surfaces and report the first breach of the flesh margin.

import type { Primitive, Vec3 } from '../types';
import { add, bendCtrl, len, scale as vscale, sub } from '../vec';
import type { Body } from './contract';
import { type FleshSolid, type FleshIndex, fleshIndex, solidsNear, fleshAbove } from './flesh-index';

/** How far inside the flesh a bone surface must sit, in metres. Generous
 *  enough that a rig pose or a jiggle cannot push a compliant bone through
 *  the skin, tight enough that a real femur still fits inside a thigh. */
export const BONE_CONTAINMENT_MARGIN = 0.004;

/**
 * Every bone primitive must sit strictly inside the flesh field.
 *
 * The shader gates its bone fold on `nearWound`, which is only sound because
 * `min(flesh, bone) === flesh` wherever the flesh is intact. A protruding bone
 * breaks that identity ONLY outside the gate, so the fragment would appear and
 * disappear as the gate flips — the discontinuity class that produced the black
 * crack seams inside wound cavities. Catching it at build time is much cheaper
 * than recognising it on screen.
 *
 * Samples each bone prim's own surface rather than its bounding box: a capsule
 * shoved sideways can keep its radius and still breach, so radius alone is not
 * the test.
 *
 * Reads `body.bonePrims` — the dedicated bone array (wound pass r2) — NOT
 * `body.prims`. Bone no longer lives among the flesh prims; a prim with
 * `op: 'bone'` in `prims` folds nowhere (additive skip, carve skip) and is
 * inert, so there is nothing left to contain there. Organs (organs r3) ride
 * the same array under the same gate, so they are contained identically.
 *
 * The sampler is shape-aware, because sdPrimitive DIVIDES the sample point by
 * prim.scale: a prim with scale.x = 1.45 reaches 1.45 x radius in x, so
 * probing a plain sphere of radius r measures a shape the prim does not have
 * and misses every breach along a widened axis (the ribcage is authored as
 * exactly wide=1.45). It likewise follows radiusB (the taper) along the axis
 * and the quadratic Bezier control point for bent prims — both of which
 * deriveBones INHERITS from the flesh prim, so a derived bone is not the
 * straight untapered capsule a two-endpoint sampler assumed.
 */
export function checkBoneContainment(body: Body): string[] {
  const errs: string[] = [];
  const index = fleshIndex(body);
  (body.bonePrims ?? []).forEach((prim, i) => {
    if ((prim.op !== 'bone' && prim.op !== 'organ') || prim.dead) return;
    const first = boneBreach(body, prim, index);
    if (first !== null) {
      errs.push(
        `bone/organ prim ${i} (${prim.limb}) breaches the flesh surface at ` +
        `[${first.map(v => v.toFixed(3)).join(', ')}] — bone must sit at least ` +
        `${BONE_CONTAINMENT_MARGIN}m inside the flesh — bone tubes are hidden by the ` +
        `flesh DEPTH alone, so a breaching bone shows through intact skin`);
    }
  });
  return errs;
}

// A fixed low-discrepancy-ish sphere sampling. 26 directions — the 6 axes,
// 12 edge midpoints and 8 corners of a cube, normalised — is enough to catch
// a breach without making validation quadratic in prim count.
const BREACH_DIRS: Vec3[] = [];
for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) {
  if (x === 0 && y === 0 && z === 0) continue;
  const l = Math.hypot(x, y, z);
  BREACH_DIRS.push([x / l, y / l, z / l]);
}

/**
 * The points boneBreach probes on ONE bone's surface, in probe order. Exported
 * so a test can hold the fast decision to the full field on exactly these.
 */
export function breachSamples(prim: Primitive): Vec3[] {
  const STATIONS = 5;
  const ctrl = prim.bend === undefined ? undefined : bendCtrl(prim.a, prim.b, prim.bend);
  const out: Vec3[] = [];
  for (let s = 0; s <= STATIONS; s++) {
    const t = s / STATIONS;
    // Centre line: the straight chord, or the quadratic Bezier through the
    // control point — the same curve sdPrimitive's bent branch evaluates.
    const at = (k: 0 | 1 | 2): number => ctrl === undefined
      ? prim.a[k] + (prim.b[k] - prim.a[k]) * t
      : (1 - t) * (1 - t) * prim.a[k] + 2 * (1 - t) * t * ctrl[k] + t * t * prim.b[k];
    const centre: Vec3 = [at(0), at(1), at(2)];
    // Taper: radius runs linearly to radiusB across the SAME parameter the
    // endpoints interpolate, matching sdRoundCone's lerp.
    const r = prim.radiusB === undefined
      ? prim.radius : prim.radius + (prim.radiusB - prim.radius) * t;
    for (const d of BREACH_DIRS) {
      // SCALE IS LOAD-BEARING: sdPrimitive divides by prim.scale, so a prim
      // with scale.x 1.45 reaches 1.45 * r in x. Sampling at r alone probes
      // a sphere the prim does not have.
      out.push([
        centre[0] + d[0] * r * prim.scale[0],
        centre[1] + d[1] * r * prim.scale[1],
        centre[2] + d[2] * r * prim.scale[2],
      ]);
    }
  }
  return out;
}

/**
 * First breaching sample on ONE bone's surface, or null if it stays
 * BONE_CONTAINMENT_MARGIN inside the flesh everywhere sampled. The shared
 * sampler for checkBoneContainment (report) and buildBody's derivation
 * filter (drop) — one sampling implementation, two consumers. Pass one
 * `fleshIndex(body)` across many bones of the same body to build it once.
 */
export function boneBreach(body: Body, prim: Primitive, index: FleshIndex | null = fleshIndex(body)): Vec3 | null {
  const pts = breachSamples(prim);
  // The bounding solids are found per STATION (one ring of BREACH_DIRS), not
  // per bone: a long torso bone's sphere overlaps most of a detail body.
  const ring = BREACH_DIRS.length;
  let near: FleshSolid[] | undefined;
  for (let i = 0; i < pts.length; i++) {
    if (index !== null && i % ring === 0) {
      let c: Vec3 = [0, 0, 0];
      for (let j = i; j < i + ring; j++) c = add(c, pts[j]!);
      c = vscale(c, 1 / ring);
      let reach = 0;
      for (let j = i; j < i + ring; j++) reach = Math.max(reach, len(sub(pts[j]!, c)));
      near = solidsNear(index, c, reach);
    }
    // sdBody walks prims only, and bone is not in prims any more, so this
    // is the FLESH field — exactly the surface the bone must stay inside.
    if (fleshAbove(pts[i]!, body, -BONE_CONTAINMENT_MARGIN, index, near)) return pts[i]!;
  }
  return null;
}
