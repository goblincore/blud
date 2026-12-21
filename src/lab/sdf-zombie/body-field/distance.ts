// src/lab/sdf-zombie/body-field/distance.ts
//
// Evaluate closed or split bodies and identify the nearest additive primitive.

import type { Vec3 } from '../types';
import { splitField } from '../head-split';
import { smin, sminChamfer, sdGroove, smax } from './blend';
import type { Body } from './contract';
import { sdPrimitive } from './primitive';

/**
 * Field value over all live clusters, in fixed fold order.
 *
 * Two passes, and the order is load-bearing. Every ADDITIVE primitive folds
 * first, then every carve is subtracted from the assembled result. Carving
 * per-cluster instead would restructure a non-associative smooth-min fold and
 * change the surface everywhere, forcing a retune of every authored blendK.
 *
 * Mirrors the two passes in webgpu/march/map-body.wgsl.ts. This
 * field also backs click-to-shoot raycasting, so drift means shots land where
 * the body isn't — or inside an eye socket. primScale.w semantics are shared
 * with the shaders: 0 add, 1 carve, 2 dead — dead prims skip BOTH passes.
 *
 * A body with a `split` (the head split) returns head-split.ts's split field
 * over this fold: the mirror of mapBody's three-piece union. The fold itself
 * (`sdBodyClosed`) never looks at `split`, so the split cannot recurse.
 */
export function sdBody(p: Vec3, body: Body): number {
  return body.split ? splitField(body.split, q => sdBodyClosed(q, body), p) : sdBodyClosed(p, body);
}

/** sdBody's fold, the split ignored: the body as its prims say. */
export function sdBodyClosed(p: Vec3, body: Body): number {
  let d = 1e9;
  for (const c of body.clusters) {
    if (!c.alive) continue;
    for (const prim of body.prims.slice(c.start, c.start + c.count)) {
      if (prim.op === 'sub' || prim.op === 'groove' || prim.op === 'bone'
        || prim.op === 'organ' || prim.dead) continue;
      d = prim.blendProfile === 'chamfer'
        ? sminChamfer(d, sdPrimitive(p, prim), prim.blendK)
        : smin(d, sdPrimitive(p, prim), prim.blendK);
    }
  }
  for (const c of body.clusters) {
    if (!c.alive) continue;
    for (const prim of body.prims.slice(c.start, c.start + c.count)) {
      if (prim.dead) continue;
      // 'bone' matches neither branch on purpose: it is not a carve, and the
      // CPU field never shows it (see the bit-identical test in validate.test.ts).
      if (prim.op === 'sub') {
        d = smax(d, -sdPrimitive(p, prim), prim.blendK);
      } else if (prim.op === 'groove') {
        d = sdGroove(d, sdPrimitive(p, prim), prim.grooveDepth ?? 0, prim.grooveWidth ?? 0);
      }
    }
  }
  return d;
}

/**
 * Index into `body.prims` of the ADDITIVE primitive closest to `p`, or -1 if
 * the body has no live additive prims. This is the CPU mirror of the shader's
 * `hitBest` (march.wgsl.ts) — the same arg-min the paint lookup uses — so a
 * surface point can be attributed to the `.blob` line that authored it.
 * Carves and grooves shape the surface but never own it, exactly as on the
 * GPU. Evaluated without the shader's cluster-bounds cull, which only matters
 * off-surface.
 */
export function nearestPrim(p: Vec3, body: Body): number {
  let best = -1, bestD = Infinity;
  for (const c of body.clusters) {
    if (!c.alive) continue;
    for (let i = c.start; i < c.start + c.count; i++) {
      const prim = body.prims[i]!;
      if (prim.op === 'sub' || prim.op === 'groove' || prim.op === 'bone'
        || prim.op === 'organ' || prim.dead) continue;
      const d = sdPrimitive(p, prim);
      if (d < bestD) { bestD = d; best = i; }
    }
  }
  return best;
}
