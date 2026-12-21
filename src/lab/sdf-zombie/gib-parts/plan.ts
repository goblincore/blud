// src/lab/sdf-zombie/gib-parts/plan.ts
//
// Build one anatomical partition of the live body for full and blast plans.

import type { BuildResult } from '../build-body';
import { groupCentroid } from '../melt-bones';
import { bodyUp, splitLimb, splitTorso } from './anatomy';
import type { GibCutLink, GibPartsOptions, GibPiece, GibPlan, IdxPrim } from './contract';
import { extentOf, piece } from './pieces';
import { bonePieces } from './skeleton';

/**
 * Cut the clean pose once. Keep each piece's original row indices so
 * the preview and release can follow the same regions as the body moves.
 */
export function gibPlan(body: BuildResult, opts: GibPartsOptions = {}): GibPlan {
  const boneRelease = opts.bones ?? 'all';
  const up = bodyUp(body);
  const out: GibPiece[] = [];
  const cuts: GibCutLink[] = [];

  for (const c of body.clusters) {
    if (!c.alive) continue;
    // LIVE prims of this cluster, with their source indices carried.
    const ips: IdxPrim[] = [];
    for (let k = c.start; k < c.start + c.count; k++) {
      const p = body.prims[k];
      if (p && !p.dead) ips.push({ p, i: k });
    }
    if (ips.length === 0) continue;

    if (c.limb === 'head') {
      // Keep the face carves and skull on one head frame.
      out.push(piece(c.limb, 'head', ips, c.center, []));
      continue;
    }

    const groups = c.limb === 'torso'
      ? splitTorso(ips, up, c.center)
      : splitLimb(ips);
    const base = out.length;
    for (const g of groups.pieces) out.push(g);
    // The cuts come from `assemble`, where the pre-cap prims are still in
    // scope — recomputing them from a piece's prims would let an enormous cap
    // sphere become the "nearest endpoint pair" and move the plane.
    for (const l of groups.cuts) cuts.push({ ...l, a: base + l.a, b: base + l.b });
  }

  if (boneRelease !== 'off') {
    for (const g of bonePieces(body, boneRelease)) out.push(g);
  }
  if (opts.organs ?? true) {
    const organs: IdxPrim[] = [];
    for (let i = 0; i < body.bonePrims.length; i++) {
      const p = body.bonePrims[i];
      if (p && p.op === 'organ' && !p.dead) organs.push({ p, i });
    }
    if (organs.length > 0) {
      const op = organs.map(o => o.p);
      const origin = groupCentroid(op);
      out.push({
        limb: 'torso', part: 'organ.gut', kind: 'limb',
        prims: [], bones: organs.map(o => ({ ...o.p })), origin,
        radius: extentOf(op, origin),
        tornAt: [], srcPrims: [], srcBones: organs.map(o => o.i),
      });
    }
  }
  return { pieces: out, cuts, up };
}

/** Return the live pieces alone for callers that do not need the cut links. */
export function gibParts(body: BuildResult, opts: GibPartsOptions = {}): GibPiece[] {
  return gibPlan(body, opts).pieces;
}
