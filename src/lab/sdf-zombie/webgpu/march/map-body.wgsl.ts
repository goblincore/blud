// src/lab/sdf-zombie/webgpu/march/map-body.wgsl.ts
//
// Phase-1 split of march.wgsl.ts (2026-09-18): the signed-distance body field and its normal.
// MOVE-ONLY: the WGSL text below is byte-identical to the original
// file; see docs/dev-notes/2026-09-18-march-split/.
import { SHADE_BOUND as SHADE } from './shade-bound-flag';
import { LIMB_ACCUMULATORS as LIMBS } from './limbs-flag';
import { LEAN_WALK as LEAN } from './lean-walk-flag';
import { TILE_REF as TR } from './tile-ref-flag';
import { WOUND_FOLD } from './wound-fold-flag';
import { WOUND_VOL } from './wound-volume-flag';
import { MAP_LEAN } from './lean-walk.wgsl';
import { MAX_CROWD_INSTANCES } from '../crowd-records';
import { ROW_CLUSTER_BOUNDS, ROW_CLUSTER_GROUPS, ROW_CLUSTER_RANGE, ROW_GROUP_BOUNDS, ROW_GROUP_RANGE, ROW_PRIM_SHAPE } from './layout';
import { REGION_MARGIN } from '../../head-split';
import { MAX_CLUSTER_GROUPS } from '../../validate';
import { SPLIT_ABL, ablWgsl } from '../split-ablate';
import { CUT_NEAR } from '../../cut-wound';
import { MELT_WAVE_AMP, MELT_WAVE_FREQ, MELT_WAVE_FULL_T, MELT_WAVE_STEP } from './melt';
/** A number as a WGSL float literal. */
const f = (x: number): string => (Number.isInteger(x) ? x.toFixed(1) : String(x));

// The tail also carries mapLean (lean-walk.wgsl.ts), the walk's clean-body fast path, the way FOLD_GROUP's tail
// carries limbLoad under `?limbs`. `?leanwalk=0` (lean-walk-flag.ts) leaves it out.
export const MAP_BODY = /* wgsl */ `fn mapBody(pIn: vec3<f32>, data: texture_2d<f32>, noiseCfg: vec4<f32>, woundCfg: vec4<f32>, woundCfg2: vec4<f32>, volumeTex: texture_3d<f32>, volumeMin: vec3<f32>, volumeInvExtent: vec3<f32>, volumeWarp: vec4<f32>, volumeClip: vec4<f32>, segVolumeAtlas: texture_3d<f32>, segVolumeMeta: texture_2d<f32>, perfCfg: vec4<f32>, inst: ptr<storage, array<vec4<f32>>, read>, instCfg: vec4<f32>) -> vec4<f32> {
  gRefoldWin = 0.0;
  gWalkGapNew = 1e9;
  gWalkAttempted = 0.0;
  // PER-SLOT UNION FOLD (crowd stage a). One draw traces every instance of a
  // character type; each instance's FULL field is evaluated in turn and the
  // min is the union surface. PER-INSTANCE state (counts, counts2, woundBound,
  // the volume pose, noise shift, band) is loaded from the record buffer by
  // slot, so the body below is the pre-crowd mapBody with those names bound to
  // locals, wrapped in the head split's piece loop (below).
  //
  // SINGLE-INSTANCE BIT IDENTITY: with instCfg.x == 1 and gTileActive == 0 the
  // slot loop runs exactly once with band 0, and for a body with no split the
  // piece loop runs its body exactly once at the incoming point with no cap:
  // the same per-sample float ops, in the same order, as the pre-crowd mapBody.
  // The final min against 1e9 and the argmin save/restore touch only the
  // RETURN value, never those ops, so d is bit-identical (march-hash holds).
  var dUnion = 1e9;
  var bestSlot = gSlot;          // the slot POST will reload
  var bestIdxU = -1.0;
  var bestU = 1e9;
  var bestDistortU = 1.0;
  var foldU = 1e9;
  var nearWoundU = 0.0;
  var carvedU = 0.0;
  // THE HEAD SPLIT: the piece that won the union (0 for every closed slot) and its field before the piece caps.
  var pieceU = 0;
  var splitFU = 1e9;
  // PER-STEP SLOT ITERATION. Tiles off: walk the capacity bound and take slot
  // k directly (the pre-crowd one-slot case is k == 0). Tiles on: walk the
  // per-pixel table built in MARCH_TRACE_SETUP — gPixN distinct slots, each
  // with its contiguous entry run — instead of scanning all
  // MAX_CROWD_INSTANCES slots and testing each for membership per step.
  //
  // BIT IDENTITY: with one instance and tiles off, tiled = false, nIter =
  // nInst = 1, k = 0, s = 0, and the body below evaluates what the pre-crowd
  // mapBody did (see above). The alive read is the same value, now hoisted
  // into gInstAlive by loadInstance.
  let nInst = i32(instCfg.x);
  // BASE SLOT (crowd stage a, task 7c). A material drawing ONE field out of a
  // SHARED record buffer (the chunk views) sets instCfg.z to its record slot
  // and marches with tiles off, where the slot index is s = 0. Every existing
  // caller passes z = 0, so base + s is s and the canonical march is untouched.
  let base = i32(instCfg.z);
  let tiled = gTileActive > 0.5;
  let nIter = select(nInst, gPixN, tiled);
${TR ? `  // THE TILE REFERENCE LIST (tile-ref-flag.ts): the k-th slot's run of the pixel's list is [rFirst, rEnd), found by
  // walking the list from where the last run ended.
  var tRun = 0;
` : ''}  for (var k = 0; k < ${MAX_CROWD_INSTANCES}; k = k + 1) {
    if (k >= nIter) { break; }
${TR ? `    var rFirst = 0;
    var rEnd = 0;
    if (tiled) { rFirst = tRun; rEnd = tileRunEnd(rFirst); tRun = rEnd; }
    let s = select(k, i32(gTileRef[rFirst] >> 8u), tiled);
` : `    let s = select(k, gPixSlot[k], tiled);
`}    loadInstance(inst, base + s);
    if (gInstAlive < 0.5) { continue; }
    let counts = gInstCounts;
    let counts2 = gInstCounts2;
    let woundBound = gInstWoundBound;
    let noiseShift = gInstNoiseShift;
    let volumePose0 = gInstVolPose0;
    let volumePose1 = gInstVolPose1;
    let band = gBand;
    // THE HEAD SPLIT (head-split.ts splitField is the CPU mirror, and its header has the argument). A slot whose
    // record carries a split is the union of up to three rigid CAPPED PIECES of its own field f, each read at its
    // own un-warped point. With u = n x a, s(q) = n.q - d0, up(q) = u.(q - h), dh = |pIn - h|, rho = r - margin and
    // q+- = splitMoveBack(pIn, theta+-):
    //   P0 = max(f(pIn), min(up(pIn), rho - dh))            the unmoved rest of the body
    //   P+ = max(f(q+), -s(q+), -up(q+), dh - rho)          the + half, turned open by thetaP
    //   P- = max(f(q-),  s(q-), -up(q-), dh - rho)          the - half (thetaM <= 0)
    //   C  = margin + |dh - r|                               the region shell bound
    // The slot is min(P0, P+, P-, C) inside the region sphere (dh <= r) and min(P0, C) outside. Every piece is a
    // rigid motion of f cut by half-spaces and a ball, so the min is a continuous distance bound: the march, the cone
    // and every probe step through it as through any body. A piece is a vec3 (cap, theta, id); a CLOSED slot is the
    // one piece (-1e9, 0, 0) at pIn with no cap and no shell, which is the body exactly as before.
    let splitOpen = gInstSplitOpen${ablWgsl(` && (i32(gInstSplitR.y) & ${SPLIT_ABL.closedField}) == 0`)};
    var splitShell = 1e9;
    var pcA = vec3<f32>(-1e9, 0.0, 0.0);
    var pcB = vec3<f32>(1e9, 0.0, 1.0);
    var pcC = vec3<f32>(1e9, 0.0, 2.0);
    if (splitOpen) {
      let spN = gInstSplitN.xyz;
      let spH = gInstSplitH.xyz;
      let spA = gInstSplitA.xyz;
      let spU = cross(spN, spA);
      let spDh = length(pIn - spH);
      let spRho = gInstSplitR.x - ${REGION_MARGIN};
      splitShell = ${REGION_MARGIN} + abs(spDh - gInstSplitR.x);
      var cap0 = min(dot(spU, pIn - spH), spRho - spDh);
      if (spDh <= gInstSplitR.x) {
        let qP = splitMoveBack(pIn, spH, spA, gInstSplitN.w);
        let qM = splitMoveBack(pIn, spH, spA, gInstSplitA.w);
        let capP = max(max(-(dot(spN, qP) - gInstSplitH.w), -dot(spU, qP - spH)), spDh - spRho);
        let capM = max(max(dot(spN, qM) - gInstSplitH.w, -dot(spU, qM - spH)), spDh - spRho);
        // A side that does not move (theta 0, the larger side of a one-sided split) is at pIn itself and shares the
        // rest's field: min(max(f, cap0), max(f, capSide)) = max(f, min(cap0, capSide)), so it is not a piece.
        if (gInstSplitN.w == 0.0) { cap0 = min(cap0, capP); } else { pcB.x = capP; pcB.y = gInstSplitN.w; }
        if (gInstSplitA.w == 0.0) { cap0 = min(cap0, capM); } else { pcC.x = capM; pcC.y = gInstSplitA.w; }
      }
      pcA.x = cap0;
      // Ascending caps, for the early skip below. An unrolled compare-swap of three vec3s, NOT an array indexed by the
      // loop: runtime-indexed private arrays in this function's inlined body stopped the Metal compile (cold over
      // 180 s, the browser frozen: the per-limb accumulators, fields/groups.wgsl.ts foldGroup).
      if (pcB.x < pcA.x) { let sw = pcA; pcA = pcB; pcB = sw; }
      if (pcC.x < pcB.x) { let sw = pcB; pcB = pcC; pcC = sw; }
      if (pcB.x < pcA.x) { let sw = pcA; pcA = pcB; pcB = sw; }
    }
    // THE PIECE LOOP wraps the whole slot body, and each piece is unioned like a slot. EARLY SKIP: a piece's value
    // is max(f, cap) >= cap, so a cap at or over the best so far (the union's running min, or the shell) cannot win,
    // and neither can the larger caps after it: exact. A missing piece has cap 1e9, so a closed slot, or a point
    // outside the region, runs the body once.
    // continue / break AUDIT (2026-10-04): the slot body below has none at its own level. Every one sits inside an
    // inner loop (the cluster, group and tile walks, the owner re-fold's cluster loop and its pre-scan), so none
    // skips or ends a piece, and none ever ended the slot loop. The skip's break is the only one that targets this
    // loop (pinned by map-body.wgsl.test.ts).
    // (The loop's body is not indented a level; its closing brace is labelled.)
    for (var pc = 0; pc < 3; pc = pc + 1) {   // THE PIECE LOOP
    let piece = select(select(pcC, pcB, pc == 1), pcA, pc == 0);
    if (piece.x >= min(dUnion, splitShell)) { break; }
    // p, for the rest of the slot body, is this piece's un-warped point: the tile and group bounds, the carves, the
    // wounds, the bones and the rest anchor all live on the closed head.
    var pMoved = pIn;
    if (piece.y != 0.0) { pMoved = splitMoveBack(pIn, gInstSplitH.xyz, gInstSplitA.xyz, piece.y); }
    // THE MELT WAVE (march/melt.ts MELT_WAVE_*): a melting instance is read at a point pushed about by three sines of
    // its position on the ground plane (never its height: falling flesh must not swim through it). 0 on every other body: the branch is not taken and p is pMoved.
    var meltStep = 1.0;
    if (gInstMelt.x > 0.0) {
      let wq = pMoved * ${f(MELT_WAVE_FREQ)};
      pMoved = pMoved + ${f(MELT_WAVE_AMP)} * smoothstep(0.0, ${f(MELT_WAVE_FULL_T)}, gInstMelt.x)
        * vec3<f32>(sin(wq.z * 1.3 + wq.x * 0.5), 0.6 * sin(wq.x * 0.9 + wq.z * 1.1 + 2.1), sin(wq.x * 1.3 - wq.z * 0.5 + 1.7));
      meltStep = ${f(MELT_WAVE_STEP)};
    }
    let p = pMoved;
    var d = 1e9;
    // Argmin tracking now lives in private globals shared with foldGroup
    // (above); reset per PIECE (a piece is folded like a slot of its own) —
    // calcNormal calls mapBody four times and each must track its own
    // dominant prim.
    gFoldBest = 1e9;
    gFoldBestIdx = -1.0;
    gFoldSecond = 1e9;
    gFoldSecondIdx = -1.0;
    gFoldBestDistort = 1.0;
    gWoundCluster = 0.0;
    gWoundOwners = 0u;
    gWoundRaisers = 0u;
    gWoundThreat = 0u;
    gWoundAmp = array<f32, 9>();
    // counts2.z = re-fold mode (0 ship, 1 off, 2 raiser gate, 3 threat mask,
    // 4 per-limb accumulators) + 8 when the exact fixes are on (d-aware
    // reach, re-fold pre-scan).
    // + 16 = CHEAP PROBES (2026-09-22): the AO/scatter probe calls (gProbePass)
    // skip the owner re-fold below. Normals and the walk never set gProbePass.
    // + 32 = NORMAL HINT (read by the trace around calcNormal; stripped here).
    // + 128 = WALK SKIP (see gWalkGap). + 64 = ANALYTIC OWNED NORMALS (read by the
    // shading normal block). Both stripped here.
    let walkSkipOn = counts2.z > 127.5;
    let z128 = select(counts2.z, counts2.z - 128.0, walkSkipOn);
    let z64 = select(z128, z128 - 64.0, z128 > 63.5);
    let z32 = select(z64, z64 - 32.0, z64 > 31.5);
    let cheapProbe = z32 > 15.5 && gProbePass > 0.5;
    let z8 = select(z32, z32 - 16.0, z32 > 15.5);
    let exactFix = z8 > 7.5;
    let refoldMode = select(z8, z8 - 8.0, exactFix);
    gWoundExact = select(0.0, 1.0, exactFix);
${LIMBS ? `    // Mode 4 only where it can matter: a body with wounds. An unwounded body's
    // wound bound is the 1e9 no-cull identity, which would put EVERY sample
    // "inside" it and pay the cull slack everywhere (+2.4 ms march, clean melee).
    let limbMode = refoldMode > 3.5 && gInstWoundCount > 0.5 && woundBound.w < 1e8;
    gLimbOn = select(0.0, 1.0, limbMode);
    // The cull slack a limb needs inside a foreign crater: how far a wound can
    // raise the union above the limb's own surface (the deepest carve, 0.16 m
    // blast, plus its smax overshoot) — 0.2 m, and only inside the wound bound.
    gLimbSlack = select(0.0, 0.2, limbMode && length(p - woundBound.xyz) <= woundBound.w);
    if (limbMode) {
      let empty = vec4<f32>(1e9, 1e9, -1.0, 1.0);
      gLimb0 = empty; gLimb1 = empty; gLimb2 = empty; gLimb3 = empty;
      gLimb4 = empty; gLimb5 = empty; gLimb6 = empty; gLimb7 = empty;
      gLimbCur = empty;
      gLimbCurC = -1;
    }
` : `    let limbMode = false;
`}  // VOLUME BRANCH (X1.26): volumePose0.w is the enable flag. Enabled, the
  // baked texture IS the body — d comes from sampleHandVolume and the whole
  // primitive/cluster fold is skipped (counts are zeroed by the hands view,
  // but the branch, not the counts, is what keeps it dead). bestIdx stays -1
  // — the dominant-prim index has no meaning against a volume, and faking
  // one would point restPoint at an unwritten prim row; -1 is its documented
  // no-live-prim path, so the noise falls back to the world-frame anchor.
  if (volumePose0.w > 0.5 && volumePose0.w < 1.5) {
    d = sampleHandVolume(p, volumeTex, volumePose0, volumePose1, volumeMin, volumeInvExtent, volumeWarp, volumeClip);
  } else {
  let clusterCount = i32(counts.y);
  let primCount = i32(counts.x);
  // UPPER-BOUND CULL (see gCullRef): only for the slot the bound was measured
  // on, and never with per-limb accumulators (a limb's fold is not bounded by
  // the body's). A split slot's pieces fold at different un-warped points, so
  // the bound holds for the PIECE it was measured on only: its point at the
  // last sample and at this one are the same rigid motion of the ray's.
${SHADE ? `  // POST-HIT BOUND (shade-bound-flag.ts): outside the walk (gCullUB unset), after a hit, the accepting sample's
  // fold bounds this one's by the walk's Lipschitz rule.
  let shadeOn = gCullUB > 1e8 && gShadeFold < 1e8;
  let ubRef = select(gCullUB, gShadeFold + 3.0 * length(pIn - gShadeAt) + 0.002, shadeOn);
  gCullRef = select(1e9, ubRef, base + s == select(gCullSlot, gShadeSlot, shadeOn) && i32(piece.z) == select(gCullPiece, gShadePiece, shadeOn) && !limbMode);` : `  gCullRef = select(1e9, gCullUB, base + s == gCullSlot && i32(piece.z) == gCullPiece && !limbMode);`}
  if (tiled) {
    // TILE-LIST PATH (perf task 5 step 2, range-walked in 7d). MARCH_BODY
    // preloaded this pixel's tile entries into gTile* ONCE, before any
    // stepping, and MARCH_TRACE_SETUP collapsed them into the per-pixel slot
    // table. Every march step folds exactly this slot's contiguous run
    // through the SAME foldGroup the cluster walk uses, so the two paths
    // cannot drift. No per-step bound texel reads before the prim work and
    // no per-step slot scan — one table lookup plus the run's own fold.
${TR ? `    for (var e = rFirst; e < rEnd; e = e + 1) {
      let tRange = tileRange(data, e, band);
${LIMBS ? `      if (limbMode) { limbSwitch(i32(fract(tRange.w) * 32.0 + 0.5) - 1); }
` : ''}      d = foldGroup(d, p, data, counts, band, tileBounds(data, e, band), tRange);
    }
` : `    for (var e = gPixFirst[k]; e < gPixEnd[k]; e = e + 1) {
${LIMBS ? `      if (limbMode) { limbSwitch(i32(fract(gTileGrp[e].w) * 32.0 + 0.5) - 1); }
` : ''}      d = foldGroup(d, p, data, counts, band, gTileBounds[e], gTileGrp[e]);
    }
`}  } else {
  // TWO-LEVEL CULL. The outer loop is the cluster (limb) sphere it has
  // always been; a cluster that survives walks its own BOUND GROUPS
  // (pack.ts boundGroups) — contiguous runs of two to four prims in fold
  // order, each with a sphere small enough that a hip pixel no longer folds
  // the shin (the schoolgirl folded 42 of 56 prims per step through the fat
  // limb spheres alone). Measured against a FLAT group list: iterating all
  // ~37 groups per step cost more in bound reads than the culled prims
  // saved (zombie 2.6 -> 4.8 ms); nesting them under the surviving clusters
  // keeps the far-limb cost at the old two texels.
  for (var c = 0; c < 8; c = c + 1) {
    if (c >= clusterCount) { break; }
    let crange = textureLoad(data, vec2<i32>(c, ${ROW_CLUSTER_RANGE} + band), 0);
    if (crange.z < 0.5) { continue; }
    let cbounds = textureLoad(data, vec2<i32>(c, ${ROW_CLUSTER_BOUNDS} + band), 0);
    let gspan = textureLoad(data, vec2<i32>(c, ${ROW_CLUSTER_GROUPS} + band), 0);
    // The CLUSTER test carries the factor too. A factor-free test (as
    // always shipped) was tried for speed and TORE THE FIELD inside wound
    // cavities: there the running d is negative, the threshold collapses,
    // and an anisotropic cluster culls while still inside smin support —
    // drawn as thin black crack seams across the flesh around wounds
    // (owner, 2026-08-23). The factor makes a plate-bearing cluster
    // (schoolgirl sole: 22x) nearly uncullable, but its GROUPS still cull
    // soundly below, so the cost is a few texel reads, not a full fold.
    if (length(p - cbounds.xyz) - cbounds.w > (min(d, gCullRef) + ${LIMBS ? 'gLimbSlack + ' : ''}counts.w * 4.0) * gspan.z) { continue; }
    let gFirst = i32(gspan.x);
    let gCount = i32(gspan.y);
${LIMBS ? `    if (limbMode) { limbSwitch(c); }
` : ''}  for (var gi = 0; gi < ${MAX_CLUSTER_GROUPS}; gi = gi + 1) {
    if (gi >= gCount) { break; }
    let g = gFirst + gi;
    let range = textureLoad(data, vec2<i32>(g, ${ROW_GROUP_RANGE} + band), 0);
    let bounds = textureLoad(data, vec2<i32>(g, ${ROW_GROUP_BOUNDS} + band), 0);
    // range.w is a BITFIELD, not a bool: 1 = oriented group, 2 = some prim
    // here is tapered or chamfered. Both are per-group hoists of a per-prim
    // decision, for the reason sdPrimO's header measures — paying an extra
    // textureLoad for EVERY prim cost +10-18% frame time. A group with no
    // shaped prims never touches ROW_PRIM_SHAPE at all. The prim loop,
    // sphere cull and argmin tracking all live in foldGroup (above), shared
    // with the tile-list path.
    d = foldGroup(d, p, data, counts, band, bounds, range);
  }
  }
  }
  }
${LIMBS ? `  if (limbMode) { limbSwitch(-1); }
` : ''}  gCullRef = 1e9;
  // RESIDUAL LAYER (gargoyle-hd spike): volumePose0.w == 2 adds the baked offset, sampled at the dominant prim's
  // REST point so it rides that prim's bone. Before carves and wounds, so craters cut the detailed surface.
  gResidualOff = 0.0;
  // GATED (mode 3, the zombie's hands): only where the dominant prim is a hand prim (ROW_PRIM_SHAPE.w = 1, pack.ts
  // writePrimRows) -- every other sample of every body skips the rest-point map and the eight volume taps, which cost
  // ~5 ms of march on a crowd of 12 when every sample paid them (scripts/zombie-hands-bench.mjs, 2026-11-22).
  let residualHere = volumePose0.w > 1.5 && (volumePose0.w < 2.5
    || (gFoldBestIdx >= 0.0 && textureLoad(data, vec2<i32>(i32(gFoldBestIdx), ${ROW_PRIM_SHAPE} + band), 0).w > 0.5));
  if (residualHere) {
    // JOINT BLEND: within 2 cm of the runner-up prim, sample the sculpt through its frame too and blend the two
    // distances (equal frames give equal samples, so this only acts across a joint).
    let yawR = gInstNoiseShift.y;
    // MIRRORED (volumePose0.w == 3; the zombie's hands, 2026-11-22): the grid holds the +x side only and the body is
    // symmetric at rest, so a rest point samples at |x| -- one hand's box serves both.
    let mir = select(vec3<f32>(1.0), vec3<f32>(-1.0, 1.0, 1.0), volumePose0.w > 2.5);
    let q1 = restPointSkin(p, data, i32(gFoldBestIdx), p, band, yawR) - volumePose0.xyz;
    var mN = sampleMeshSdf(select(q1, q1 * mir, q1.x < 0.0), volumeTex, volumeMin, volumeInvExtent.x);
    let gap = gFoldSecond - gFoldBest;
    if (gFoldSecondIdx >= 0.0 && gap < 0.02) {
      let q2 = restPointSkin(p, data, i32(gFoldSecondIdx), p, band, yawR) - volumePose0.xyz;
      let m2 = sampleMeshSdf(select(q2, q2 * mir, q2.x < 0.0), volumeTex, volumeMin, volumeInvExtent.x);
      mN = mix(mN, m2, 0.5 * (1.0 - gap / 0.02));
    }
    gResidualOff = residualOffset(mN, volumeInvExtent.y, volumeInvExtent.z, d);
    d = d + gResidualOff;
  }
  let foldSlot = d;
  let carved = applyCarves(d, p, data, counts, band);
  let dmgRes = applyWounds(carved, p, data, woundCfg, woundCfg2, perfCfg, woundBound, band${WOUND_VOL ? ', segVolumeAtlas' : ''});
  var dmg = dmgRes.x;
  let nearWound = dmgRes.y;
  // Preserve independently moving limbs under somebody else's wound.
  // Keep the original smooth body/carve fold, then union each threatened
  // limb with only ITS wounds applied. This retains authored blend seams
  // without letting an arm crater erase a nearby jaw when the arm rises.
  // No wounds/unscoped chunk wounds take the original path exactly.
  //
  // counts2.z is the ATTRIBUTION GATE (pass timing, 2026-09-07): 1 skips
  // this re-fold entirely — a WRONG frame on purpose (a raised arm's crater
  // can erase the jaw again) that prices the mechanism. 0, the shipped
  // value, is bit-identical to the pre-gate shader; only the bench's
  // owner-refold-off leg sets it (__sdfGame.setOwnerRefold).
  //
  // counts2.z == 2 is the RAISER GATE (2026-09-21, wound-cost investigation;
  // docs/dev-notes/2026-09-21-multiscale-march). A limb's re-fold can only win
  // the limbDamage < dmg test below if a wound it does NOT own raised the field
  // at p. Proof sketch — every wound step is monotone in its input, the limb's
  // own fold is >= the whole-body fold, and a foreign wound that did not raise
  // the field can only have lowered it through its rim bump, so without a
  // foreign raiser the whole-body result is already <= the limb's. The shipped
  // trigger fires across the whole near zone and the whole rim footprint, where
  // the re-fold then loses on every sample; this one fires inside foreign
  // craters only. raisersAtBase is read HERE, before the re-fold's own
  // applyWounds calls add to it. 0 stays bit-identical to the ungated shader.
  //
  // counts2.z == 3 is the THREAT MASK: the raiser gate, narrowed per cluster by
  // the CPU. A raising wound names the clusters whose prim groups actually reach
  // its carve bowl (the flags.x fraction, see applyWounds); a cluster no raising
  // wound names cannot have flesh inside any foreign crater at p, so its
  // re-fold cannot win. Only views that upload the masks may run at 3 — an
  // unwritten mask is zero and would switch the re-fold off entirely.
  let raisersAtBase = gWoundRaisers & ~1u;
  let threatAtBase = gWoundThreat;
  // Never on an open split slot: the gap was measured on the pieces the LAST sample evaluated, and the early skip
  // may have left this one out.
  let walkSkip = walkSkipOn && gWalkStep > 0.5 && gWalkGap > 0.0 && !splitOpen;
  if (${WOUND_FOLD ? '' : 'false && '}!walkSkip && !cheapProbe && gNormalHint != 0.0 && (nearWound > 0.5 || dmg != carved) && gWoundOwners != 0u && (volumePose0.w < 0.5 || volumePose0.w > 1.5) && (refoldMode < 0.5 || (((refoldMode > 1.5 && refoldMode < 2.5) || limbMode) && raisersAtBase != 0u) || (refoldMode > 2.5 && refoldMode < 3.5 && threatAtBase != 0u))) {
    let owners = gWoundOwners;
    for (var c = 0; c < 8; c = c + 1) {
      if (c >= i32(counts.y)) { break; }
      if ((owners & ~(1u << u32(c + 1))) == 0u) { continue; }
      if (gNormalHint > 0.0 && f32(c + 1) != gNormalHint) { continue; }
      if (refoldMode > 1.5 && (raisersAtBase & ~(1u << u32(c + 1))) == 0u) { continue; }
      if (refoldMode > 2.5 && refoldMode < 3.5 && (threatAtBase & (1u << u32(c + 1))) == 0u) { continue; }
${LIMBS ? `      let savedBest = gFoldBest;
      let savedIdx = gFoldBestIdx;
      let savedDistort = gFoldBestDistort;
      // MODE 4 takes the limb from its slot (built during the base fold); the
      // other modes re-fold it. ONE shared carve/wound/win tail below either
      // way: a second inlined applyCarves + applyWounds copy cost ~16 s of
      // cold Metal compile (2026-09-21 census).
      var limb = 1e9;
      if (limbMode) {
        let slot = limbLoad(c);
        if (slot.x > 1e8) { continue; }
        limb = slot.x;
        gFoldBest = slot.y;
        gFoldBestIdx = slot.z;
        gFoldBestDistort = slot.w;
      } else {
        let cr = textureLoad(data, vec2<i32>(c, ${ROW_CLUSTER_RANGE} + band), 0);
        if (cr.z < 0.5) { continue; }
        let cb = textureLoad(data, vec2<i32>(c, ${ROW_CLUSTER_BOUNDS} + band), 0);
        let gs = textureLoad(data, vec2<i32>(c, ${ROW_CLUSTER_GROUPS} + band), 0);
        if (length(p - cb.xyz) - cb.w > (dmg + counts.w * 4.0) * gs.z) { continue; }
        // PRE-SCAN (exact fixes): the limb can only win if its fold dips below
        // dmg + the bump its own (and unowned) rows can subtract. foldGroup's
        // cull asserts a group whose sphere fails (T + 4k) * z cannot pull a
        // fold under T; if every group fails at T = dmg + ownAmp, the limb's
        // fold >= T, carves and wound smax only raise it, its bumps lower it
        // by <= ownAmp, so limbDamage >= dmg and the re-fold must lose.
        if (exactFix) {
          let T = dmg + gWoundAmp[0] + gWoundAmp[c + 1];
          var anyGroup = false;
          for (var gi = 0; gi < ${MAX_CLUSTER_GROUPS}; gi = gi + 1) {
            if (gi >= i32(gs.y)) { break; }
            let gb = textureLoad(data, vec2<i32>(i32(gs.x) + gi, ${ROW_GROUP_BOUNDS} + band), 0);
            let gr = textureLoad(data, vec2<i32>(i32(gs.x) + gi, ${ROW_GROUP_RANGE} + band), 0);
            if (length(p - gb.xyz) - gb.w <= (T + counts.w * 4.0) * gr.z) { anyGroup = true; break; }
          }
          if (!anyGroup) { continue; }
        }
        gFoldBest = 1e9;
        gFoldBestIdx = -1.0;
        gFoldSecond = 1e9;
        gFoldSecondIdx = -1.0;
        gFoldBestDistort = 1.0;
        for (var gi = 0; gi < ${MAX_CLUSTER_GROUPS}; gi = gi + 1) {
          if (gi >= i32(gs.y)) { break; }
          let group = i32(gs.x) + gi;
          let range = textureLoad(data, vec2<i32>(group, ${ROW_GROUP_RANGE} + band), 0);
          let bounds = textureLoad(data, vec2<i32>(group, ${ROW_GROUP_BOUNDS} + band), 0);
          limb = foldGroup(limb, p, data, counts, band, bounds, range);
        }
      }
` : `      let cr = textureLoad(data, vec2<i32>(c, ${ROW_CLUSTER_RANGE} + band), 0);
      if (cr.z < 0.5) { continue; }
      let cb = textureLoad(data, vec2<i32>(c, ${ROW_CLUSTER_BOUNDS} + band), 0);
      let gs = textureLoad(data, vec2<i32>(c, ${ROW_CLUSTER_GROUPS} + band), 0);
      if (length(p - cb.xyz) - cb.w > (dmg + counts.w * 4.0) * gs.z) { gWalkGapNew = min(gWalkGapNew, (length(p - cb.xyz) - cb.w) / gs.z - counts.w * 4.0 - dmg); continue; }
      // PRE-SCAN (exact fixes): the limb can only win if its fold dips below
      // dmg + the bump its own (and unowned) rows can subtract. foldGroup's
      // cull asserts a group whose sphere fails (T + 4k) * z cannot pull a
      // fold under T; if every group fails at T = dmg + ownAmp, the limb's
      // fold >= T, carves and wound smax only raise it, its bumps lower it
      // by <= ownAmp, so limbDamage >= dmg and the re-fold must lose.
      if (exactFix) {
        let T = dmg + gWoundAmp[0] + gWoundAmp[c + 1];
        var anyGroup = false;
        for (var gi = 0; gi < ${MAX_CLUSTER_GROUPS}; gi = gi + 1) {
          if (gi >= i32(gs.y)) { break; }
          let gb = textureLoad(data, vec2<i32>(i32(gs.x) + gi, ${ROW_GROUP_BOUNDS} + band), 0);
          let gr = textureLoad(data, vec2<i32>(i32(gs.x) + gi, ${ROW_GROUP_RANGE} + band), 0);
          if (length(p - gb.xyz) - gb.w <= (T + counts.w * 4.0) * gr.z) { anyGroup = true; break; }
        }
        if (!anyGroup) { continue; }
      }
      let savedBest = gFoldBest;
      let savedIdx = gFoldBestIdx;
      let savedDistort = gFoldBestDistort;
      gFoldBest = 1e9;
      gFoldBestIdx = -1.0;
      gFoldSecond = 1e9;
      gFoldSecondIdx = -1.0;
      gFoldBestDistort = 1.0;
      var limb = 1e9;
      for (var gi = 0; gi < ${MAX_CLUSTER_GROUPS}; gi = gi + 1) {
        if (gi >= i32(gs.y)) { break; }
        let group = i32(gs.x) + gi;
        let range = textureLoad(data, vec2<i32>(group, ${ROW_GROUP_RANGE} + band), 0);
        let bounds = textureLoad(data, vec2<i32>(group, ${ROW_GROUP_BOUNDS} + band), 0);
        limb = foldGroup(limb, p, data, counts, band, bounds, range);
      }
`}      gWoundCluster = f32(c + 1);
      if (gDebugMode > 0.5) { gDebugRefolds = gDebugRefolds + 1.0; }
      let limbCarved = applyCarves(limb, p, data, counts, band);
      let limbDamage = applyWounds(limbCarved, p, data, woundCfg, woundCfg2, perfCfg, woundBound, band${WOUND_VOL ? ', segVolumeAtlas' : ''}).x;
      gWalkAttempted = 1.0;
      gWalkGapNew = min(gWalkGapNew, max(limbDamage - dmg, 0.0));
      if (limbDamage < dmg) {
        dmg = limbDamage;
        // THE HEAD SPLIT: the win is also filed under its piece (gRefoldBy.x / .y / .z = piece 0 / 1 / 2), so the walk
        // can take the HIT piece's hint and not the last piece's that won. All of it in this branch, off the
        // per-sample path: the first win of a call clears the other entries, so nothing resets them at entry.
        if (gRefoldWin == 0.0) { gRefoldBy = vec3<f32>(0.0); }
        gRefoldWin = f32(c + 1);
        gRefoldBy = select(gRefoldBy, vec3<f32>(gRefoldWin), vec3<bool>(piece.z == 0.0, piece.z == 1.0, piece.z == 2.0));
        if (gDebugMode > 0.5) { gDebugRefoldWins = gDebugRefoldWins + 1.0; }
      } else {
        gFoldBest = savedBest;
        gFoldBestIdx = savedIdx;
        gFoldBestDistort = savedDistort;
      }
    }
    gWoundCluster = 0.0;
  }
  // Inside-flesh rows, gated on nearWound (see APPLY_BONES): ORGANS, plus
  // bones only when packBones is on (the shipped default until bone tubes
  // ship). Outside a wound the call is provably a no-op — the inside-flesh
  // rows are contained inside flesh — so skipping it is exact, not an
  // approximation. counts2.x carries boneCount: counts was already full and
  // woundCfg2.w is the volume hitEps override, not spare. counts2.y is the
  // BARE-BONES bypass (melt task 5): the gate's proof ("bones are contained
  // in flesh") stops holding the moment flesh moves without a wound — a
  // melting body sags off its own skeleton, and a bone-only chunk (a
  // released skeleton group) has no flesh and no wound to be near, so gated
  // it would march an EMPTY field.
  // A SOFT near zone (a cut's column, cut-wound.ts CUT_NEAR) asks more: the fold runs there only where some carve
  // RAISED the field at p (gWoundRaisers, bit 0 for unowned wounds; the re-fold's own rows add to it, which only
  // widens the test). The same containment carries it: a row inside the flesh can win the hard min only where the
  // field stands above the pre-wound flesh, and a lip can only lower it. A crater's zone reads 1 and folds as before.
  if ((nearWound > ${(1 + CUT_NEAR) / 2} || (nearWound > 0.5 && gWoundRaisers != 0u) || counts2.y > 0.5) && counts2.x > 0.0) {
    dmg = applyBones(dmg, p, data, counts, counts2.x, band, segVolumeAtlas, segVolumeMeta);
  }
  // bestIdx is read AFTER the bone fold so a bone that won the min is the
  // reported dominant prim — shading identifies bone via primScale.w == 4.
  // Kept as the bare f32 global so the returns below stay paren-free.
  let bestIdx = gFoldBestIdx;
  // Silhouette detail. The MARCH passes 0.0 here and only calcNormal passes a
  // real amplitude, so this term no longer displaces the surface — it survives
  // solely to give calcNormal's tetrahedron differences something to
  // differentiate, which warps the shading normal. See MARCH_BODY.
  //
  // Keeping it expressed as a field displacement rather than as a hand-written
  // gradient is deliberate: calcNormal returns normalize(grad(d + h)), which is
  // EXACTLY the normal the displaced surface had before. So the shading is
  // unchanged to the precision of the differencing, and only the silhouette
  // and the hit position lose the detail — which is the whole trade.
  //
  // The guard stays and now matters more than ever, since the march relies on
  // this call costing nothing: fbm is two 3D value-noise lookups, sixteen
  // hash13 calls, and without the branch a zero amplitude still pays in full.
  var dmgFinal = dmg;
  if (noiseCfg.x > 0.0) {
    // NOISE ANCHOR (motion-polish task 6): the fbm samples the DOMINANT prim's
    // REST frame — the texture is baked into the model, so gait bob, arm raises
    // and jiggle carry their skin instead of sliding through the world-frame
    // field. restPoint falls back to the old root-shift anchor (noiseLocal)
    // when there is no live prim or the rest rows were never written.
    let anchor = restPoint(p, data, i32(bestIdx), noiseLocal(p, noiseShift), band);
    dmgFinal = dmg + fbm(anchor * 3.0) * noiseCfg.x;
  }
    // THE PIECE CAPS (above), on the finished field: the cut faces are the caps' planes, flat under the wounds, the
    // bones and the normal's noise alike.
    var dPiece = dmgFinal;
    if (splitOpen) { dPiece = max(dmgFinal, piece.x); }
    // The wave stretches the field: step a melting body short (MELT_WAVE_STEP).
    if (meltStep < 1.0) { dPiece = dPiece * meltStep; }
    // UNION MIN. .w keeps the PRE-WOUND carved field value, exactly as the
    // one-slot entry returned it; POST's tissue-depth read is unchanged.
    if (dPiece < dUnion) {
      dUnion = dPiece;
      bestSlot = base + s;
      nearWoundU = nearWound;
      carvedU = carved;
      bestIdxU = gFoldBestIdx;
      bestU = gFoldBest;
      bestDistortU = gFoldBestDistort;
      foldU = foldSlot;
      pieceU = i32(piece.z);
      splitFU = dmgFinal;
    }${ablWgsl(`
    if (splitOpen && (i32(gInstSplitR.y) & ${SPLIT_ABL.oneEval}) != 0) { break; }`)}
    }   // end of THE PIECE LOOP
    // The region shell bound C caps the slot's value only: it is at least the margin, so it is never the surface,
    // and the bookkeeping stays with the last piece or slot that won.
    if (splitOpen) { dUnion = min(dUnion, splitShell); }
  }
  gLastFold = foldU;
  gLastFoldSlot = bestSlot;
  gLastFoldPiece = pieceU;
  gFoldBest = bestU;
  gFoldBestIdx = bestIdxU;
  gFoldBestDistort = bestDistortU;
  gHitSlot = bestSlot;
  gHitPiece = pieceU;
  gHitSplitF = splitFU;
  // Leave the instance globals on the slot the caller expects: the pinned hit
  // slot after the hit, else the union's winner. No-op for a one-slot pixel.
  let wantSlot = select(bestSlot, gPinSlot, gPinSlot >= 0);
  if (gSlot != wantSlot) { loadInstance(inst, wantSlot); }
  return vec4<f32>(dUnion, bestIdxU, nearWoundU, carvedU);
}
// UPPER-BOUND CULL plumbing (see gCullRef): the march loop writes gCullUB /
// gCullSlot / gCullPiece before its mapBody call and clears the bound after;
// mapBody leaves the winning slot's pre-carve FOLD, and the split piece it was
// folded for, in gLastFold / gLastFoldSlot / gLastFoldPiece for the next one.
var<private> gCullUB: f32 = 1e9;
var<private> gCullSlot: i32 = -1;
var<private> gCullPiece: i32 = 0;
var<private> gLastFold: f32 = 1e9;
var<private> gLastFoldSlot: i32 = -1;
var<private> gLastFoldPiece: i32 = 0;${SHADE ? `
// POST-HIT BOUND (shade-bound-flag.ts): the walk's accepting sample, for every mapBody after it. 1e9 = none.
var<private> gShadeFold: f32 = 1e9;
var<private> gShadeAt: vec3<f32> = vec3<f32>(0.0);
var<private> gShadeSlot: i32 = -1;
var<private> gShadePiece: i32 = 0;` : ''}${LEAN ? `\n${MAP_LEAN}` : ''}`;

// Tetrahedron differences. Epsilon stays SMALL: the prior blendshell experiment
// used 0.02 (2 cm on 6 cm limbs) and smeared normals exactly at the
// high-curvature joints where they matter most.
export const CALC_NORMAL = /* wgsl */ `fn calcNormal(p: vec3<f32>, data: texture_2d<f32>, noiseCfg: vec4<f32>, woundCfg: vec4<f32>, woundCfg2: vec4<f32>, volumeTex: texture_3d<f32>, volumeMin: vec3<f32>, volumeInvExtent: vec3<f32>, volumeWarp: vec4<f32>, volumeClip: vec4<f32>, segVolumeAtlas: texture_3d<f32>, segVolumeMeta: texture_2d<f32>, perfCfg: vec4<f32>, inst: ptr<storage, array<vec4<f32>>, read>, instCfg: vec4<f32>) -> vec3<f32> {
  // ONE mapBody call site, not four (cold-compile 2026-09-21): the Metal
  // compiler inlines every call site of the field, and four literal taps were
  // four copies of it. The loop only gathers the four distances; the taps and
  // the final weighted sum are the original expression verbatim, so the
  // result is bit-identical (a loop-carried accumulator was not — march-hash).
  // A RESIDUAL body (gargoyle-hd) differentiates over two-thirds of its 6 mm sculpt grid: trilinear's gradient kinks
  // at every cell face, and the 1.5 mm stencil lit them as a faint quilt across smooth skin.
  let e = vec2<f32>(1.0, -1.0) * select(gNormalEps, max(gNormalEps, 0.004), gInstVolPose0.w > 1.5);
  var m = vec4<f32>(0.0);
  for (var i = 0; i < 4; i = i + 1) {
    let tap = select(select(select(e.xxx, e.yxy, i == 2), e.yyx, i == 1), e.xyy, i == 0);
    let d = mapBody(p + tap, data, noiseCfg, woundCfg, woundCfg2, volumeTex, volumeMin, volumeInvExtent, volumeWarp, volumeClip, segVolumeAtlas, segVolumeMeta, perfCfg, inst, instCfg).x;
    m = select(m, vec4<f32>(d), vec4<bool>(i == 0, i == 1, i == 2, i == 3));
  }
  return normalize(e.xyy * m.x + e.yyx * m.y + e.yxy * m.z + e.xxx * m.w);
}

// Run 5: the refine entry (REFINE_LOOP) sets this to its output-pixel footprint; the march never
// touches it, so x * 0.0015 is the exact pre-run-5 stencil.
var<private> gNormalEps: f32 = 0.0015;`;
