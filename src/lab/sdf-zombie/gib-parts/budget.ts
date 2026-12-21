// src/lab/sdf-zombie/gib-parts/budget.ts
//
// Choose the pieces and reserve their slots before the actor starts tearing.

import type { BuildResult } from '../build-body';
import type { Primitive } from '../types';
import { bodyUp } from './anatomy';
import { gibBlastPlan } from './blast';
import type { GibPiece, GibTierPlan, GibTierPlanOptions } from './contract';

/**
 * ONE CHUNK PER LIVE CLUSTER, with the source indices the rupture needs.
 *
 * This is `sever.ts`'s `gibAll` shape (same live-prim filter, same
 * cluster-bone filter, same origin) but carrying `srcPrims`/`srcBones`, which
 * `gibAll` never did. It exists for the BUDGET TIER PLANNER (task 3): the
 * preview has to be drawn from the SAME regions the release will spawn, and a
 * cluster-tier preview that could not name the body prims would have to fall
 * back to the full set — the exact "preview rich, spawn cheap" mismatch this
 * task fixes. No cuts: one chunk per whole cluster shares no plane with
 * another, so there is nothing for the seam term to open.
 */
export function gibClusterPieces(body: BuildResult): GibPiece[] {
  const out: GibPiece[] = [];
  body.clusters.forEach((c, ci) => {
    if (!c.alive) return;
    const prims: Primitive[] = [];
    const srcPrims: number[] = [];
    for (let i = c.start; i < c.start + c.count; i++) {
      const p = body.prims[i];
      if (p && !p.dead) { prims.push({ ...p }); srcPrims.push(i); }
    }
    if (prims.length === 0) return;
    const bones: Primitive[] = [];
    const srcBones: number[] = [];
    (body.bonePrims ?? []).forEach((b, j) => {
      if (b.cluster === ci && !b.dead) { bones.push({ ...b }); srcBones.push(j); }
    });
    out.push({
      limb: c.limb, part: c.limb, kind: 'limb',
      prims, bones, origin: c.center, tornAt: [], radius: c.radius, srcPrims, srcBones,
    });
  });
  return out;
}

/**
 * The preview and release share one reservation. A tight budget takes a
 * priority prefix so the limbs stay split. Only explicit cluster mode
 * releases whole clusters.
 */
export function gibTierPlan(
  body: BuildResult,
  budget: number,
  opts: GibTierPlanOptions = {},
): GibTierPlan {
  const mode = opts.mode ?? 'parts';
  if (mode === 'clusters') {
    const pieces = gibClusterPieces(body);
    return { plan: { pieces, cuts: [], up: bodyUp(body) }, tier: 'clusters', reserve: pieces.length };
  }
  const full = gibBlastPlan(body, { bones: opts.bones ?? 'core', organs: opts.organs ?? true });
  if (full.pieces.length <= budget) {
    return { plan: full, tier: 'parts', reserve: full.pieces.length };
  }
  // BOUNDED DEGRADATION: a prefix of the priority order, never a merge. The head
  // is rank 0, so `max(1, budget)` always contains it.
  const keep = full.pieces.slice(0, Math.max(1, Math.min(budget, full.pieces.length)));
  // A prefix preserves piece indices and the order of the surviving cuts.
  const cuts = full.cuts.filter(c => c.a < keep.length && c.b < keep.length);
  return {
    plan: { pieces: keep, cuts, up: full.up },
    tier: keep.length === full.pieces.length ? 'parts' : 'parts-slice',
    reserve: keep.length,
  };
}
