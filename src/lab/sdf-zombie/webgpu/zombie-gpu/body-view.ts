// src/lab/sdf-zombie/webgpu/zombie-gpu/body-view.ts
//
// Create and update a posed character view, including atlas uploads, culling and material changes.

import type { BuildResult } from '../../build-body';
import type { GpuViewOpts, ZombieGpuView } from './body-contract';
import { createCrowdPrimAtlas, type PrimSink } from '../crowd-atlas';
import { bodyPrimStride, MAX_PRIMS, MAX_CLUSTERS, BONE_SEG_MAX } from '../../validate';
import { createCrowdRecords, bareBonesFlag } from '../crowd-records';
import { uniform } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { defaultUniforms, blankFaceTexture, blankBodyNormalTexture } from './uniforms';
import { createFallbackHandVolumeTexture } from '../hand-volume';
import { type SplitWarp, splitDrawDistance, SPLIT_REOPEN_FRAC, splitFrame, splitBound } from '../../head-split';
import type { Vec3 } from '../../types';
import { packBody } from '../../pack';
import { type WoundGridStats, type WoundGridKey, woundGridFresh, writeWoundGrid, woundGridKey } from '../../wound-grid';
import { MAX_WOUNDS } from '../../damage';
import { cutLipAmp, type ThreatWound, cutThreatWound, woundThreatMasks } from '../wound-threat';
import { TORN } from '../../torn-lips';
import { motionFrame, edgeOutAll, motionOutAll } from './frame-controls';
import {
  ROW_PREV_A, ROW_PREV_B, ROW_PREV_QUAT, ROW_PRIM_A, ROW_PRIM_B, ROW_PRIM_SCALE, ROW_PRIM_QUAT, ROW_REST_A,
  ROW_REST_B, ROW_PRIM_SHAPE, ROW_PRIM_BEND, ROW_PRIM_COLOR, ROW_PRIM_SHELL, ROW_PRIM_WARP, ROW_PRIM_STRAND,
  ROW_PRIM_CLIP, ROW_CLUSTER_BOUNDS, ROW_CLUSTER_RANGE, ROW_GROUP_BOUNDS, ROW_GROUP_RANGE,
  ROW_CLUSTER_GROUPS,
} from '../march.wgsl';
import { boundsSplit, SPLIT_BOUND, splitAblate } from '../split-ablate';
import { withCullSphere } from '../tile-cull';
import { createBodyPasses } from './body-passes';
import { warnNearReach } from './tiles';
import { writeViewRecord } from './crowd-material';
import { writeWounds, woundReachBound, crownGridFloors } from './wound-packing';
import { CROWN_MODE, crownReachK } from '../march/crown-flag';
import { WOUND_GRID, WOUND_GRID_SLACK } from '../march/wound-grid-flag';
import { WV_MAX_ENTRIES, WV_TABLE_COL } from '../march/wound-volume-flag';
import { stepClothSway } from '../../cloth-sway';

export function createZombieGpuView(
  body: BuildResult, opts: GpuViewOpts = {},
): ZombieGpuView {
  // Crowd stage a: every view is a one-slot crowd of its own type now. It
  // owns a one-band atlas and a one-record buffer, OR borrows a shared band
  // and the type's record buffer (Task 5). Either way the kernel reads the
  // same record layout and the same banded texture.
  const ownAtlas = opts.sink ? null : createCrowdPrimAtlas(1, undefined, Math.max(opts.stride ?? 0, bodyPrimStride(body)));
  let sink: PrimSink = opts.sink ?? ownAtlas!.sink(0);
  const dataTex = opts.sink ? opts.sinkTexture! : ownAtlas!.texture;
  const ownRecords = opts.records ? null : createCrowdRecords(1);
  let records = opts.records ?? ownRecords!;
  let slot = opts.slot ?? 0;
  const instCfg = uniform(new THREE.Vector4(1, 0, 0, 0));
  let texels = sink.texels;
  const writeRow = (row: number, src: Float32Array, count: number, col = 0) => sink.writeRow(row, src, count, col);
  const u = defaultUniforms(blankFaceTexture());
  // Volume slot (X1.26): bind the shared fallback when the caller owns one,
  // else create (and later dispose) our own. The branch stays disabled.
  const ownsVolume = !opts.volumeTex;
  const volumeTex = opts.volumeTex ?? createFallbackHandVolumeTexture();

  // Posed bound groups of the LAST upload (perf task 5): the closed body's (the wound threats), and the binner's
  // input, which is the same list unless the head is split (upload()).
  let lastGroups: import('../tile-cull').TileGroupInput[] = [];
  let tileGroups: import('../tile-cull').TileGroupInput[] = [];
  // The last upload()'s args, so setBoneCull / setPackBones can re-pack
  // the SAME posed body immediately (used by the frozen-frame exactness gate
  // — a.step is gated on !wanderFrozen, so the per-frame re-pack a cull flag
  // usually rides is skipped). Stored here; the pose does not change on a
  // re-pack, so the frame is bit-identical to the pre-toggle frame.
  let lastUploadNext: BuildResult | undefined;
  // MOTION VECTORS (2026-09-22, MOTION-VECTORS-PLAN.md): this body's prim rows as last UPLOADED (cur)
  // and as of the previous per-frame update (prev). prev -> ROW_PREV_A/B/QUAT, which prevPosed inverts
  // restPoint with. Only update() advances prev (advanceMotion = true); re-packs from setters keep it,
  // so a frozen frame reads zero motion. A prim-count change (sever, respawn) invalidates prev for a
  // frame: the indices no longer name the same prims.
  const motionCur = { a: new Float32Array(MAX_PRIMS * 4), b: new Float32Array(MAX_PRIMS * 4), q: new Float32Array(MAX_PRIMS * 4), count: -1, frame: -1 };
  const motionRow = new Float32Array(MAX_PRIMS * 4);
  const motionPrev = { a: new Float32Array(MAX_PRIMS * 4), b: new Float32Array(MAX_PRIMS * 4), q: new Float32Array(MAX_PRIMS * 4), count: -1 };
  let lastUploadRest: BuildResult | undefined;
  // THE HEAD SPLIT of the body the view last received (`posed.split`, head-split.ts; null = closed): the one it was
  // built from, then each update()'s. The pose is its one source, so a closed or torn pose closes the record
  // (REC_SPLIT_*), and the setters' syncRecord() re-writes it unchanged. The prims are the closed head's either way.
  // The BOUNDS do not read this: upload() and fit() take the split of the body they are handed.
  let headSplit: SplitWarp | null = body.split ?? null;
  // The split the RECORD carries: the pose's, or none while the eye (setSplitEye) is past the split's draw distance,
  // where the march's accept reach would take the region shell for a surface (head-split.ts splitDrawDistance).
  // Closed for range, it opens again only inside SPLIT_REOPEN_FRAC of that distance. A new eye-less or split-less
  // state forgets the range, so a split that first appears just inside the distance is drawn.
  let splitEye: Vec3 | null = null;
  let rangeClosed = false;
  const recordSplit = (): SplitWarp | null => {
    if (!headSplit || !splitEye) { rangeClosed = false; return headSplit; }
    const h = headSplit.h, d = Math.hypot(h[0] - splitEye[0], h[1] - splitEye[1], h[2] - splitEye[2]);
    const far = splitDrawDistance(headSplit, { coneK: u.aaCfg.value.x, strength: u.aaCfg.value.y, secant: u.perfCfg.value.w });
    if (d > far) rangeClosed = true;
    else if (d < SPLIT_REOPEN_FRAC * far) rangeClosed = false;
    return rangeClosed ? null : headSplit;
  };
  let splitDrawn: SplitWarp | null = headSplit;
  // Each view owns its packing scratch. writeRow copies into the atlas before
  // the next upload, so the temporary rows need not allocate every frame.
  let uploadScratch: ReturnType<typeof packBody> | undefined;

  // Bone tubes: FALSE once the instanced-tube renderer owns the bones — the
  // pack then writes ORGANS only and counts2.x counts organs.
  let packBones = opts.packBones ?? true;
  // Organs as mesh: FALSE once the segment-mesh renderer owns this actor's organs.
  let packOrgans = true;
  // Bone-cluster spheres (packBoneClusters): TRUE culls the inside-flesh
  // rows with one per-flesh-cluster sphere before folding them. 'off' (ship)
  // is the old flat loop; pack writes zero bone-cluster texels and the shader
  // falls back. 'segment' culls per RIGID SEGMENT (bone-segment spheres).
  // __sdfGame.setBoneCull / setBoneCullMode flip it; takes effect on the
  // NEXT upload.
  let boneCullMode: 'off' | 'cluster' | 'segment' = 'off';
  // BARE BONES (melt task 5): TRUE lifts the march's nearWound gate on the
  // inside-flesh rows (counts2.y), so the skeleton folds WITHOUT a wound.
  // Only the melt sets this: it sags the flesh off the bones on purpose, and
  // the gate's "bones are contained in flesh" proof is exactly what the melt
  // violates.
  let bareBones = false;
  let fleshHidden = false;
  /** The flesh prim count of the last upload (what setFleshHidden(false) puts back). */
  let fleshPrims = 0;

  // Wound union-reach cull (close-up wound-cull task, 2026-09-05). SHIPS ON:
  // setWounds computes the bound from the live uniforms and writes it to
  // u.woundBound; the seam flips only the radius (1e9 = no-cull identity) so
  // the bench can A/B without re-uploading. woundBoundR starts at the
  // no-cull identity — before the first setWounds there are no wound rows to
  // cull anyway (woundCfg.x = 0).
  let woundCullOn = true;
  let woundBoundR = 1e9;
  // The list's own reach bound and the baked volume's (setWoundVolumes): the uniform carries their union.
  let listBound: [number, number, number, number] | null = null;
  let lastWoundGrid: WoundGridStats | null = null;
  let woundGridBuiltFrom: WoundGridKey | null = null;
  let woundGridBuilds = 0;
  let volBound: readonly [number, number, number, number] | null = null;
  const applyWoundBound = () => {
    // Before the first setWounds the uniform is the no-cull identity, a superset: it stays, boxes or not.
    if (!listBound) return;
    let b: readonly number[] = listBound;
    if (volBound) {
      const dx = volBound[0] - b[0]!, dy = volBound[1] - b[1]!, dz = volBound[2] - b[2]!, dist = Math.hypot(dx, dy, dz);
      if (dist + b[3]! <= volBound[3]) b = volBound;
      else if (dist + volBound[3] > b[3]!) {
        const R = (dist + b[3]! + volBound[3]) / 2, t = (R - b[3]!) / dist;
        b = [b[0]! + dx * t, b[1]! + dy * t, b[2]! + dz * t, R];
      }
    }
    woundBoundR = b[3]!;
    u.woundBound.value.set(b[0]!, b[1]!, b[2]!, woundCullOn ? b[3]! : 1e9);
  };

  // THREAT MASKS (wound-threat.ts): which clusters each wound's carve bowl can reach,
  // from the group spheres of the LAST upload and the wounds of the LAST setWounds.
  // Recomputed on both, since either side moving changes the answer.
  //
  // margin = 4*kw + E + D, all MAGNITUDES (how far a value can move), not supports:
  //   4*kw  the wound smax's support — beyond R + 4*kw a wound changes no field value;
  //   E     smax overshoot, at most kw per raising wound. One stamped wound uploads as a
  //         cluster of rows (a blast is 4), so up to 3 are allowed to coincide at a point —
  //         a judgement, not a proof: 16 coinciding would be 16*kw;
  //   D     how far the limb's own smin union bulges past its prims, 2 * maxBlendK.
  // The limb's OWN rim bumps (they lower its re-fold value) are added per wound below,
  // because only wounds the threatened cluster owns count and that differs per cluster;
  // the ceiling over every owner keeps this one number.
  let lastWoundThreatIn: {
    worldPositions: Vec3[]; radii: number[]; splayScales?: number[];
    /** Torn wounds (flags bit 3): their rim peaks at TORN.PETAL_HI x the splay. */
    tears?: readonly boolean[];
    caps?: readonly ({ n: Vec3; depth: number } | null)[];
    owners?: readonly ({ cluster: number; start: number; count: number } | null)[];
    /** For a cut row (cuts[i] non-null: flag 32) offsetScales[i] is its sag; cuts[i] = (world along unit, kerf). */
    offsetScales?: number[];
    cuts?: readonly ({ dir: Vec3; kerf: number; sawn?: boolean; live?: boolean } | null)[];
  } | null = null;
  let lastThreatMasks: number[] = [];
  let lastThreatMargin = 0;
  function threatMasks(): number[] {
    const w = lastWoundThreatIn;
    const p = uploadScratch;
    if (!w || !p) { lastThreatMasks = []; return lastThreatMasks; }
    const n = Math.min(w.worldPositions.length, MAX_WOUNDS);
    const kw = u.woundCfg.value.y;
    // Largest single rim-bump amplitude a FOREIGN cluster could carry: a cluster with no
    // wounds of its own has none, so take the largest per-owner sum over the other owners.
    const ampByOwner = new Map<number, number>();
    for (let i = 0; i < n; i++) {
      const o = w.owners?.[i]?.cluster ?? -1;
      // A cut's lip is kerf-sized (cutLipAmp); its radius is the half-length, which would overstate it.
      const cut = w.cuts?.[i], cap = w.caps?.[i];
      // A cut row with no inward axis is skipped by the shader's guard: no lip either.
      if (cut && (!cap || Math.hypot(cap.n[0], cap.n[1], cap.n[2]) < 0.5)) continue;
      const amp = cut ? cutLipAmp(cut.kerf, w.splayScales?.[i] ?? 1)
        : w.radii[i]! * u.woundCfg.value.z * (w.splayScales?.[i] ?? 1) * (w.tears?.[i] ? TORN.PETAL_HI : 1);
      ampByOwner.set(o, (ampByOwner.get(o) ?? 0) + amp);
    }
    const unowned = ampByOwner.get(-1) ?? 0;
    const margin0 = 4 * kw + kw * Math.min(n, 3) + 2 * p.maxBlendK + unowned;
    lastThreatMargin = margin0;
    const clusterGroups: [number, number][] = [];
    for (let c = 0; c < p.clusterCount; c++) clusterGroups.push([p.clusterGroups[c * 4]!, p.clusterGroups[c * 4 + 1]!]);
    // Cut rows (flag 32): the slot's box (its floor at sag + depth, its lid, its corner sphere) and the shader's reach
    // as a second, exact sphere (cutThreatWound), not the half-length sphere. The reach is woundReachBound's per-wound
    // form from the same live uniforms.
    const reachF = Math.max(2, 2 * u.woundCfg.value.w + 3 * u.woundCfg2.value.x);
    const wounds = w.worldPositions.slice(0, n).map((pos, i): ThreatWound => {
      const owner = w.owners?.[i]?.cluster ?? -1, cap = w.caps?.[i] ?? null, cut = w.cuts?.[i];
      // A cut row without a cap uploads a zero axis (character-view), which the shader skips: it threatens nobody.
      if (cut && !cap) return { pos, radius: 0, owner: -1 };
      if (cut && cap) {
        return cutThreatWound(pos, owner, w.radii[i]!, cap.n, cap.depth, w.offsetScales?.[i] ?? 0, cut.dir, cut.kerf,
          w.radii[i]! * reachF + 4 * kw + 0.25);
      }
      return { pos, radius: w.radii[i]!, owner, cap };
    });
    // A cluster that owns wounds gets its own bump ceiling on top; test it separately.
    const base = woundThreatMasks(wounds, lastGroups, clusterGroups, margin0);
    for (const [owner, amp] of ampByOwner) {
      if (owner < 0 || amp <= 0) continue;
      const wide = woundThreatMasks(wounds, lastGroups, clusterGroups, margin0 + amp);
      for (let i = 0; i < n; i++) base[i] = base[i]! | (wide[i]! & (1 << (owner + 1)));
    }
    lastThreatMasks = base;
    return lastThreatMasks;
  }
  function refreshThreatTexels() {
    if (!lastWoundThreatIn) return;
    const masks = threatMasks();
    const base = sink.woundLayout.flagsRow * sink.woundLayout.stride * 4;
    for (let i = 0; i < masks.length; i++) texels[base + i * 4] = Math.floor(texels[base + i * 4]!) + (masks[i]! & 511) / 1024;
  }

  function upload(next: BuildResult, rest?: BuildResult, advanceMotion = false) {
    lastUploadNext = next;
    lastUploadRest = rest;
    const p = packBody(next, rest, { packBones, packOrgans, boneCullMode }, uploadScratch);
    uploadScratch = p;
    // The texture is sink.stride prims wide (sized from the body at creation,
    // or from the crowd type's first body). A body that outgrew it — a
    // rebuild with more bones, a bigger character pushed into a narrower
    // type — would write its tail rows into the NEXT row's columns. Fail
    // loudly; never draw a silently truncated body.
    const W = sink.stride;
    if (p.primCount + p.boneCount > W) {
      throw new Error(`[zombie-gpu] body packs ${p.primCount} flesh + ${p.boneCount} bone prims into a ${W}-wide data texture`);
    }
    if (advanceMotion && motionCur.count >= 0 && motionCur.frame !== motionFrame) {
      motionPrev.a.set(motionCur.a); motionPrev.b.set(motionCur.b); motionPrev.q.set(motionCur.q);
      // After missing a draw the stored pose can be many frames old. Use
      // the existing invalid-motion encoding for the first frame back.
      motionPrev.count = motionCur.frame >= 0 && motionFrame - motionCur.frame > 1 ? -1 : motionCur.count;
    }
    motionCur.a.set(p.primA.subarray(0, MAX_PRIMS * 4));
    motionCur.b.set(p.primB.subarray(0, MAX_PRIMS * 4));
    motionCur.q.set(p.primQuat.subarray(0, MAX_PRIMS * 4));
    motionCur.count = p.primCount;
    // Only the per-frame path stamps the frame: a setter re-pack earlier in the same frame must not
    // make the real update() that follows skip its advance.
    if (advanceMotion) motionCur.frame = motionFrame;
    // Valid prev = same prim count as now; else write the CURRENT rows with w = 0 (no motion vector).
    const prevOk = motionPrev.count === p.primCount;
    const src = prevOk ? motionPrev : motionCur;
    motionRow.set(src.a);
    for (let i = 0; i < W; i++) motionRow[i * 4 + 3] = prevOk ? 1 : 0;
    writeRow(ROW_PREV_A, motionRow, W);
    writeRow(ROW_PREV_B, src.b, W);
    writeRow(ROW_PREV_QUAT, src.q, W);
    lastGroups = [];
    for (let g = 0; g < p.groupCount; g++) {
      const o = g * 4;
      const gb = p.groupBounds;
      const gr = p.groupRange;
      lastGroups.push({
        bodyIndex: slot,
        groupIndex: g,
        start: gr[o]!, count: gr[o + 1]!,
        center: [gb[o]!, gb[o + 1]!, gb[o + 2]!],
        radius: gb[o + 3]!,
        distort: gr[o + 2]!,
        flags: gr[o + 3]!,
      });
    }
    // THE HEAD SPLIT'S BOUNDS (head-split.ts splitBound), from the split of THIS body. The screen tiles and the
    // depth pre-pass's miss cull test these spheres against the WORLD ray, which meets an opened half where the
    // closed head is not: a sphere that holds flesh of a turning half grows. The reach is the march's own for that
    // sphere (4 x the blend width x its distortion factor). What mapBody's per-step culls then read, at a piece's
    // un-warped point (a grown sphere holds the closed one, so they stay sound and cull less):
    //   the tiled path (the crowd)      foldGroup takes the tile entry's CULL sphere: the group's own again, named
    //                                   by the entry's cullOffset (tile-cull.ts withCullSphere). The grown sphere
    //                                   is what the binner and the per-ray test read. Before 2026-10-06 the fold
    //                                   culled with the grown one, and every group of the neck and shoulders that
    //                                   reaches the hold ball was folded at every sample of an open head: a fifth
    //                                   to a quarter of its prim evaluations;
    //   the cluster walk (per-body,     the cluster cull reads ROW_CLUSTER_BOUNDS: the GROWN one; the group cull
    //   the cone / depth pre-pass)      reads ROW_GROUP_BOUNDS, which stays the CLOSED sphere (exact).
    // The wound threat masks keep the closed spheres too (lastGroups): they are measured on the closed head.
    tileGroups = lastGroups;
    const split = splitFrame(boundsSplit(next.split, SPLIT_BOUND.tiles));
    if (split) {
      const k4 = 4 * p.maxBlendK;
      const ownCull = (splitAblate.boundsOff & SPLIT_BOUND.tileCull) === 0;
      tileGroups = lastGroups.map((g) => {
        const b = splitBound(split, g.center, g.radius, k4 * Math.max(g.distort, 1));
        if (b.radius === g.radius) return g;
        // The per-step cull keeps the group's own sphere (tile-cull.ts cullOffset).
        if (ownCull) return withCullSphere(g, b.centre, b.radius);
        return { ...g, center: [b.centre[0], b.centre[1], b.centre[2]], radius: b.radius };
      });
      for (let c = 0; c < p.clusterCount; c++) {
        const o = c * 4, cb = p.clusterBounds;
        if (p.clusterRange[o + 2]! < 0.5) continue;
        const b = splitBound(split, [cb[o]!, cb[o + 1]!, cb[o + 2]!], cb[o + 3]!, k4 * Math.max(p.clusterGroups[o + 2]!, 1));
        cb.set([b.centre[0], b.centre[1], b.centre[2], b.radius], o);
      }
    }
    writeRow(ROW_PRIM_A, p.primA, W);
    writeRow(ROW_PRIM_B, p.primB, W);
    writeRow(ROW_PRIM_SCALE, p.primScale, W);
    writeRow(ROW_PRIM_QUAT, p.primQuat, W);
    writeRow(ROW_REST_A, p.restA, W);
    writeRow(ROW_REST_B, p.restB, W);
    writeRow(ROW_PRIM_SHAPE, p.primShape, W);
    writeRow(ROW_PRIM_BEND, p.primBend, W);
    writeRow(ROW_PRIM_COLOR, p.primColor, W);
    writeRow(ROW_PRIM_SHELL, p.primShell, W);
    writeRow(ROW_PRIM_WARP, p.primWarp, W);
    writeRow(ROW_PRIM_STRAND, p.primStrand, W);
    writeRow(ROW_PRIM_CLIP, p.primClip, W);
    writeRow(ROW_CLUSTER_BOUNDS, p.clusterBounds, p.clusterCount);
    writeRow(ROW_CLUSTER_RANGE, p.clusterRange, p.clusterCount);
    // Bone-cluster spheres (packBoneClusters): stored in the free texels at
    // column MAX_CLUSTERS of the SAME rows. MAX_CLUSTERS+1 texels — one per
    // cluster index plus the tail (the shader's enabled flag). Zeros when the
    // option is off (pack zeroed them), which is the shader's flat fallback.
    writeRow(ROW_CLUSTER_BOUNDS, p.boneClusterBounds, MAX_CLUSTERS + 1, MAX_CLUSTERS);
    writeRow(ROW_CLUSTER_RANGE, p.boneClusterRange, MAX_CLUSTERS + 1, MAX_CLUSTERS);
    // Bone-SEGMENT spheres (mode 2): the free columns right after the header
    // texel (2*MAX_CLUSTERS). Zeros unless pack ran in segment mode.
    writeRow(ROW_CLUSTER_BOUNDS, p.boneSegmentBounds, BONE_SEG_MAX, 2 * MAX_CLUSTERS + 1);
    writeRow(ROW_CLUSTER_RANGE, p.boneSegmentRange, BONE_SEG_MAX, 2 * MAX_CLUSTERS + 1);
    // Full width: a shorter list than last frame must zero the tail, which
    // is the shader's end-of-list sentinel.
    writeRow(ROW_GROUP_BOUNDS, p.groupBounds, W);
    writeRow(ROW_GROUP_RANGE, p.groupRange, W);
    writeRow(ROW_CLUSTER_GROUPS, p.clusterGroups, p.clusterCount);
    refreshThreatTexels();
    sink.markDirty();
    ownAtlas?.flush();
    fleshPrims = p.primCount;
    u.counts.value.set(fleshHidden ? 0 : p.primCount, p.clusterCount, p.carveCount, p.maxBlendK);
    // z is the owner re-fold attribution gate (march.wgsl.ts) and w is the
    // per-ray wound list gate (counts2.w, 2026-09-07) — settings channels
    // that must survive every upload, like perfCfg.
    u.counts2.value.set(p.boneCount, bareBonesFlag(bareBones, p.boneCount), u.counts2.value.z, u.counts2.value.w);
    return p;
  }

  const packed = upload(body);
  // A rebuilt refine pass must follow rebind() to the current record buffer.
  const passes = createBodyPasses(body, opts, u, dataTex, volumeTex, instCfg, () => records, packed.maxBlendK);
  const { mesh } = passes;

  /** Crowd stage a: copy every per-instance uniform into the record slot the
   *  kernel reads. The uniform nodes stay authoritative for the per-TYPE
   *  block; this is the bridge for the per-INSTANCE half. */
  function syncRecord() {
    splitDrawn = recordSplit();
    if (splitDrawn) warnNearReach(u);
    writeViewRecord(records, slot, u, mesh.position, undefined, splitDrawn);
    if (ownRecords) ownRecords.flush();
  }

  /** The last root position setRootShift saw, and the cloth sway spring's velocity (CLOTH SWAY). */
  let driftPrev: [number, number, number] | null = null;
  const swayVel: [number, number] = [0, 0];
  return {
    object: mesh,
    coneObject: passes.coneMesh,
    depthPreObject: passes.depthPreMesh,
    refineObject: passes.refineMesh,
    uniforms: u,
    volumeTexture: volumeTex,
    dataTexture: dataTex,
    records,
    instCfg,
    syncRecord,
    rebind(r) {
      sink = r.sink;
      woundGridBuiltFrom = null; // another band: its grid rows hold nothing of this body's
      records = r.records;
      slot = r.slot;
      texels = sink.texels;
      if (lastUploadNext) upload(lastUploadNext, lastUploadRest);
      syncRecord();
    },
    tiles: passes.viewTiles,
    levelShadowTex: passes.levelShadowTex,
    getTileGroups() { return tileGroups; },
    woundThreats() { return [...lastThreatMasks]; },
    get woundThreatMargin() { return lastThreatMargin; },
    setPackBones(on) { packBones = on; },
    setPackOrgans(on) {
      if (on === packOrgans) return;
      packOrgans = on;
      if (lastUploadNext) upload(lastUploadNext, lastUploadRest);
    },
    setBoneCull(on) {
      // The boolean seam is the cluster mode — kept for the bench's
      // bone-cull-on leg and the parked branch's callers.
      this.setBoneCullMode(on ? 'cluster' : 'off');
    },
    setBoneCullMode(mode) {
      if (mode === boneCullMode) return;
      boneCullMode = mode;
      // Re-pack the SAME posed body so the cull takes effect without waiting
      // for the next per-frame update — the frozen-frame exactness gate needs
      // a frame to flip the flag without advancing the pose.
      if (lastUploadNext) upload(lastUploadNext, lastUploadRest);
    },
    setBonesBare(on) { bareBones = on; },
    setFleshHidden(on) { fleshHidden = on; u.counts.value.x = on ? 0 : fleshPrims; syncRecord(); },
    setSkeletonVolume: passes.setSkeletonVolume,
    setMelt(progress) { u.meltCfg.value.x = progress; syncRecord(); },
    setSkinDetail(k) { u.meltCfg.value.z = k; syncRecord(); },
    setMotionOut(on) { u.meltCfg.value.y = on ? 1 : 0; syncRecord(); },
    setGoreStrength(v) { u.lodCfg.value.w = v; syncRecord(); },
    setSplitEye(eye) {
      splitEye = eye ? [eye[0], eye[1], eye[2]] : null;
      // The eye moves every frame: the record is re-written only when the answer changes.
      if (recordSplit() !== splitDrawn) syncRecord();
    },
    get splitDrawn() { return splitDrawn; },
    update(next, rest) {
      headSplit = next.split ?? null;
      const p = upload(next, rest, true);
      passes.updateBounds(next, p.maxBlendK);
      u.meltCfg.value.y = edgeOutAll ? 2 : motionOutAll ? 1 : 0;
      syncRecord();
    },
    setWounds(worldPositions, radii, types, ages, splayScales, offsetScales, caps, owners, holes, decals, tears, wetLips, cuts, crowns) {
      lastWoundThreatIn = { worldPositions, radii, splayScales, tears, caps, owners, offsetScales, cuts };
      u.woundCfg.value.x = writeWounds(texels, worldPositions, radii, types, ages, splayScales, offsetScales, sink.woundLayout, caps, undefined, owners, threatMasks(), holes, decals, tears, wetLips, cuts, crowns);
      // Union-reach bound, from the LIVE woundCfg/woundCfg2 channels the
      // reach formula reads (blendK, rimOffset, rimWidth) — see
      // woundReachBound. Stale only under a live panel edit without a
      // re-upload; the game's values are boot constants.
      const b = woundReachBound(worldPositions, radii, worldPositions.length,
        u.woundCfg.value.y, u.woundCfg.value.w, u.woundCfg2.value.x, CROWN_MODE !== 'off' ? crownReachK() : 0);
      listBound = [b[0], b[1], b[2], b[3]];
      // THE CRATER GRID (?woundgrid, wound-grid.ts): the index applyWounds walks instead of every row.
      // Rebuilt only when a wound came, went or moved more than a third of the slack since the last build
      // (woundGridFresh): a body that stands or lies dead keeps its grid.
      if (WOUND_GRID && !woundGridFresh(woundGridBuiltFrom, worldPositions, radii, u.woundCfg.value.x, WOUND_GRID_SLACK / 3)) {
        lastWoundGrid = writeWoundGrid(texels, sink.woundLayout, worldPositions, radii, u.woundCfg.value.x,
          u.woundCfg.value.y, u.woundCfg.value.w, u.woundCfg2.value.x, WOUND_GRID_SLACK, offsetScales,
          crownGridFloors(CROWN_MODE, worldPositions.length, types, crowns));
        woundGridBuiltFrom = woundGridKey(worldPositions, radii, u.woundCfg.value.x, woundGridBuiltFrom);
        woundGridBuilds++;
      }
      applyWoundBound();
      sink.markDirty();
      syncRecord();
    },
    woundGridStats: () => (lastWoundGrid ? { ...lastWoundGrid, builds: woundGridBuilds } : null),
    setWoundVolumes(table, bound) {
      const L = sink.woundLayout;
      const rows = [L.woundRow, L.metaRow, L.capRow, L.flagsRow];
      for (let e = 0; e < WV_MAX_ENTRIES; e++) for (let r = 0; r < 4; r++) {
        const o = (rows[r]! * L.stride + WV_TABLE_COL + e) * 4;
        if (table) texels.set(table.subarray(e * 16 + r * 4, e * 16 + r * 4 + 4), o);
        else texels.fill(0, o, o + 4);
      }
      volBound = table ? bound : null;
      (u as { woundVolumeOn?: { value: number } }).woundVolumeOn = { value: table ? 1 : 0 };
      applyWoundBound();
      sink.markDirty();
      syncRecord();
    },
    setWoundCull(on) {
      woundCullOn = on;
      u.woundBound.value.w = on ? woundBoundR : 1e9;
      syncRecord();
    },
    setHeadShape(centre, axes) {
      u.headCentre.value.set(...centre);
      u.headAxes.value.set(...axes);
      syncRecord();
    },
    setHeadRotation(q) { u.headQuat.value.set(q[0], q[1], q[2], q[3]); syncRecord(); },
    setTime(seconds) {
      u.faceCfg3.value.y = seconds;
      // Run 5b: the slim twin's surfCfg.xyz follow the body's live look knobs.
      passes.syncRefineTail();
      syncRecord();
    },
    get refineTail() { return passes.refineTail; },
    setRefineTail: passes.setRefineTail,
    setRootShift(x, z, bodyYaw = 0, dt = 1 / 60) {
      u.faceCfg3.value.z = x; u.faceCfg3.value.w = z;
      // Free lodCfg channel: the noise frame's yaw (see NOISE_LOCAL).
      u.lodCfg.value.z = bodyYaw;
      // The same frame, as one vec3, for the shell warp and the cone
      // pre-pass. Written HERE so there is a single place that decides what
      // "the body's frame" is — see bodyAnchor's declaration.
      u.bodyAnchor.value.set(x, bodyYaw, z);
      // CLOTH SWAY: windDrift is a damped spring chasing a target set by how the body moves — back from its walk, across
      // it from its turn — so the folds swing out, ease, and settle back to rest when it stops. The game never set
      // windDrift before (only the lab's wind did, and the lab still overwrites it every frame). A jump (spawn,
      // teleport) is not a step.
      if (driftPrev) {
        const d = u.windDrift.value;
        const r = stepClothSway({ x: d.x, z: d.z, vx: swayVel[0], vz: swayVel[1] }, driftPrev, [x, z, bodyYaw], dt);
        d.x = r.x; d.z = r.z; swayVel[0] = r.vx; swayVel[1] = r.vz;
      }
      driftPrev = [x, z, bodyYaw];
      syncRecord();
    },
    setFaceTexture(tex, atlas, mean) {
      u.faceTex.value = tex;
      u.faceAtlas.value.copy(atlas);
      u.faceCfg2.value.y = mean;
    },
    setBodyNormal(tex, map) {
      if (!tex || !map || !(map.strength > 0)) {
        u.bodyNormTex.value = blankBodyNormalTexture();
        u.bodyNormCfg.value.set(0, 0, 0, 0);
        return;
      }
      u.bodyNormTex.value = tex;
      // yzw: the placement origin (the shader reads only .x of the old yMin/yMax fields, which v2 maps replaced with the
      // region table), subtracted from the rest point before the region tests.
      const o = map.origin ?? [0, 0, 0];
      u.bodyNormCfg.value.set(map.strength, o[0], o[1], o[2]);
      u.bodyNormAxis.value.set(map.axisX, map.axisZ, map.primStart, map.primEnd);
    },
    setEyeGlow(side, on) {
      if (side === 'L') u.faceEyeMask.value.x = on ? 1 : 0;
      else u.faceEyeMask.value.y = on ? 1 : 0;
      syncRecord();
    },
    applyMaterial(m, light) {
      u.baseColor.value.setRGB(...m.baseColor);
      u.deepColor.value.setRGB(...m.deepColor);
      u.charColor.value.setRGB(...m.charColor);
      u.surfCfg.value.set(m.specIntensity, m.specRoughness, m.fresnelBoost, m.translucency);
      u.surfCfg2.value.set(m.wetness, m.surfaceNoiseAmp, m.mottleAmp, m.mottleScale);
      u.surfCfg3.value.set(m.woundDepthAmp, m.fatDepth, m.muscleDepth, m.visceraAmp);
      u.mottleColor.value.setRGB(...m.mottleColor);
      u.fatColor.value.setRGB(...m.fatColor);
      u.boneColor.value.setRGB(...m.boneColor);
      u.organColor.value.setRGB(...m.organColor);
      u.organAmp.value = m.organAmp;
      u.visceraColor.value.setRGB(...m.visceraColor);
      u.visceraDepth.value = m.visceraDepth;
      u.marchCfg.value.z = m.silhouetteNoiseAmp;
      // BODY GRAIN (body-grain.ts): the palette's grain rides meltCfg.w, the per-INSTANCE record lane
      // (writeViewRecord copies meltCfg whole), so a crowd body wears its own palette's grain through the
      // shared per-type material. 0, every preset, skips the shader block. Written unconditionally so a
      // lab character switch to a body without grain clears it.
      u.meltCfg.value.w = m.grain;
      u.lightDir.value.set(...light.keyDir);
      u.keyColor.value.setRGB(...light.keyColor);
      u.lightCfg.value.set(light.keyIntensity, light.fillIntensity);
      // probeWeight/ambientGain ride the preset so a horror beat can dial
      // bounce to zero without touching the enclosure. z (ceiling) and w
      // stay where the panel left them — they describe the room, not the
      // lighting mood.
      u.bounceCfg.value.x = light.probeWeight;
      u.bounceCfg.value.y = light.ambientGain;
      u.bounceCfg.value.w = light.chromaGain;
      // meltCfg.w is per instance (above): push it into the record now rather than waiting for the next
      // setter that happens to sync.
      syncRecord();
    },
    dispose() {
      passes.dispose();
      if (ownAtlas) ownAtlas.texture.dispose();
      if (ownsVolume) volumeTex.dispose();
      // viewTiles' underlying binding is owned by its creator, not the view.
    },
  };
}
