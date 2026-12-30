// src/lab/sdf-zombie/gib-parts/anatomy.ts
//
// Split the torso along its own axis and limbs at their authored joints, linking adjacent pieces.

import type { BuildResult } from '../build-body';
import type { LimbId, Primitive, Vec3 } from '../types';
import { dot, len, normalize, sub } from '../vec';
import type { GibCut, GibCutLink, GibPiece, IdxPrim } from './contract';
import { capAt, cutBetween, GIB_CUT } from './cuts';
import { centroid, extentOf, piece } from './pieces';

/**
 * The body's own cranial axis, from the torso's centre to the head's. Used to
 * split the torso into cranial/caudal halves and NOT world Y: a blasted actor
 * may be collapsed, crawling, or already toppled by the meter, and a world-Y
 * split would then slice a lying body into head-end and feet-end slabs and call
 * the slab nearest the sky a "chest".
 */
export function bodyUp(body: BuildResult): Vec3 {
  const torso = body.clusters.find(c => c.limb === 'torso');
  const head = body.clusters.find(c => c.limb === 'head');
  if (!torso || !head) return [0, 1, 0];
  const d = sub(head.center, torso.center);
  return len(d) < 1e-4 ? [0, 1, 0] : normalize(d);
}

/** Midpoint of a prim's endpoints — its centre for banding purposes. Bend is
 *  deliberately ignored: only the ORDER of pieces along the axis matters, and a
 *  bent prim's chord orders the same as its curve. */
function primCentre(p: Primitive): Vec3 {
  return [(p.a[0] + p.b[0]) / 2, (p.a[1] + p.b[1]) / 2, (p.a[2] + p.b[2]) / 2];
}

/** The authored bone name in the form every rule here matches on. The cast is
 *  not consistent (`upperArm` on the zombie, `upperarm` on the soldier), so
 *  every comparison is case-folded — a rule that matched only one spelling
 *  would silently leave that character's arm whole again. */
function boneKey(p: Primitive): string {
  return (p.bone ?? '').toLowerCase();
}

/** Bone names that belong to the DISTAL half of a limb. */
function isDistalBone(key: string): boolean {
  return key.startsWith('forearm') || key.startsWith('hand')
    || key.startsWith('shin') || key.startsWith('foot') || key.startsWith('toes');
}

/** Bone names that are the pelvic mass of the torso. */
function isPelvicBone(key: string): boolean {
  return key === 'pelvis' || key === 'hips';
}

/**
 * CHEST / ABDOMEN / PELVIS.
 *
 * The pelvic prims are the ones authored on the pelvis bone. What is left rides
 * the spine, and is split at the MIDDLE OF ITS OWN AXIAL RANGE rather than at a
 * fixed height: the zombie's three spine blobs (ribcage, mid-chest, gut) come
 * out 2 + 1, and a character with a longer spine still comes out as an upper
 * and a lower half instead of as one piece and a crumb.
 */
export function splitTorso(ips: IdxPrim[], up: Vec3, centre: Vec3): GibGroups {
  const pelvic = ips.filter(x => isPelvicBone(boneKey(x.p)));
  const axial = ips.filter(x => !isPelvicBone(boneKey(x.p)));
  if (axial.length === 0) return { pieces: [piece('torso', 'torso.pelvis', ips, centre, [])], cuts: [] };

  const proj = (x: IdxPrim) => dot(sub(primCentre(x.p), centre), up);
  const sorted = [...axial].sort((a, b) => proj(b) - proj(a));
  const hi = proj(sorted[0]!);
  const lo = proj(sorted[sorted.length - 1]!);
  const mid = (hi + lo) / 2;
  // A mid-line exactly on a prim's centre would otherwise fall to one side by
  // float noise; `<=` puts it in the abdominal half, which is the smaller of
  // the two on every character here and so the one that can afford it.
  const cranial = sorted.filter(x => proj(x) > mid);
  const caudal = sorted.filter(x => proj(x) <= mid);

  const parts: { id: string; ips: IdxPrim[] }[] = [];
  if (cranial.length === 0) parts.push({ id: 'torso.abdomen', ips: [...caudal, ...cranial] });
  else {
    if (cranial.length > 0) parts.push({ id: 'torso.chest', ips: cranial });
    if (caudal.length > 0) parts.push({ id: 'torso.abdomen', ips: caudal });
  }
  if (pelvic.length > 0) parts.push({ id: 'torso.pelvis', ips: pelvic });

  const groups = assemble(parts, up, 'torso');
  // RIBCAGE-BAND WEIGHTING (see GibPiece.peel). The cranial half is weighted
  // UP for the rupture's non-rigid slough and the caudal half down, so the flesh
  // over the cage is drawn off harder than the gut/pelvis and the band is
  // emptied by the shape change. This replaced the 2026-09-16 task-3 rigid
  // cranial lift, which the owner rejected: the chest rose into the head and
  // read as a swollen head. The counterweight on the abdomen is what keeps the
  // whole band opening over the cage rather than the chest merely translating.
  //
  // The PELVIS takes the SAME counterweight as the abdomen so the weighting
  // cancels across their shared cut — the abdomen/pelvis seam then opens on the
  // blast push exactly as it always did.
  for (const p of groups.pieces) {
    if (p.part === 'torso.chest') p.peel = 1;
    else if (p.part === 'torso.abdomen' || p.part === 'torso.pelvis') p.peel = -0.7;
  }
  return groups;
}

/**
 * UPPER / LOWER per limb, by the authored bone name. `isDistalBone` is the
 * whole rule: the elbow and the knee are where the prim authoring changes bone,
 * and using the names means a character with an extra segment (the soldier's
 * separate `hand` and `foot`) still splits at the joint it actually has.
 */
export function splitLimb(ips: IdxPrim[]): GibGroups {
  const lower = ips.filter(x => isDistalBone(boneKey(x.p)));
  const upper = ips.filter(x => !isDistalBone(boneKey(x.p)));
  const limb = ips[0]!.p.limb;
  // A limb whose prims are all on one side of the joint — a one-prim foot, or a
  // character with no forearm authored — is NOT split. Emitting an empty piece
  // would put a zero-volume chunk in the pool and a phantom in the census.
  if (upper.length === 0 || lower.length === 0) {
    return { pieces: [piece(limb, `${limb}.whole`, ips, centroid(ips.map(x => x.p)), [])], cuts: [] };
  }
  return assemble([
    { id: `${limb}.upper`, ips: upper },
    { id: `${limb}.lower`, ips: lower },
  ], null, limb);
}

/**
 * Order the groups along the cut axis, SEAL and CAP every cut between adjacent
 * ones, and emit the pieces. `axis` is the body's cranial direction for the
 * torso (the groups are already in cranial-to-caudal order) and null for a
 * limb, where the cut direction comes from the two prims' own endpoints.
 */
function assemble(
  parts: { id: string; ips: IdxPrim[] }[],
  axis: Vec3 | null,
  limb: LimbId,
): GibGroups {
  const cuts: (GibCut | undefined)[] = [];
  const primsOf = (part: { ips: IdxPrim[] }) => part.ips.map(x => x.p);
  for (let i = 0; i + 1 < parts.length; i++) {
    cuts[i] = cutBetween(primsOf(parts[i]!), primsOf(parts[i + 1]!), axis) ?? undefined;
  }

  const out: GibPiece[] = [];
  const links: GibCutLink[] = [];
  for (let i = 0; i < parts.length; i++) {
    const own = parts[i]!;
    const ownPrims = primsOf(own);
    const centre = centroid(ownPrims);
    // Radius from THIS PIECE's own reach, and only its own: the cut sphere has
    // to clear the face being cut, not the whole cluster's span. Both sides of
    // a cut measure differently and that is fine — each sphere's surface passes
    // through the plane at its own centre whatever its radius, so the two sides
    // still meet; only the shallowness of the arc differs.
    const radius = Math.max(GIB_CUT.minRadius, extentOf(ownPrims, centre) * GIB_CUT.radiusK);
    // The cut BELOW this piece (this piece keeps the -n side) and the cut ABOVE
    // it (keeps the +n side). Only the cuts this piece actually has a side of,
    // which is why they are tracked by index rather than by "all cuts".
    const below = i - 1 >= 0 ? cuts[i - 1] : undefined;
    const above = cuts[i];
    let prims = ownPrims.map(p => ({ ...p }));
    if (above) prims = capAt(prims, above, -1, radius);
    if (below) prims = capAt(prims, below, +1, radius);
    out.push({
      limb, part: own.id, kind: 'limb',
      prims, bones: [], origin: centre, tornAt: [],
      radius: extentOf(ownPrims, centre),
      srcPrims: own.ips.map(x => x.i), srcBones: [],
    });
    // The link this piece forms with the NEXT one, in piece indices. One piece
    // per part, so part i is piece i.
    if (above) links.push({ a: i, b: i + 1, at: above.at, n: above.n, overhang: above.overhang });
  }
  return { pieces: out, cuts: links };
}

/** A cluster's pieces plus the cuts between them, in piece indices local to
 *  the cluster. `gibPlan` offsets them into the whole-body plan. */
interface GibGroups {
  pieces: GibPiece[];
  cuts: GibCutLink[];
}
