// src/lab/sdf-zombie/gib-parts/skeleton.ts
//
// Group live bone rows into independent rigid pieces and preserve the original bone indices.

import type { BuildResult } from '../build-body';
import { BONE_GROUPS, groupCentroid, groupOf, limbOfGroup, type BoneGroup } from '../melt-bones';
import type { GibBoneRelease, GibPiece, IdxPrim } from './contract';
import { extentOf } from './pieces';

/** Core groups in a full plan. Blast plans keep the skull and pelvis with the flesh. */
export const CORE_BONE_GROUPS: readonly BoneGroup[] = ['skull', 'cage', 'pelvis'];

/**
 * THE SKELETON, AS ITS OWN PIECES.
 *
 * `partitionBones` groups the authored bone prims into the eleven rigid groups
 * a skeleton moves in and `groupCentroid` seeds each with its own centre of
 * mass, so this is a thin adapter over machinery the melt has used since
 * 2026-09-03 — and it inherits the melt's one trap: ORGANS RIDE THE SAME ARRAY
 * and are not bones (a rigid gut coil is not a thing), so they are filtered out
 * here exactly as `partitionBones` does.
 *
 * `limbOfGroup` decides the chunk's LIMB ID, which is not cosmetic: the chunk
 * view switches its face projection on for a 'head' limb, and a bare pale skull
 * wearing the zombie's painted eyes is worse than no skull at all. It maps the
 * skull group to 'torso' for that reason.
 */
export function bonePieces(body: BuildResult, release: GibBoneRelease): GibPiece[] {
  // Index-aware replacement for `partitionBones` (which drops the source
  // index): the plan needs each bone piece to name the `bonePrims` rows it
  // owns so the rupture can displace it as one rigid region.
  const parts = new Map<BoneGroup, IdxPrim[]>();
  for (let i = 0; i < body.bonePrims.length; i++) {
    const p = body.bonePrims[i];
    if (!p || p.op !== 'bone' || p.dead) continue;
    const g = groupOf(p.bone);
    const arr = parts.get(g);
    if (arr) arr.push({ p, i });
    else parts.set(g, [{ p, i }]);
  }
  const out: GibPiece[] = [];
  // Emitted in BONE_GROUPS order (not Map order) so the census and the tests
  // read the same sequence on every run — the Map is built from first-seen
  // order, which is stable today and would not be the day authoring moves a
  // line.
  for (const group of BONE_GROUPS) {
    const ips = parts.get(group);
    if (!ips || ips.length === 0) continue;
    if (release === 'core' && !CORE_BONE_GROUPS.includes(group)) continue;
    const bp = ips.map(x => x.p);
    const origin = groupCentroid(bp);
    out.push({
      limb: limbOfGroup(group),
      part: `bone.${group}`,
      kind: 'bone',
      prims: [],
      bones: ips.map(x => ({ ...x.p })),
      origin,
      radius: extentOf(bp, origin),
      tornAt: [],
      srcPrims: [],
      srcBones: ips.map(x => x.i),
    });
  }
  return out;
}
