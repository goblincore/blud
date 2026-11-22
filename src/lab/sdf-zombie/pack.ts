// src/lab/sdf-zombie/pack.ts
//
// Packs a built body into the flat float arrays the SDF shaders read, plus dead-prim marking and bound groups.

import type { BuiltBody, Primitive, Vec3 } from './types';
import { bendCtrl } from './vec';
import { MAX_CLUSTERS, MAX_PRIMS, BONE_SEG_MAX, MAX_GROUP_PRIMS, MAX_CLUSTER_GROUPS } from './validate';
import { boxReach, shellReach, strandReach } from './extent';
import { orientShapesField } from './orient-shape';

export const PRIM_STRIDE = 4;    // vec4
export const CLUSTER_STRIDE = 4; // vec4

/** primScale.w encoding: 0 = additive, 1 = carve, 2 = dead (see markPrimDead). */
export const W_ADD = 0;
export const W_CARVE = 1;
export const W_DEAD = 2;
/** Cuts a channel along its surface rather than removing a solid. Handled in
 *  the carve pass beside W_CARVE — see sdGroove in validate.ts. */
export const W_GROOVE = 3;
/** Bone: a second material inside the flesh. Skipped by the additive fold and
 *  by the carve pass; folded as a hard `min` AFTER applyWounds, so it is only
 *  ever visible where a carve has eaten down to it. See
 *  docs/superpowers/specs/2026-09-01-wound-pass-r2-design.md §1. */
export const W_BONE = 4;
/** Organ: soft viscera inside the cavity. Rides the SAME array and the same
 *  nearWound gate as bone — the array is "things inside the flesh", not bones
 *  specifically — and differs only in material, so shading can tell a rib from
 *  a loop of gut by an identity read on this code. */
export const W_ORGAN = 5;

export interface PackedBody {
  primA: Float32Array;         // xyz = endpoint A, w = radius
  primB: Float32Array;         // xyz = endpoint B, w = blendK
  primScale: Float32Array;     // xyz = ellipsoid scale, w = 1 when this is a carve
  primQuat: Float32Array;      // xyzw = prim orientation; identity when absent
  /** x = radius at endpoint B, NEGATIVE when untapered; y = fold profile
   *  BITFIELD: bit 0 (1) chamfer, bit 1 (2) bent, bit 2 (4) shell,
   *  bit 3 (8) box, bit 4 (16) metal (SHADING-ONLY — every fold read of
   *  prof is a bit mask, so the bit never changes geometry), bit 5 (32)
   *  STRAND (hairlock — the strand bundle; strand.ts); zw spare
   *  (groove depth/width). Negative is the sentinel rather than "equal to radius"
   *  because 0 is a LEGITIMATE taper target — a true point is the whole
   *  reason the taper exists. */
  primShape: Float32Array;
  /** xyz = the quadratic Bezier control point in WORLD space — midpoint of
   *  the endpoints plus the authored bend displacement. Zeros when unbent;
   *  only prims with primShape.y >= 2 are ever read from this row. */
  primBend: Float32Array;
  /** xyz = linear albedo, w = 1 + gloss. w = 0 is the sentinel for "flesh":
   *  a painted prim always has w >= 1, so the shader needs one compare and
   *  an unpainted body packs as all zeros — bit-identical data rows for
   *  every character authored before colour existed. */
  primColor: Float32Array;
  /** x = half-thickness, y = rim radius, z = clip offset, w = hasClip (0 none, else 1 + ShellParams.ruffle).
   *  Only read by prims folded as a shell (profile bit 2). */
  primShell: Float32Array;
  /** xyz = the clip plane's unit normal; w = per-prim emissive `glow=` 0..1
   *  (hard-surface task 3; written on BOTH the shell and plain branches —
   *  see the primClip.set call below). Kept in step with ROW_PRIM_CLIP's
   *  docstring in march.wgsl.ts, which is the row table this mirrors. */
  primClip: Float32Array;
  /** x = wrinkle amplitude (m), yzw = per-axis wrinkle frequency (rad/m).
   *  All-zero for every prim that is not a warped shell, which is what makes
   *  this row's arrival invisible to every existing character. */
  primWarp: Float32Array;
  /** x = strand count, y = wave, z = cycles, w = fat (hairlock 2026-09-05).
   *  All zeros = no strand bundle — the exact no-op every pre-strand
   *  character packs. Read only by prims with profile bit 5 (value 32). */
  primStrand: Float32Array;
  restA: Float32Array;         // xyz = REST endpoint A, w = radius (0 = unwritten)
  restB: Float32Array;         // xyz = REST endpoint B, w = blendK
  /** xyzw = Primitive.skinQuat (rest -> posed bone rotation); all zeros = unwritten (restPoint's swing fallback). */
  primFrame: Float32Array;
  /** xyzw = Primitive.skinQuatB (a joint-spanning prim's endpoint-B frame); zeros = one frame (the common case). */
  primFrameB: Float32Array;
  clusterBounds: Float32Array; // xyz = centre, w = radius
  clusterRange: Float32Array;  // x = start, y = count, z = alive, w = 1 when the cluster carries oriented prims
  /**
   * BONE-CLUSTER SPHERES (packBoneClusters). One bound sphere per flesh
   * cluster's BONE rows, so a near-wound pixel folds the pelvis's bones but
   * not the skull's. Stored in the FREE texels of ROW_CLUSTER_BOUNDS /
   * ROW_CLUSTER_RANGE (columns MAX_CLUSTERS..2*MAX_CLUSTERS, plus one tail
   * texel at 2*MAX_CLUSTERS), so no new row (and no DATA_ROWS bump) is
   * needed. Indexed [c] for cluster c; [MAX_CLUSTERS] is the TAIL.
   * boneClusterRange[c] = x start, y count, z DISTORTION factor, w 0.
   * boneClusterBounds[c] = xyz centre, w radius. The tail texel's .w is the
   * cull's ENABLED FLAG: 1 whenever packBoneClusters is on, 0 when off —
   * the shader's flat-fallback signal (see march.wgsl.ts APPLY_BONES).
   * All zero when the option is off, and the bone rows stay in fold order.
   */
  boneClusterBounds: Float32Array;
  boneClusterRange: Float32Array;
  /**
   * BONE-SEGMENT SPHERES (boneCullMode: 'segment', 2026-09-07). The finer
   * cull granularity: one bound sphere per RIGID SEGMENT — the skull unit,
   * one axial BoneFrame per spine/pelvis segment, one limb bone per
   * bind-point pair, one for the organs — the units applyRig poses bones by
   * and tags with Primitive.boneSegment. Stored in the free columns
   * 2*MAX_CLUSTERS+1 .. 2*MAX_CLUSTERS+BONE_SEG_MAX of the SAME two cluster
   * rows; the header texel at column 2*MAX_CLUSTERS (index MAX_CLUSTERS of
   * boneClusterRange) carries [tailStart, tailCount, segCount, 2].
   * boneSegmentRange[s] = x start, y count, z DISTORTION factor, w original
   * authored boneSegment id. Segments past BONE_SEG_MAX overflow to the
   * tail. All zero unless mode 2 packed (an untagged body falls back to the
   * cluster layout instead — lab bodies and chunks carry no tags).
   */
  boneSegmentBounds: Float32Array;
  boneSegmentRange: Float32Array;
  /**
   * BOUND GROUPS: the fold's cull unit. A cluster is a limb, and a limb's one
   * sphere is fat — the schoolgirl's leg sphere (0.57 m, centred at the
   * thigh) swallows the skirt and the other leg, so a pixel near the hip
   * folded 42 of her 56 prims per march step (zombie: 18 of 23). Groups are
   * contiguous runs of a cluster's prims in FOLD ORDER, each with its own
   * sphere no larger than GROUP_RADIUS_MAX, so the shader skips a far run
   * with one texel read. Fold order is untouched: a skipped run is exactly
   * the far-smin no-op the cluster cull already relies on (same margin).
   * groupBounds: xyz centre, w radius. groupRange: x start, y count (0 =
   * end of list, the shader's loop sentinel), z the group's DISTORTION
   * FACTOR (below), w the same flag bitfield as clusterRange.w but computed
   * over the group's OWN prims, so one chamfered nose no longer makes the
   * whole head read the shape row. (No per-group alive flag: the shader only
   * reaches a group through its cluster, whose alive flag it has checked.)
   *
   * DISTORTION: sdPrimitive is a scaled-space field — sd = scaledDist *
   * minScale — so for an anisotropic prim the reported distance under-reports
   * Euclidean distance by up to maxScale/minScale (the schoolgirl's sole
   * plate: 22x). A cull that compares a Euclidean sphere distance straight
   * against the field's running d skips groups still inside smin support and
   * tears the surface — found as white shells and holes around wounds, where
   * the lip reads d as a precise field. The shader multiplies the threshold
   * by this factor: skip only when sphereDist > (d + margin) * distort.
   */
  groupBounds: Float32Array;
  groupRange: Float32Array;
  /** Per cluster: x = index of its first group, y = its group count, z =
   *  the cluster's own distortion factor (see groupRange.z). The shader only
   *  walks a cluster's own span, so far limbs stay a few texels. */
  clusterGroups: Float32Array;
  groupCount: number;
  primCount: number;
  clusterCount: number;
  /**
   * How many BONE rows were written at [primCount, primCount + boneCount) —
   * the separate second-material array (BuiltBody.bonePrims), folded by the
   * shader as a hard min AFTER applyWounds. Bones whose cluster is not alive
   * are NOT written (severing drops the limb's bones), so this is the live
   * count, not bonePrims.length. The entry point's counts.x still holds
   * primCount alone — bones start AT counts.x.
   *
   * NOTE for the shader wiring (wound pass r2 task 5): the plan named
   * `woundCfg2.w` as the carrier, but that channel is TAKEN — it overrides
   * the hit epsilon in volume mode (see the hit-eps note in the march entry
   * point and the 'hit epsilon rides the spare woundCfg2.w' test). Pick a
   * genuinely free channel there.
   */
  boneCount: number;
  /** Cull margin: a cluster can still pull the surface from up to this far away. */
  maxBlendK: number;
  /** How many packed primitives are carves. Zero lets the shader skip the pass. */
  carveCount: number;
}

/**
 * Packs one body for the data texture.
 *
 * `rest` (motion-polish task 6) is the SAME body in its authored rest pose —
 * buildBody's un-rigged output, where applyRig produces the posed one. The
 * shader maps every noise sample into the DOMINANT prim's rest frame so the
 * flesh texture rides every limb (the texture-swimming fix), which needs the
 * rest endpoints alongside the posed ones. Prim indices correspond 1:1
 * (applyRig maps prims without reordering — the fold order is sacred).
 * Omitted, the posed prims double as the rest pose: the right answer for
 * never-rigged bodies (crowd statues, chunk views at spawn).
 */
export interface PackOpts {
  /**
   * One bound group per CLUSTER, mirroring it exactly, instead of the
   * finer per-run split. For bodies whose prims are re-transformed in place
   * every frame without re-packing (gib chunks: rotate + squash + translate
   * in zombie-gpu's apply()), where a baked group sphere would go stale
   * while the cluster sphere is rewritten from the chunk's own position.
   */
  singleGroup?: boolean;
  /**
   * Write bone rows (op 'bone') into the inside-flesh array. Default TRUE —
   * the shipped layout. The bone-tubes renderer sets it FALSE: bones are
   * drawn as instanced tubes instead, so the wound-zone fold sees ORGANS only
   * and boneCount counts organs. Byte-identical rows when true.
   */
  packBones?: boolean;
  /**
   * Write organ rows (op 'organ') into the inside-flesh array. Default TRUE —
   * the shipped layout, byte-identical rows. The mesh skeleton sets it FALSE
   * along with packBones (organs as mesh, 2026-10-06): its actors' organs are
   * segment meshes too, so the body packs NO inside-flesh row, boneCount is 0
   * and the march never calls applyBones.
   */
  packOrgans?: boolean;
  /**
   * Write the bone-cluster sphere + range texels (packBoneClusters). Default
   * FALSE — the old flat loop. ON, the BONE rows are grouped cluster by
   * cluster (then a tail for organs and limb-less bones) and each cluster's
   * bound sphere is written, so the shader can cull a far limb's bones with
   * one texel read. See boneClusterBounds / boneClusterRange.
   */
  packBoneClusters?: boolean;
  /**
   * Three-way bone cull (bone-segment spheres): 'off' (default) is the old
   * flat loop with all-zero cull texels; 'cluster' is the per-flesh-cluster
   * sphere layout packBoneClusters wrote; 'segment' groups the inside-flesh
   * rows by Primitive.boneSegment (the rigid units applyRig poses by) with
   * one fitSphere each, header mode 2. 'segment' on a body with ANY untagged
   * live bone/organ falls back to the exact 'cluster' layout (header .w = 1)
   * so lab bodies and chunks never break. packBoneClusters: true is an alias
   * for 'cluster' when boneCullMode is absent.
   */
  boneCullMode?: 'off' | 'cluster' | 'segment';
  /**
   * DISTANCE LOD (PrimDef.lod; zombie hands, 2026-11-22): this body is SMALL on screen. Its `lod=near` groups are
   * written culled (count 0, sphere parked far away: no ray folds them) and its `lod=far` stand-ins are written live
   * (W_ADD) while the prim before them -- the palm their hand hangs off -- is. Default false: near groups live, far
   * stand-ins dead (as built). boundGroups never mixes lod and non-lod prims in one group, so a group is all one kind.
   */
  lodFar?: boolean;
}

/** Where a culled group's sphere is parked (PackOpts.lodFar): no ray or tile comes within this of it. */
const PARKED = 1e6;

/** Optional scratch must be a previous packBody result owned by this caller.
 * Its arrays are overwritten, including ALL unused tails and disabled rows.
 * Omit scratch for an independent snapshot (the default API is unchanged). */
const ZERO3 = [0, 0, 0] as const;
/** One vec4 row write — the same Float32 stores as `.set([x, y, z, w], o)`. */
function put4(dst: Float32Array, o: number, x: number, y: number, z: number, w: number): void {
  dst[o] = x; dst[o + 1] = y; dst[o + 2] = z; dst[o + 3] = w;
}

/** The per-prim rows of a PackedBody: every array one prim writes at its index. */
export type PrimRows = Pick<PackedBody, 'primA' | 'primB' | 'primScale' | 'primQuat' | 'primShape' | 'primBend' | 'primColor' | 'primShell' | 'primClip' | 'primWarp' | 'primStrand' | 'restA' | 'restB' | 'primFrame' | 'primFrameB'>;

/**
 * Writes prim `p`'s texels at index `i` of every per-prim row, with role code
 * `w` (W_ADD .. W_ORGAN; see primRole) and its rest twin `rp`. packBody's one
 * row writer, shared by flesh and bone — byte-for-byte the same Float32 writes
 * in the same order, so extracting it cannot drift the flesh rows the zombie
 * pin demands stay bit-identical. Exported for the body-normal bake, which
 * packs bodies far past MAX_PRIMS into rows of its own size.
 */
export function writePrimRows(rows: PrimRows, p: Primitive, i: number, w: number, rp: Primitive | undefined): void {
  const { primA, primB, primScale, primQuat, primShape, primBend, primColor, primShell, primClip, primWarp, primStrand, restA, restB, primFrame, primFrameB } = rows;
  const o = i * PRIM_STRIDE;
  // The prim role rides primScale.w, which held a cluster id the shader
  // never actually read.
  //
  // It used to ride the SIGN of blendK, which was free but silently broken:
  // -0 is indistinguishable from 0 once stored in a Float32Array, so a carve
  // authored with blendK 0 folded in as ADDITIVE. That matters because
  // blendK 0 is the useful case — smin short-circuits to a hard min, giving
  // crisp-edged features instead of the smear that made carved eye sockets
  // fail. Never encode a flag in a sign whose zero is meaningful.
  //
  // w=2 (dead) outranks w=1 (carve): a mid-limb sever only ever kills add
  // prims, but if a carve ever went dead it must stop carving too.
  // Element writes, not .set([...]): the same Float32 stores without an
  // array literal per row per prim (the hero re-packs every frame).
  put4(primA, o, p.a[0], p.a[1], p.a[2], p.radius);
  put4(primB, o, p.b[0], p.b[1], p.b[2], p.blendK);
  put4(primScale, o, p.scale[0], p.scale[1], p.scale[2], w);
  // Identity default: sdPrim branches on |1 - w| so an unoriented prim
  // costs one compare. Only rig-posed skull prims ever carry a real quat.
  const q = p.orient;
  if (q) put4(primQuat, o, q[0], q[1], q[2], q[3]); else put4(primQuat, o, 0, 0, 0, 1);
  // -1 for an untapered prim, which is the plain-capsule branch in coneCap.
  // A radiusB EQUAL to radius is still written as a taper: it is a
  // no-op geometrically, and rewriting it to -1 to save a branch would make
  // the packed data depend on a float comparison the author did not make.
  // zw carry the groove's depth and width, which is why the groove needed no
  // new row — they were spare here from the moment the taper claimed xy.
  // y encodes profile AND bend: +2 means the Bezier path. placePrims has
  // already dropped collinear/zero bends, so anything that arrives here
  // bent is genuinely curved. The bent values sit ABOVE chamfer so every
  // existing "> 0.5 means chamfer" consumer keeps working.
  const bent = p.bend !== undefined ? 2 : 0;
  // y = fold profile. 0 round, 1 chamfer, 2 round+bent, 3 chamfer+bent;
  // a SHELL adds bit 2 (value 4) so straight=4, bent=6; a BOX adds bit 3
  // (value 8); METAL adds bit 4 (value 16) — a shading-only bit, safe
  // because every fold read of prof is a bit mask ((& 2), (& 4), (& 8),
  // (& 7) == 1) that leaves bit 4 clear. The shader folds any prof >= 4
  // as a shell ONLY through the (& 4) mask; the low bits still mean
  // chamfer/bend for the non-shell range and are ignored on a shell.
  const prof = (p.blendProfile === 'chamfer' ? 1 : 0) + bent + (p.shell ? 4 : 0) + (p.box ? 8 : 0) + (p.metal ? 16 : 0) + (p.strand ? 32 : 0);
  // primBend.w carries a BOX's corner-rounding fraction. Safe to share the
  // row: the shader reads ROW_PRIM_BEND only when prof & 2, and `bend=` on a
  // box is rejected at compile time, so a box never sets that bit and the
  // xyz are never fetched for it. The w component is unread in every other
  // case — the shader loads this row as .xyz.
  if (p.bend === undefined) put4(primBend, o, 0, 0, 0, p.box ? p.box.round : 0);
  else { const c = bendCtrl(p.a, p.b, p.bend); put4(primBend, o, c[0], c[1], c[2], 0); }
  if (p.color === undefined) put4(primColor, o, 0, 0, 0, 0);
  else put4(primColor, o, p.color[0], p.color[1], p.color[2], 1 + (p.gloss ?? 0));
  // Shell fold (2026-08-25): the row-array pair for a shell-clipped sheet.
  // Sets ROW_PRIM_SHELL (thickness, rim, clip offset, hasClip) and
  // ROW_PRIM_CLIP (clip normal, PLUS the per-prim glow in w). The shader
  // reads these rows only where the prim's profile marks it a shell (field
  // path, .xyz only) and at the hit pixel (shading path, .w = glow), so an
  // additive prim pays nothing for them. glow rides the row on BOTH
  // branches: the glow COLOUR is the prim's own albedo (packs in primColor
  // above), and a glowing shell — a lit cable run authored as a sheet —
  // must glow exactly like a glowing capsule. (hard-surface task 3.)
  const sh = p.shell;
  if (sh) put4(primShell, o, sh.thickness, sh.rim, sh.clipOffset, 1 + (sh.ruffle ?? 0)); else put4(primShell, o, 0, 0, 0, 0);
  if (sh) put4(primClip, o, sh.clipNormal[0], sh.clipNormal[1], sh.clipNormal[2], p.glow ?? 0);
  else put4(primClip, o, 0, 0, 0, p.glow ?? 0);
  // WRINKLES. Its own row, for the reason ROW_PRIM_WARP's doc gives. Zeros
  // unless the author wrote `warp=`, and the shader's warp branch is gated
  // on both being non-zero, so an unwarped shell takes the exact same code
  // path it took before this row existed.
  if (sh) { const wf = sh.warpFreq ?? ZERO3; put4(primWarp, o, sh.warpAmp ?? 0, wf[0]!, wf[1]!, wf[2]!); }
  else put4(primWarp, o, 0, 0, 0, 0);
  // The strand bundle's four parameters ride their own row (hairlock).
  // Zeros for everything else, so a body with no strand= packs rows
  // bit-identical to before the row existed.
  if (p.strand === undefined) put4(primStrand, o, 0, 0, 0, 0);
  else put4(primStrand, o, p.strand.count, p.strand.wave, p.strand.cycles, p.strand.fat);
  // .w is a groove's channel width; on every other prim the carve pass never reads it, so an add prim of a limb's
  // EXTREMITY (Primitive.extremity: the zombie's hand) carries 1 there -- the residual layer's GATED mode (volumePose0.w
  // 3) samples its volume only where such a prim dominates (map-body.wgsl.ts; zombie hands residual, 2026-11-22).
  put4(primShape, o, p.radiusB === undefined ? -1 : p.radiusB, prof, p.grooveDepth ?? 0,
    p.op === 'groove' ? (p.grooveWidth ?? 0) : (p.extremity ? 1 : 0));
  // Rest endpoints (motion-polish task 6). A missing rest prim packs as
  // ZEROS — restA.w = 0 is the shader's 'unwritten' sentinel (a real prim
  // always has radius > 0), which falls back to the old noiseLocal anchor.
  const sq = p.skinQuat;
  if (sq) put4(primFrame, o, sq[0], sq[1], sq[2], sq[3]); else put4(primFrame, o, 0, 0, 0, 0);
  const sb = p.skinQuatB;
  if (sb) put4(primFrameB, o, sb[0], sb[1], sb[2], sb[3]); else put4(primFrameB, o, 0, 0, 0, 0);
  if (rp) {
    put4(restA, o, rp.a[0], rp.a[1], rp.a[2], rp.radius);
    put4(restB, o, rp.b[0], rp.b[1], rp.b[2], rp.blendK);
  }
}

/** A far LOD stand-in's anchor: the nearest prim before it with no `lod` (the palm). The stand-in is drawn only while
 *  the anchor lives, so a severed hand takes its stand-in with it. */
export function lodAnchorAlive(prims: readonly Primitive[], i: number): boolean {
  const cluster = prims[i]!.cluster;
  for (let j = i - 1; j >= 0 && prims[j]!.cluster === cluster; j--) if (prims[j]!.lod === undefined) return !prims[j]!.dead;
  return false;
}

/** A flesh prim's role code for primScale.w: dead outranks every op. */
export function primRole(p: Primitive): number {
  return p.dead ? W_DEAD
    : p.op === 'groove' ? W_GROOVE
    : p.op === 'bone' ? W_BONE
    : p.op === 'organ' ? W_ORGAN
    : p.op === 'sub' ? W_CARVE : W_ADD;
}

export function packBody(body: BuiltBody, rest?: BuiltBody, opts: PackOpts = {}, scratch?: PackedBody): PackedBody {
  const primA = scratch?.primA.fill(0) ?? new Float32Array(MAX_PRIMS * PRIM_STRIDE);
  const primB = scratch?.primB.fill(0) ?? new Float32Array(MAX_PRIMS * PRIM_STRIDE);
  const primScale = scratch?.primScale.fill(0) ?? new Float32Array(MAX_PRIMS * PRIM_STRIDE);
  const primQuat = scratch?.primQuat.fill(0) ?? new Float32Array(MAX_PRIMS * PRIM_STRIDE);
  const primShape = scratch?.primShape.fill(0) ?? new Float32Array(MAX_PRIMS * PRIM_STRIDE);
  const primBend = scratch?.primBend.fill(0) ?? new Float32Array(MAX_PRIMS * PRIM_STRIDE);
  const primColor = scratch?.primColor.fill(0) ?? new Float32Array(MAX_PRIMS * PRIM_STRIDE);
  const primShell = scratch?.primShell.fill(0) ?? new Float32Array(MAX_PRIMS * PRIM_STRIDE);
  const primClip = scratch?.primClip.fill(0) ?? new Float32Array(MAX_PRIMS * PRIM_STRIDE);
  const primWarp = scratch?.primWarp.fill(0) ?? new Float32Array(MAX_PRIMS * PRIM_STRIDE);
  const primStrand = scratch?.primStrand.fill(0) ?? new Float32Array(MAX_PRIMS * PRIM_STRIDE);
  const restA = scratch?.restA.fill(0) ?? new Float32Array(MAX_PRIMS * PRIM_STRIDE);
  const restB = scratch?.restB.fill(0) ?? new Float32Array(MAX_PRIMS * PRIM_STRIDE);
  const primFrame = scratch?.primFrame.fill(0) ?? new Float32Array(MAX_PRIMS * PRIM_STRIDE);
  const primFrameB = scratch?.primFrameB.fill(0) ?? new Float32Array(MAX_PRIMS * PRIM_STRIDE);

  let maxBlendK = 0;
  let carveCount = 0;

  // One row writer shared by flesh and bone (writePrimRows, above).
  const rows: PrimRows = { primA, primB, primScale, primQuat, primShape, primBend, primColor, primShell, primClip, primWarp, primStrand, restA, restB, primFrame, primFrameB };
  const writePrim = (p: Primitive, i: number, w: number, rp: Primitive | undefined): void => writePrimRows(rows, p, i, w, rp);

  body.prims.forEach((p, i) => {
    if (p.op === 'sub' && !p.dead) carveCount++;
    writePrim(p, i, p.lod === 'far' && opts.lodFar && lodAnchorAlive(body.prims, i) ? W_ADD : primRole(p), (rest ?? body).prims[i]);
    // Cull margin is a distance: always the magnitude, never the sign.
    if (p.blendK > maxBlendK) maxBlendK = p.blendK;
  });
  // SHROUD (cultist hood, 2026-10-27; PrimDef.shroud): every flesh prim of a hooded body points at the hood, so a
  // hit pixel on the face can find the shell whose inside darkens it. x = -(hood index + 1), y = strength. The
  // lanes are ROW_PRIM_STRAND's, free on every prim without profile bit 32 (every strand read is gated on it): a
  // strand prim keeps its own parameters and is never shrouded. A dead hood (dropped, shot off) writes nothing.
  const hood = body.prims.findIndex(p => (p.shroud ?? 0) > 0 && !p.dead && !!p.shell);
  if (hood >= 0) {
    const k = body.prims[hood]!.shroud!;
    body.prims.forEach((p, i) => { if (p.strand === undefined) put4(primStrand, i * PRIM_STRIDE, -(hood + 1), k, 0, 0); });
  }

  // BONE rows (wound pass r2): written AFTER the flesh, at indices
  // [prims.length, prims.length + boneCount), never inside a cluster or group
  // range — foldGroup and applyCarves walk those spans only, so neither can
  // see a bone even by accident. Organs (organs r3) share this range: the
  // array is "things inside the flesh", and only primScale.w tells them
  // apart. The one line that makes severing work: a bone whose cluster is
  // not alive is SKIPPED, so a severed limb's bones go with it. A dead row
  // is WRITTEN as W_DEAD — same ladder treatment the flesh gets — so the
  // encoding never depends on a skip (nothing sets dead on a bonePrim today;
  // severing kills whole clusters). Rest rows index the rest body's
  // bonePrims positionally — applyRig poses bones without reordering, the
  // same contract as prims.
  const restBones = (rest ?? body).bonePrims ?? [];
  const packBones = opts.packBones ?? true;
  const packOrgans = opts.packOrgans ?? true;
  const boneCullMode = opts.boneCullMode ?? (opts.packBoneClusters ? 'cluster' : 'off');
  // One pair of texels per CLUSTER plus one tail texel (index MAX_CLUSTERS),
  // stored in the free columns of ROW_CLUSTER_BOUNDS / ROW_CLUSTER_RANGE —
  // see the PackedBody doc for the layout. Only op writes anything;
  // allocating here guarantees the OFF path yields all-zero arrays, the
  // shader's flat-fallback signal.
  const boneClusterBounds = scratch?.boneClusterBounds.fill(0) ?? new Float32Array((MAX_CLUSTERS + 1) * CLUSTER_STRIDE);
  const boneClusterRange = scratch?.boneClusterRange.fill(0) ?? new Float32Array((MAX_CLUSTERS + 1) * CLUSTER_STRIDE);
  // Per-SEGMENT texels (mode 2), columns 2*MAX_CLUSTERS+1.. of the same rows.
  const boneSegmentBounds = scratch?.boneSegmentBounds.fill(0) ?? new Float32Array(BONE_SEG_MAX * CLUSTER_STRIDE);
  const boneSegmentRange = scratch?.boneSegmentRange.fill(0) ?? new Float32Array(BONE_SEG_MAX * CLUSTER_STRIDE);
  let boneCount = 0;
  // The writable path shared by the flat and grouped loops — one place for
  // the dead/op encoding and the rest pairing, so a grouped reorder cannot
  // drift the rows that fold.
  const writeBone = (b: Primitive, j: number): void => {
    writePrim(b, body.prims.length + boneCount,
      b.dead ? W_DEAD : b.op === 'organ' ? W_ORGAN : W_BONE, restBones[j]);
    boneCount++;
  };

  // The per-flesh-cluster grouping (mode 1), kept byte-identical to the
  // shipped packBoneClusters layout — the bench's A/B reference leg.
  const packClustered = (): void => {
    // Group the live inside-flesh rows by owning cluster (bone.limb ===
    // cluster.limb). Organs — and any bone matching no cluster — go to the
    // tail, which the shader folds unconditionally (it is the fallback for
    // viscera, which rides no cluster). Write cluster by cluster, then the
    // tail, so the shader can cull each cluster's bones with one sphere test
    // before folding its contiguous range.
    const buckets: { b: Primitive; j: number }[][] = body.clusters.map(() => []);
    const tail: { b: Primitive; j: number }[] = [];
    (body.bonePrims ?? []).forEach((b, j) => {
      if (!body.clusters[b.cluster]?.alive) return;
      if (!packBones && b.op === 'bone') return;
      if (!packOrgans && b.op === 'organ') return;
      let owner = -1;
      if (b.op !== 'organ') {
        for (let c = 0; c < body.clusters.length; c++) {
          if (b.limb === body.clusters[c]!.limb) { owner = c; break; }
        }
      }
      (owner >= 0 ? buckets[owner]! : tail).push({ b, j });
    });
    buckets.forEach((bucket, c) => {
      if (bucket.length === 0) return;
      const start = body.prims.length + boneCount;
      const prims = bucket.map(x => x.b);
      for (const { b, j } of bucket) writeBone(b, j);
      // The SAME sphere fit the group fold uses (fitSphere) — NOT a
      // hand-rolled formula — applied to this cluster's posed bone prims.
      // fitSphere includes a bent prim's control point, so a curved rib is
      // bound over the Bezier hull, exactly as the flesh groups bind a bent
      // prim. Radius sits at the reach (endpoints + thickness); the shader's
      // hard-min test then has the margin the cull needs.
      const fit = fitSphere(prims);
      const distort = distortOf(prims);
      const o = c * CLUSTER_STRIDE;
      boneClusterBounds.set([fit.center[0], fit.center[1], fit.center[2], fit.radius], o);
      boneClusterRange.set([start, bucket.length, distort, 0], o);
    });
    const tStart = body.prims.length + boneCount;
    for (const { b, j } of tail) writeBone(b, j);
    // The tail texel's .w is the cull's ENABLED FLAG (march.wgsl.ts): 1
    // whenever this option is on, 0 when off — the shader's flat-fallback
    // signal. z = 1: the tail folds unconditionally, no distortion factor.
    boneClusterRange.set([tStart, tail.length, 1, 1], MAX_CLUSTERS * CLUSTER_STRIDE);
  };

  if (boneCullMode === 'segment') {
    // The live inside-flesh rows, in pack order. Segment mode needs the set
    // up front: ANY untagged row falls the whole pack back to the cluster
    // layout (lab bodies and chunks carry no boneSegment tags).
    const live: { b: Primitive; j: number }[] = [];
    (body.bonePrims ?? []).forEach((b, j) => {
      if (!body.clusters[b.cluster]?.alive) return;
      if (!packBones && b.op === 'bone') return;
      if (!packOrgans && b.op === 'organ') return;
      live.push({ b, j });
    });
    if (live.some(x => typeof x.b.boneSegment !== 'number')) {
      packClustered();
    } else {
      // Bucket by the rigid-segment tag applyRig assigned and write segment
      // by segment in ASCENDING id order (determinism, not first-seen), each
      // with the same fitSphere + distortOf the cluster path uses. Buckets
      // past BONE_SEG_MAX overflow to the tail, which folds unconditionally.
      const buckets = new Map<number, { b: Primitive; j: number }[]>();
      for (const x of live) {
        const s = x.b.boneSegment!;
        const bucket = buckets.get(s);
        if (bucket) bucket.push(x); else buckets.set(s, [x]);
      }
      let segCount = 0;
      const tail: { b: Primitive; j: number }[] = [];
      for (const id of [...buckets.keys()].sort((a, b) => a - b)) {
        const bucket = buckets.get(id)!;
        if (segCount >= BONE_SEG_MAX) { tail.push(...bucket); continue; }
        const start = body.prims.length + boneCount;
        for (const { b, j } of bucket) writeBone(b, j);
        const prims = bucket.map(x => x.b);
        const fit = fitSphere(prims);
        const distort = distortOf(prims);
        const o = segCount * CLUSTER_STRIDE;
        boneSegmentBounds.set([fit.center[0], fit.center[1], fit.center[2], fit.radius], o);
        // w preserves the authored boneSegment id. Live segment slots are
        // compacted after severing, so the slot index is not a stable atlas
        // metadata key.
        boneSegmentRange.set([start, bucket.length, distort, id], o);
        segCount++;
      }
      const tStart = body.prims.length + boneCount;
      for (const { b, j } of tail) writeBone(b, j);
      // Header texel (column 2*MAX_CLUSTERS of ROW_CLUSTER_RANGE): tail
      // range in xy, segCount in z, and w = 2 — the shader's segment-mode
      // flag. The cluster slots 0..MAX_CLUSTERS-1 stay ZERO in this mode.
      boneClusterRange.set([tStart, tail.length, segCount, 2], MAX_CLUSTERS * CLUSTER_STRIDE);
    }
  } else if (boneCullMode === 'cluster') {
    packClustered();
  } else {
    (body.bonePrims ?? []).forEach((b, j) => {
      if (!body.clusters[b.cluster]?.alive) return;
      if (!packBones && b.op === 'bone') return;
      if (!packOrgans && b.op === 'organ') return;
      writeBone(b, j);
    });
  }

  const clusterBounds = scratch?.clusterBounds.fill(0) ?? new Float32Array(MAX_CLUSTERS * CLUSTER_STRIDE);
  const clusterRange = scratch?.clusterRange.fill(0) ?? new Float32Array(MAX_CLUSTERS * CLUSTER_STRIDE);
  body.clusters.forEach((c, i) => {
    const o = i * CLUSTER_STRIDE;
    clusterBounds.set([c.center[0], c.center[1], c.center[2], c.radius], o);
    // w: oriented-cluster flag. The shader hoists the per-prim quat branch to
    // cluster granularity with it (a second textureLoad per sdPrim call cost
    // a measured ~10-18% frame time — see the sdPrimO note in march.wgsl.ts),
    // so a cluster whose prims are ALL identity takes the plain world-axis
    // path, which is every cluster except a turned head. Bit-identical either
    // way: sdPrimO with an identity quat runs the identical op sequence.
    //
    // It is a BITFIELD now, not a bool: bit 1 is that oriented flag, bit 2 says
    // some prim here is tapered, chamfered OR BENT. ROW_PRIM_SHAPE and
    // ROW_PRIM_BEND are hoisted the same way and for the same measured reason
    // — a cluster with no shaped prim never reads either row, so a body with
    // one pointed nose does not make its legs pay for it.
    const own = body.prims.slice(c.start, c.start + c.count);
    // A noise-only orient (a rig-stamped point sphere, orient-shape.ts) does not count: its field is the
    // same on the plain path, and the flag would make the whole cluster pay sdPrimO's extra load.
    const oriented = own.some(p => p.orient && Math.abs(1 - p.orient[3]) > 1e-6 && orientShapesField(p));
    const shaped = own.some(p =>
      p.radiusB !== undefined || p.blendProfile === 'chamfer' || p.op === 'groove'
      || p.bend !== undefined || p.shell !== undefined || p.box !== undefined
      || p.metal !== undefined || p.strand !== undefined);
    clusterRange.set(
      [c.start, c.count, c.alive ? 1 : 0, (oriented ? 1 : 0) + (shaped ? 2 : 0)], o);
  });

  const groupBounds = scratch?.groupBounds.fill(0) ?? new Float32Array(MAX_PRIMS * CLUSTER_STRIDE);
  const groupRange = scratch?.groupRange.fill(0) ?? new Float32Array(MAX_PRIMS * CLUSTER_STRIDE);
  const clusterGroups = scratch?.clusterGroups.fill(0) ?? new Float32Array(MAX_CLUSTERS * CLUSTER_STRIDE);
  let groupCount = 0;
  const fitted = opts.singleGroup ? null : bodyBoundGroups(body);
  body.clusters.forEach((c, ci) => {
    const first = groupCount;
    const own = body.prims.slice(c.start, c.start + c.count);
    const cDistort = distortOf(own);
    // singleGroup keeps the CLUSTER sphere (it is rewritten each frame for gib chunks) but still splits into runs of
    // at most MAX_GROUP_PRIMS: foldGroup's prim loop stops at 64, and a hero-sized chunk can carry hundreds.
    const groups = opts.singleGroup
      ? Array.from({ length: Math.max(1, Math.ceil(c.count / MAX_GROUP_PRIMS)) }, (_, k) => {
          const s0 = c.start + k * MAX_GROUP_PRIMS;
          return { start: s0, count: Math.min(MAX_GROUP_PRIMS, c.start + c.count - s0), center: c.center, radius: c.radius, distort: cDistort };
        })
      : fitted![ci]!;
    if (groups.length > MAX_CLUSTER_GROUPS)
      throw new Error(`pack: cluster ${ci} needs ${groups.length} bound groups, over the shader's ${MAX_CLUSTER_GROUPS}`);
    for (const g of groups) {
      const o = groupCount * CLUSTER_STRIDE;
      // A whole group of the other LOD's prims is parked (PackOpts.lodFar): count 0 below, sphere nowhere.
      const lod = body.prims[g.start]!.lod;
      const parked = lod !== undefined && (lod === 'near') === !!opts.lodFar;
      if (parked) groupBounds.set([PARKED, PARKED, PARKED, 0], o);
      else groupBounds.set([g.center[0], g.center[1], g.center[2], g.radius], o);
      const gOwn = body.prims.slice(g.start, g.start + g.count);
      const oriented = gOwn.some(p => p.orient && Math.abs(1 - p.orient[3]) > 1e-6 && orientShapesField(p));
      // shell and box MUST be tested here too, same as the cluster-level
      // `shaped` above — and METAL joins them (hard-surface task 2): a
      // metal-ONLY prim (no taper, chamfer, bend, shell or box) is exactly
      // the fixture that caught the shell omission, and one on `box metal`
      // would have passed any test that did not isolate it. This is the
      // flag foldGroup actually reads (the cluster-level one only feeds
      // applyCarves), so a prim whose group carries no other shaped
      // property arrives at the shader with prof = 0: ROW_PRIM_SHAPE and
      // ROW_PRIM_BEND are never loaded, no bit reaches
      // `(i32(prof) & ...) != 0`, and the prim draws as a plain closed
      // capsule with its material silently dropped.
      const shaped = gOwn.some(p =>
        p.radiusB !== undefined || p.blendProfile === 'chamfer' || p.op === 'groove'
        || p.bend !== undefined || p.shell !== undefined || p.box !== undefined
        || p.metal !== undefined || p.strand !== undefined);
      // The fraction of w is the owning cluster + 1 over 32 (option 4 of the wound-cost
      // work, 2026-09-21: foldGroup's per-limb accumulators). Every reader decodes the
      // bitfield as i32(w + 0.5), which a fraction up to 0.25 cannot move.
      groupRange.set([g.start, parked ? 0 : g.count, g.distort, (oriented ? 1 : 0) + (shaped ? 2 : 0) + (ci + 1) / 32], o);
      groupCount++;
    }
    clusterGroups.set([first, groupCount - first, cDistort, 0], ci * CLUSTER_STRIDE);
  });

  return {
    primA, primB, primScale, primQuat, primShape, primBend, primColor, primShell, primClip, primWarp, primStrand, restA, restB, primFrame, primFrameB, clusterBounds, clusterRange,
    boneClusterBounds, boneClusterRange,
    boneSegmentBounds, boneSegmentRange,
    groupBounds, groupRange, clusterGroups, groupCount,
    primCount: body.prims.length,
    clusterCount: body.clusters.length,
    boneCount,
    maxBlendK,
    carveCount,
  };
}

/**
 * Kills a primitive in an ALREADY-PACKED body without re-packing: sets the
 * primScale.w slot to W_DEAD. The fold order never changes, so this is the
 * cheap path for mid-limb severs (severDistal also re-packs from source via
 * the normal update path; this helper exists for packed-data consumers).
 */
export function markPrimDead(packed: PackedBody, primIdx: number): void {
  packed.primScale[primIdx * PRIM_STRIDE + 3] = W_DEAD;
}

/** True unless the prim is a carve or dead — i.e. it folds into the surface. */
export function primAlive(packed: PackedBody, primIdx: number): boolean {
  return packed.primScale[primIdx * PRIM_STRIDE + 3] === W_ADD;
}

/**
 * Largest bounding-sphere radius a bound group may grow to before the next
 * prim in fold order starts a new group. Body-scale metres. 0.16 is about a
 * thigh's length: small enough that a hip pixel no longer folds the shin and
 * foot, large enough that a limb is two or three groups, not nine.
 */
export const GROUP_RADIUS_MAX = 0.16;

/**
 * HERO BODIES (gargoyle-hd perf pass, 2026-11-17). A body fitted from a scan (hundreds of fat, overlapping prims) splits
 * into hundreds of one- and two-prim groups at GROUP_RADIUS_MAX: a single prim's sphere is already 8-19 cm. Past
 * HERO_GROUPS groups in all a body is regrouped at HERO_GROUP_RADIUS instead, which keeps it under the crowd path's
 * TILE_REF_GROUPS (256) group index and its tiles under TILE_MAX_ENTRIES, so it draws through the crowd's compute
 * march (gargoyle-hd: 286 -> 94 groups, march 22.6 -> 8.9 ms). The shipped cast tops out at 88 groups, far under the
 * switch, so every other body packs exactly as before (pack-golden).
 */
export const HERO_GROUPS = 128;
export const HERO_GROUP_RADIUS = 0.28;

/** Each cluster's bound groups, at GROUP_RADIUS_MAX, or at HERO_GROUP_RADIUS for a body over HERO_GROUPS. */
export function bodyBoundGroups(body: Pick<BuiltBody, 'prims' | 'clusters'>): BoundGroup[][] {
  const at = (r: number) => body.clusters.map(c => boundGroups(body.prims, c.start, c.count, r));
  const fine = at(GROUP_RADIUS_MAX);
  return fine.reduce((n, g) => n + g.length, 0) > HERO_GROUPS ? at(HERO_GROUP_RADIUS) : fine;
}

export interface BoundGroup { start: number; count: number; center: [number, number, number]; radius: number; distort: number }

/** Worst-case field-vs-Euclid distance ratio over a run of prims. */
function distortOf(prims: Primitive[]): number {
  return distortRange(prims, 0, prims.length);
}
/** distortOf over prims[s, e) without slicing. */
function distortRange(prims: Primitive[], s: number, e: number): number {
  let f = 1;
  for (let i = s; i < e; i++) {
    const p = prims[i]!;
    if (p.op === 'sub' || p.op === 'groove') continue;
    const mx = Math.max(p.scale[0], p.scale[1], p.scale[2]);
    const mn = Math.min(p.scale[0], p.scale[1], p.scale[2]);
    f = Math.max(f, mx / Math.max(mn, 1e-4));
  }
  return f;
}

/** Bounding sphere of a run of prims — the same fit assignClusters uses. */
function fitSphere(prims: Primitive[]): { center: [number, number, number]; radius: number } {
  return fitRange(prims, 0, prims.length);
}

/**
 * fitSphere over prims[s, e) with no slices and no per-point arrays: the
 * same additions in the same order, the same Math.hypot calls, so the result
 * is bit-identical (pinned by pack-golden.test.ts). `ctrl`, when given, holds
 * each prim's bendCtrl (a pure function of a, b, bend) at index i - ctrlBase,
 * so boundGroups' growing-run refits compute it once per prim, not per refit.
 */
function fitRange(
  prims: Primitive[], s: number, e: number,
  ctrl?: (Vec3 | undefined)[], ctrlBase = 0,
): { center: [number, number, number]; radius: number } {
  // fitTo = the solid prims, or every prim when the run has no solid one.
  let anySolid = false;
  for (let i = s; i < e; i++) if (prims[i]!.op !== 'sub') { anySolid = true; break; }
  const ctrlOf = (i: number, p: Primitive): Vec3 =>
    ctrl ? ctrl[i - ctrlBase]! : bendCtrl(p.a, p.b, p.bend);
  let sx = 0, sy = 0, sz = 0, pts = 0;
  for (let i = s; i < e; i++) {
    const p = prims[i]!;
    if (anySolid && p.op === 'sub') continue;
    sx += p.a[0]; sy += p.a[1]; sz += p.a[2];
    sx += p.b[0]; sy += p.b[1]; sz += p.b[2];
    pts += 2;
    if (p.bend !== undefined) { const c = ctrlOf(i, p); sx += c[0]; sy += c[1]; sz += c[2]; pts++; }
  }
  return radiusAbout(prims, s, e, [sx / pts, sy / pts, sz / pts], anySolid, ctrl, ctrlBase);
}

/** How far a prim's surface reaches past its axis points (the fit's reach). */
function primReach(p: Primitive): number {
  return Math.max(p.radius, p.radiusB ?? p.radius) * boxReach(p.box) * strandReach(p.strand) * Math.max(p.scale[0], p.scale[1], p.scale[2])
    + shellReach(p);
}

/** fitRange's radius pass about a given centre. `ctrl` / `reachOf`, when
 *  given, hold bendCtrl / primReach per prim at index i - base. */
function radiusAbout(
  prims: Primitive[], s: number, e: number, center: [number, number, number], anySolid: boolean,
  ctrl?: (Vec3 | undefined)[], base = 0, reachOf?: Float64Array,
): { center: [number, number, number]; radius: number } {
  let radius = 0;
  for (let i = s; i < e; i++) {
    const p = prims[i]!;
    if (anySolid && p.op === 'sub') continue;
    const reach = reachOf ? reachOf[i - base]! : primReach(p);
    if (p.orient && Math.abs(1 - p.orient[3]) > 1e-6) {
      // An oriented prim rotates about its MIDPOINT, so its endpoints move:
      // bound by the rotation-invariant ball around the midpoint instead of
      // the endpoints as authored (goblin: a 0.04 mm escape in the sweep).
      const mid: [number, number, number] = [(p.a[0] + p.b[0]) / 2, (p.a[1] + p.b[1]) / 2, (p.a[2] + p.b[2]) / 2];
      const half = Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1], p.b[2] - p.a[2]) / 2;
      const d = Math.hypot(mid[0] - center[0], mid[1] - center[1], mid[2] - center[2]);
      radius = Math.max(radius, d + half + reach);
      continue;
    }
    radius = Math.max(radius, Math.hypot(p.a[0] - center[0], p.a[1] - center[1], p.a[2] - center[2]) + reach);
    radius = Math.max(radius, Math.hypot(p.b[0] - center[0], p.b[1] - center[1], p.b[2] - center[2]) + reach);
    if (p.bend !== undefined) {
      const c = ctrl ? ctrl[i - base]! : bendCtrl(p.a, p.b, p.bend);
      radius = Math.max(radius, Math.hypot(c[0] - center[0], c[1] - center[1], c[2] - center[2]) + reach);
    }
  }
  return { center, radius };
}

/**
 * Splits one cluster's prims [start, start+count) into contiguous bound
 * groups. Greedy in fold order: a prim joins the open group unless the
 * group's sphere would then exceed `radiusMax` (a group always takes at
 * least one prim, so a single huge prim is its own group). Deterministic and
 * cheap — the hero re-packs every frame.
 */
export function boundGroups(prims: Primitive[], start: number, count: number, radiusMax = GROUP_RADIUS_MAX): BoundGroup[] {
  const out: BoundGroup[] = [];
  // Per-prim constants of the fit, computed once per cluster instead of once
  // per refit of every growing run: bendCtrl and the reach are pure in the prim.
  const ctrl: (Vec3 | undefined)[] = new Array(count);
  const reach = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const p = prims[start + i]!;
    ctrl[i] = p.bend === undefined ? undefined : bendCtrl(p.a, p.b, p.bend);
    reach[i] = primReach(p);
  }
  // Running centroid sums of the open run, over ALL its prims and over its
  // SOLID ones (fitRange's fitTo). Growing the run by one prim appends that
  // prim's points to the same left-to-right accumulation a from-scratch fit
  // performs, so the sums (and so the centre) are bit-identical to fitRange's.
  const all = [0, 0, 0, 0], solid = [0, 0, 0, 0];
  let anySolid = false;
  const accumulate = (t: number[], p: Primitive, c: Vec3 | undefined) => {
    t[0]! += p.a[0]; t[1]! += p.a[1]; t[2]! += p.a[2];
    t[0]! += p.b[0]; t[1]! += p.b[1]; t[2]! += p.b[2];
    t[3]! += 2;
    if (c) { t[0]! += c[0]; t[1]! += c[1]; t[2]! += c[2]; t[3]!++; }
  };
  const add = (i: number) => {
    const p = prims[i]!, c = ctrl[i - start];
    accumulate(all, p, c);
    if (p.op !== 'sub') { accumulate(solid, p, c); anySolid = true; }
  };
  const fitOpen = (gs: number, e: number) => {
    const t = anySolid ? solid : all;
    return radiusAbout(prims, gs, e, [t[0]! / t[3]!, t[1]! / t[3]!, t[2]! / t[3]!], anySolid, ctrl, start, reach);
  };
  let gStart = start;
  let fit: { center: [number, number, number]; radius: number } | null = null;
  for (let i = start; i < start + count; i++) {
    add(i);
    const next = fitOpen(gStart, i + 1);
    // A group is all one LOD kind (PrimDef.lod): packBody parks a whole group of the other kind.
    const lodBreak = i > gStart && prims[i]!.lod !== prims[i - 1]!.lod;
    if (fit !== null && (next.radius > radiusMax || i - gStart >= MAX_GROUP_PRIMS || lodBreak)) {
      out.push({ start: gStart, count: i - gStart, ...fit, distort: distortRange(prims, gStart, i) });
      gStart = i;
      all.fill(0); solid.fill(0); anySolid = false;
      add(i);
      fit = fitOpen(gStart, i + 1);
    } else {
      fit = next;
    }
  }
  if (fit !== null)
    out.push({ start: gStart, count: start + count - gStart, ...fit, distort: distortRange(prims, gStart, start + count) });
  return out;
}
