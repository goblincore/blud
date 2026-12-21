// src/lab/sdf-zombie/body-field/validation.ts
//
// Check body budgets, fold order, containment, cluster bounds and connectivity.

import type { ClusterInfo, Primitive, Vec3 } from '../types';
import { boxReach, shellReach, strandReach } from '../extent';
import { bendCtrl, len, lerp, sub } from '../vec';
import { checkBoneContainment } from './containment';
import type { ValidateOpts, Body } from './contract';
import { type FleshIndex, fleshIndex, solidsNear, fleshAbove } from './flesh-index';
import { MAX_PRIMS, MAX_CLUSTERS, MAX_CLUSTER_PRIMS } from './limits';

export function validateBody(body: Body, opts: ValidateOpts): string[] {
  const errs: string[] = [];

  // MAX_PRIMS bounds FLESH AND BONES TOGETHER: the data texture is sized from
  // that same total (bodyPrimStride, at most MAX_PRIMS wide) and the bone rows
  // ride the SAME allocation past primCount, so flesh
  // under the ceiling with bones overflowing it would have its bone rows
  // silently unread. The message names both counts so the author knows which
  // way to move.
  const boneCount = body.bonePrims?.length ?? 0;
  if (body.prims.length + boneCount > MAX_PRIMS)
    errs.push(
      `primitive count ${body.prims.length} flesh + ${boneCount} bone = ` +
      `${body.prims.length + boneCount} exceeds shader ceiling ${MAX_PRIMS}`);
  if (body.clusters.length > MAX_CLUSTERS)
    errs.push(`cluster count ${body.clusters.length} exceeds shader ceiling ${MAX_CLUSTERS}`);

  errs.push(...checkBoneContainment(body));

  // Per-cluster ceiling. The total staying under MAX_PRIMS does not save a
  // single fat cluster: the WGSL folds each one with a fixed 64-iteration loop,
  // so prim 65 onward is dropped WITHOUT an error and the surface just loses
  // geometry. Report it as the count against the bound so the author knows
  // which way to move.
  for (const c of body.clusters)
    if (c.count > MAX_CLUSTER_PRIMS)
      errs.push(
        `cluster "${c.limb}" holds ${c.count} primitives, over the per-cluster ` +
        `shader ceiling ${MAX_CLUSTER_PRIMS} — the fold silently truncates`);

  // Fold order: each cluster must own a contiguous run of same-limb primitives.
  for (const c of body.clusters) {
    const slice = body.prims.slice(c.start, c.start + c.count);
    if (slice.length !== c.count || slice.some(p => p.limb !== c.limb))
      errs.push(`cluster "${c.limb}" is not contiguous — fold order is corrupt`);
  }

  // Bounding spheres must contain their SOLID primitives, or the cull drops
  // real surface. Carves are skipped for the same reason clusters.ts excludes
  // them from the fit: they carry no surface to lose. Dead prims likewise —
  // they are not in the field. The connectivity check below deliberately does
  // NOT skip carves — it runs on the carved field, so a socket deep enough to
  // detach the head from the neck is reported.
  for (const c of body.clusters)
    for (const prim of body.prims.slice(c.start, c.start + c.count)) {
      if (prim.op === 'sub' || prim.op === 'bone' || prim.op === 'organ' || prim.dead) continue;
      const maxScale = Math.max(prim.scale[0], prim.scale[1], prim.scale[2]);
      // A bent prim's surface swings out to its control point, not just its
      // chord — sample the ctrl too or every strongly-bent horn reports as
      // escaping a sphere it actually stays inside.
      const ends = prim.bend === undefined
        ? [prim.a, prim.b]
        : [prim.a, prim.b, bendCtrl(prim.a, prim.b, prim.bend)];
      const rMax = Math.max(prim.radius, prim.radiusB ?? prim.radius) * boxReach(prim.box) * strandReach(prim.strand);
      // shellReach, not the inlined thickness the strand branch reintroduced:
      // it also carries the WARP amplitude, an order of magnitude larger than
      // a sheet's thickness and the term that actually bites.
      const reach = rMax * maxScale + shellReach(prim);
      for (const end of ends)
        if (len(sub(end, c.center)) + reach > c.radius + 1e-6)
          errs.push(`primitive in cluster "${c.limb}" escapes its bounding sphere`);
    }

  // Distance displacement breaks the Lipschitz bound; the step multiplier pays for it.
  if (opts.silhouetteNoiseAmp > (1 - opts.stepMultiplier) * 0.5)
    errs.push(
      `silhouette noise ${opts.silhouetteNoiseAmp} violates the Lipschitz bound at step ` +
      `multiplier ${opts.stepMultiplier} — lower the noise or the multiplier`);

  // Connectivity: every cluster must fuse into at least one other cluster.
  // Sample along the segment between cluster CORES; fused ⇒ the field stays
  // inside (negative) the whole way.
  //
  // Probe from a core rather than from `center`. A cluster centre is a BOUNDING
  // construct — the centroid of every endpoint — and nothing guarantees it lies
  // inside the flesh. A head carrying a dozen face primitives on the front of
  // the skull drags that centroid clean out of the cranium, at which point every
  // segment starts outside the surface and the whole body reports as
  // disconnected. The core below is inside its primitive by construction.
  if (body.clusters.length > 1) {
    const index = fleshIndex(body);
    for (const c of body.clusters) {
      const from = clusterCore(body, c);
      if (from === null) continue; // nothing solid to probe from
      const fused = body.clusters.some(o => {
        if (o.id === c.id) return false;
        const to = clusterCore(body, o);
        return to !== null && segmentInside(from, to, body, index);
      });
      if (!fused) errs.push(`cluster "${c.limb}" is disconnected — not fused to any other cluster`);
    }
  }

  return errs;
}

/**
 * A point guaranteed to be inside a cluster's flesh: the midpoint of its
 * fattest solid primitive, which sits `radius * minScale` deep inside that
 * primitive's own surface and therefore inside the union.
 *
 * Exported for `blob-checks.ts`'s `fused` check, which needs exactly this
 * "a point guaranteed inside" concept for its own segment probe and would
 * otherwise have to re-derive it — this is the one place that reasoning is
 * allowed to live. `body` only needs `prims`/`clusters`, so a `BuiltBody` or
 * any narrower same-shaped object works.
 */
export function clusterCore(body: Body, c: ClusterInfo): Vec3 | null {
  let best: Primitive | null = null;
  let bestDepth = -Infinity;
  for (const p of body.prims.slice(c.start, c.start + c.count)) {
    if (p.op === 'sub' || p.op === 'bone' || p.op === 'organ' || p.dead) continue;
    // A SHELL is a thin film riding a base's surface — its axis midpoint is
    // EMPTY, not the cluster's structural mass, so it must never win the core
    // selection (a collar base ellipsoid is often the fattest prim in the
    // cluster and would otherwise drag the fuse probe out of the flesh).
    if (p.shell) continue;
    // AN EXPLICIT `core` MARK WINS. The fattest-prim heuristic below is right
    // for a limb that is mostly one mass and wrong the moment a cluster
    // carries something fatter than its bone: the mouse's shoe ball (0.062)
    // out-ranked its thigh (0.038), the leg's core became the shoe, and the
    // fuse probe to the pelvis ran through open air. A first fix ranked
    // PAINTED prims below flesh — and broke the arms the moment the upper
    // arm was painted as a sleeve, because then the hand was the fattest
    // flesh and the probe started from a fingertip. Which prim is a limb's
    // structural mass is an authoring fact, not something to infer from
    // colour or size; the author says it with `core`.
    const depth = p.radius * Math.min(p.scale[0], p.scale[1], p.scale[2])
      + (p.core ? 1e3 : 0);
    if (depth > bestDepth) { bestDepth = depth; best = p; }
  }
  return best === null ? null : lerp(best.a, best.b, 0.5);
}

function segmentInside(from: Vec3, to: Vec3, body: Body, index: FleshIndex | null): boolean {
  const STEPS = 24;
  const near = index === null ? undefined : solidsNear(index, lerp(from, to, 0.5), len(sub(to, from)) / 2);
  for (let i = 0; i <= STEPS; i++)
    if (fleshAbove(lerp(from, to, i / STEPS), body, 0, index, near)) return false;
  return true;
}
