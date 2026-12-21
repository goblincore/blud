// src/lab/sdf-zombie/gib-parts/blast.ts
//
// Select the bones a blast releases and remap the cut links into stable priority order.

import type { BuildResult } from '../build-body';
import type { GibBlastOptions, GibCutLink, GibPlan } from './contract';
import { gibPlan } from './plan';

// Lower ranks survive a tighter budget. Seven slots fit the head, chest,
// four upper limbs and ribcage on a complete humanoid.
const BLAST_RANK = {
  head: 0,
  torsoChest: 1,
  limbUpper: 2,
  cage: 3,
  limbLower: 4,
  torsoOther: 5,
  organ: 6,
  extraBone: 7,
} as const;

/** Which band a piece id belongs to. */
function blastRank(part: string): number {
  if (part === 'head') return BLAST_RANK.head;
  if (part === 'torso.chest') return BLAST_RANK.torsoChest;
  if (part === 'bone.cage') return BLAST_RANK.cage;
  if (part === 'organ.gut') return BLAST_RANK.organ;
  if (part.startsWith('bone.')) return BLAST_RANK.extraBone;
  if (part.startsWith('torso.')) return BLAST_RANK.torsoOther;
  if (part.endsWith('.upper')) return BLAST_RANK.limbUpper;
  if (part.endsWith('.lower')) return BLAST_RANK.limbLower;
  return BLAST_RANK.torsoOther;
}

/**
 * Rank the same partition used by the complete plan. Keep the head and upper
 * limbs early so even a tight budget preserves the split silhouette.
 */
export function gibBlastPlan(body: BuildResult, opts: GibBlastOptions = {}): GibPlan {
  const plan = gibPlan(body, { bones: opts.bones ?? 'core', organs: opts.organs });
  const ranked = plan.pieces.filter(p => {
    if (p.kind !== 'bone') return true;
    // The head and pelvic band carry their own bones. A severed limb already left with its bones.
    if (p.part === 'bone.skull' || p.part === 'bone.pelvis') return false;
    return body.clusters.some(c => c.limb === p.limb && c.alive);
  }).map(p => ({ piece: p, rank: blastRank(p.part) }));

  // Preserve authored order within each band. The links still index the original plan.
  const pieces = ranked.sort((a, b) => a.rank - b.rank).map(row => row.piece);
  const index = new Map(pieces.map((piece, i) => [piece, i]));
  const cuts: GibCutLink[] = [];
  for (const c of plan.cuts) {
    const a = index.get(plan.pieces[c.a]!);
    const b = index.get(plan.pieces[c.b]!);
    if (a === undefined || b === undefined) continue;
    cuts.push({ ...c, a: Math.min(a, b), b: Math.max(a, b) });
  }
  cuts.sort((x, y) => x.a - y.a || x.b - y.b);
  return { pieces, cuts, up: plan.up };
}
