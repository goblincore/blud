// src/lab/sdf-zombie/webgpu/zombie-gpu/chunk-view.ts
//
// Pose and reuse detached chunk views, including material inheritance, baking and disposal.

import * as THREE from 'three/webgpu';
import { type MarchUniforms, defaultUniforms } from './uniforms';
import { type CrowdRecords, createCrowdRecords } from '../crowd-records';
import { uniform } from 'three/tsl';
import { type Chunk, chunkPoint, squashFactors } from '../../gib-chunks';
import type { Primitive, Vec3 } from '../../types';
import { type SharedChunkGpuMaterial, CHUNK_MATERIAL_STATE, type ChunkMaterialState } from './chunk-material';
import type { SurfaceOutputOptions } from '../deferred-surface';
import { createDataTexture, writeWounds } from './wound-packing';
import { createFallbackHandVolumeTexture } from '../hand-volume';
import { createMarchMaterial } from './march-material';
import { writeViewRecord } from './crowd-material';
import { worldSlice } from '../../saw-slice';
import { packBody, PRIM_STRIDE, W_ORGAN, W_BONE } from '../../pack';
import { type Quat, bendCtrl, qMul, sub as vsub, qRotate } from '../../vec';
import {
  ROW_PRIM_QUAT, ROW_PRIM_A, ROW_PRIM_B, ROW_PRIM_SCALE, ROW_PRIM_BEND, ROW_CLUSTER_BOUNDS, ROW_GROUP_BOUNDS,
  ROW_REST_A, ROW_REST_B, ROW_PRIM_SHAPE, ROW_PRIM_COLOR, ROW_PRIM_SHELL, ROW_PRIM_WARP, ROW_PRIM_STRAND,
  ROW_PRIM_CLIP, ROW_CLUSTER_RANGE, ROW_GROUP_RANGE, ROW_CLUSTER_GROUPS,
} from '../march.wgsl';
import { chunkExtent, tornEndRadius } from '../../extent';

export interface ChunkGpuView {
  object: THREE.Object3D;
  /** Live uniforms (copied from the body template at spawn; the noise root
   *  shift zw is re-anchored to the chunk's own position on every update). */
  uniforms: MarchUniforms;
  /** The 3D texture bound to the volume slot (X1.26) — the shared fallback;
   *  self-created ones are disposed with the view. */
  volumeTexture: THREE.Texture;
  /** The packed prim DataTexture this view uploads to — the hull extraction
   *  kernel reads the same texture the march does. */
  dataTexture: THREE.Texture;
  /** Crowd stage a (task 7c): this chunk's record buffer and base-slot node
   *  (used by a hull-refine twin and the frame-hash seam). With a shared
   *  material the buffer is the material's, and the node's z is the slot. */
  records: CrowdRecords;
  instCfg: ReturnType<typeof uniform>;
  /** Reuses this mesh/render-object slot for a newly spawned chunk. */
  reset(chunk: Chunk, prims: Primitive[], tornAt?: Vec3[], bones?: Primitive[], template?: MarchUniforms): void;
  update(chunk: Chunk): void;
  /** Hand-posed pieces (the head damage model's dangling eye): replace the local prims' endpoints (chunk-local, the same count and order as reset()'s prims) before the next update(). An entry's optional `scale` replaces that prim's scale (the radius row is packed once, at reset(); the scale row is rewritten every update(), so a uniform scale is how a piece's prim grows). Radii, colours and the reset() extent are unchanged. */
  morph(ends: ReadonlyArray<{ a: Vec3; b: Vec3; scale?: Vec3 }>): void;
  /** Re-write this view's record slot from its uniforms now (update() does it too). The game
   *  calls it after writing the view's light picks (bodyLights, shared light list Task 12),
   *  which happens after update() in the frame. */
  syncRecord(): void;
  /** Bone tubes: flip the packBones layout (pack.ts PackOpts.packBones).
   *  Re-packs immediately from the last reset() args. */
  setPackBones(on: boolean): void;
  /** Whether this view's marched field currently carries its bone rows
   *  (the setPackBones state). The bone-tube feed reads it: a chunk that packs
   *  its own bones needs no tube while its field is drawn elsewhere (the gib
   *  motion-blur layer). */
  packsBones(): boolean;
  /** Bone-cluster cull (packBoneClusters). A chunk stays on the FLAT bone
   *  fold: it is one cluster whose bones re-transform every frame, so a
   *  baked bone-cluster sphere would go stale — and the chunk's own cluster
   *  sphere already culls it as a unit. This seam exists so __sdfGame's
   *  setBoneCull can address every view uniformly; it does not change a
   *  chunk. See the body view's setBoneCull. */
  setBoneCull(on: boolean): void;
  /** Same story as setBoneCull — a chunk never leaves the flat fold. */
  setBoneCullMode(mode: 'off' | 'cluster' | 'segment'): void;
  /** Everything the settled-chunk BAKE needs (close-up task 5): the
   *  CURRENT world-space field inputs of this view — flesh prims, bone
   *  prims, torn ends with their girth radii — plus the transform and the
   *  look values the albedo bake reads. Computed from the same local
   *  arrays `apply()` writes rows from, so the bake cannot disagree with
   *  what the march was drawing (the hull spike's extraction-order bug,
   *  fixed at the source: the bake reads the view's own state). */
  bakeData(): ChunkGpuBakeData;
  /** This frame's bone prims in WORLD space with the chunk's rotation + squash
   *  applied — what the bone instancer draws (bone-tubes spec §7). */
  posedBones(): Primitive[];
  dispose(): void;
}

/** The settled-chunk bake input set (close-up task 5), as produced by
 *  ChunkGpuView.bakeData. World-space field inputs + the transform/look the
 *  albedo bake reads. Structurally the ChunkBakeData baked-chunks.ts
 *  consumes; declared here so the view's contract carries it. */
export interface ChunkGpuBakeData {
  flesh: Primitive[];
  bones: Primitive[];
  torn: { at: Vec3; radius: number }[];
  carveK: number;
  centre: Vec3;
  extent: number;
  quat: import('../../gib-chunks').Chunk['quat'];
  look: import('../baked-chunks').ChunkBakeData['look'];
  surface: NonNullable<import('../baked-chunks').ChunkBakeData['surface']>;
  gore: number;
  /** Present only on a head chunk that wears the face projection; the bake
   *  uses it to keep the gore off the face. */
  face?: import('../../chunk-bake-field').BakeFaceFrame;
}

/** A marched gib chunk view's fresnel strength (surfCfg.z): none (owner, 2026-09-27: "remove the
 *  fresnel effect that creates the pale outline around them as it shimmers and looks
 *  distracting"). Bodies, crowds and bones keep theirs. */
export const CHUNK_FRESNEL = 0;

/**
 * A detached blob, raymarched in its own small proxy box.
 *
 * The chunk's primitives are packed as a ONE-CLUSTER body into the chunk's own
 * data texture. The mesh transform only moves the proxy box — the shader
 * marches in WORLD space and the packed prims ARE the field — so the endpoints
 * are re-packed in world space on every update(); moving the mesh alone would
 * fly the box off while the limb stayed frozen in body space. Same hazard
 * translateBody() exists for, and it has bitten this project twice.
 *
 * `template` is the body's live uniform set at the moment of the cut, so the
 * chunk shades like the flesh it came from — one deliberate exception: the
 * gore mask below (lodCfg.w = 1) repaints it as torn meat. Its VALUES are
 * copied, not the nodes: sharing the nodes would let a chunk's wound count
 * scribble over the body's.
 */
export function createChunkGpuView(
  chunk: Chunk,
  prims: Primitive[],
  template: MarchUniforms,
  /** World positions where this limb was attached — become torn ends. */
  tornAt?: Vec3[],
  /** Shared volume-slot texture (X1.26); omitted, a private fallback is
   *  created and disposed with the chunk. */
  volumeTex?: THREE.Texture,
  /** One NodeMaterial shared by every live chunk. Omit for isolated tests or
   * callers that intentionally retain the old privately-owned lifecycle. */
  sharedMaterial?: SharedChunkGpuMaterial,
  /** The severed limb's BONE prims (gore r3 refinement 6). Omitted, the chunk
   *  is bone-free — which is what shipped, and why a torn-off forearm was
   *  solid meat. */
  bones?: Primitive[],
  /** Hybrid deferred M2 (task 2), trailing: output mode + shadow receiver.
   *  With a `sharedMaterial` given, the material's mode wins (one graph per
   *  output mode — the shared material must be built with the SAME options);
   *  this option then only governs the privately-owned-material path. */
  options?: SurfaceOutputOptions,
): ChunkGpuView {
  // Chunks stay BASE_PRIM_STRIDE wide: a chunk is one limb cluster (at most
  // MAX_CLUSTER_PRIMS flesh) plus that limb's bones; reset() checks it.
  const { tex: dataTex, texels, writeRow, stride } = createDataTexture();
  const u = defaultUniforms(template.faceTex.value);
  // A GIB: lightListCfg.y = 1 drops the list's back rims (light-list.wgsl.ts; owner 2026-09-27,
  // no edge rim on gibs). The game writes only .x (the list switch) on a chunk view.
  u.lightListCfg.value.y = 1;
  const ownsVolume = !volumeTex;
  const volTex = volumeTex ?? createFallbackHandVolumeTexture();

  const ownsMaterial = !sharedMaterial;
  // Crowd stage a (task 7c): chunks share ONE record buffer (the shared
  // material binds a single `inst` node, so it cannot carry per-chunk
  // buffers). Each view owns a distinct slot. An isolated view (no shared
  // material, e.g. tests) owns a private one-slot buffer at slot 0.
  const ownRecords = sharedMaterial ? null : createCrowdRecords(1);
  let slot = 0;
  if (sharedMaterial) {
    slot = sharedMaterial.allocSlot();
    if (slot < 0) throw new Error(`shared chunk material is full (${sharedMaterial.records.capacity} slots)`);
  }
  const records = sharedMaterial ? sharedMaterial.records : ownRecords!;
  // The chunk binds its OWN single-band data texture per draw, so its record
  // points at band 0 (NOT slot * DATA_ROWS); the slot indexes the record.
  // instCfg.z = the base record slot, read by MAP_BODY. In the shared case the
  // material's per-draw bound node carries this vector; an isolated view binds
  // its own uniform node.
  const instCfg = new THREE.Vector4(1, 0, slot, 0);
  const ownInstCfgNode = uniform(instCfg.clone());
  const material = sharedMaterial?.material ?? createMarchMaterial(
    dataTex, volTex, u,
    undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, options?.output ?? 'lit', options?.shadowReceiver,
    undefined, undefined, undefined, undefined, undefined, undefined,
    { inst: records.node, instCfg: ownInstCfgNode },
  );
  // A unit proxy lets reset() resize this exact mesh with scale instead of
  // replacing its geometry. Object identity is what bounds Three's
  // RenderObject cache when the lab recycles its oldest 40 chunk slots.
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material);
  mesh.userData[CHUNK_MATERIAL_STATE] = {
    dataTexture: dataTex,
    volumeTexture: volTex,
    uniforms: u,
    slot,
    records,
    instCfg,
  } satisfies ChunkMaterialState;
  // FRUSTUM CULLING WAS TRIED HERE AND MEASURED TO BUY NOTHING (2026-09-11).
  // The box IS the bound, so Three's test is exact and it was frame-hash
  // verified — but it is not worth the risk: measured with 64 pieces in the
  // arena, 55 of them OUT of frame, culling the off-screen ones saved a median
  // of -0.3 ms (spread +-2), because a piece whose proxy box is off-screen has
  // its fragments clipped anyway and cost only a draw call. The piece cost is
  // per piece IN FRAME, and no cull can touch that. See the dev-note.
  //
  // `Proxy IS the bound; don't double-cull` — the shader's per-pixel box reject
  // is the only cull this path needs.
  mesh.frustumCulled = false;

  /** Crowd stage a (task 7c): push the chunk's per-instance uniforms into its
   *  record slot at BAND 0 (the chunk's data texture is single-band and bound
   *  per draw). Called once per frame from apply(), and at the end of reset()
   *  after bodyHalf is written. */
  function syncChunkRecord(): void {
    writeViewRecord(records, slot, u, mesh.position, 0, current.slice && worldSlice(current, current.slice));
    records.flush();
  }

  let local: Primitive[] = [];
  /** The severed limb's BONE prims, recentred like `local` (gore r3
   *  refinement 6). Chunks shipped bone-free — the safe default of the
   *  separate-array design — so a torn-off forearm was solid meat. */
  let localBones: Primitive[] = [];
  /** The chunk state the view last received in update()/reset() — posedBones
   *  poses against it. */
  let current: Chunk = chunk;
  /** Bone tubes: FALSE once the instanced-tube renderer owns the bones —
   *  reset() packs ORGANS only and update() skips the bone rows. */
  let packBones = true;
  /** The last reset() args, so setPackBones can re-pack without the caller
   *  re-supplying them. */
  let lastReset: { c: Chunk; prims: Primitive[]; tornAt?: Vec3[]; bones?: Primitive[] } | undefined;
  let extent = 0;
  let tornLocals: Vec3[] = [];
  let tornRadii: number[] = [];
  let packed!: ReturnType<typeof packBody>;
  let proxySize = 1;
  let faceCentreLocal: Vec3 = [0, 0, 0];
  let faceRestQuat: Quat = [0, 0, 0, 1];
  let faceRestAxes: Vec3 = [1, 1, 1];
  /** A MORPHED piece's tight chunk-local AABB of its current prims (morph() sets it, reset() clears it).
   *  With it, update() fits the proxy box and the cluster sphere to the bent piece instead of reset()'s
   *  rotation-proof cube around the origin: the dangling eye's origin is its socket, so that cube was
   *  0.57 m wide, straddled the whole face, and every pixel of it marched the (mostly empty) field. */
  let morphBox: { min: Vec3; max: Vec3 } | null = null;

  function copyTemplateLook() {
    // NOT the body normal map: a chunk packs a SUBSET of the body's prims, so the template's torso prim range
    // would point at the wrong prims. A gib keeps bodyNormCfg.x = 0 and its flat default texture.
    u.faceTex.value = template.faceTex.value;
    u.baseColor.value.copy(template.baseColor.value);
    u.deepColor.value.copy(template.deepColor.value);
    u.charColor.value.copy(template.charColor.value);
    u.lightDir.value.copy(template.lightDir.value);
    u.keyColor.value.copy(template.keyColor.value);
    u.lightCfg.value.copy(template.lightCfg.value);
    u.spotPos.value.copy(template.spotPos.value);
    u.spotAxis.value.copy(template.spotAxis.value);
    u.spotCfg.value.copy(template.spotCfg.value);
    u.spotColor.value.copy(template.spotColor.value);
    u.spotCfg2.value.copy(template.spotCfg2.value);
    // Chunks must light like the body they came off. Miss this and gibs
    // carry the old flat fill while the torso takes the room's colour.
    u.bounceCfg.value.copy(template.bounceCfg.value);
    u.boxMin.value.copy(template.boxMin.value);
    u.boxMax.value.copy(template.boxMax.value);
    u.wallNegX.value.copy(template.wallNegX.value);
    u.wallPosX.value.copy(template.wallPosX.value);
    u.wallNegY.value.copy(template.wallNegY.value);
    u.wallPosY.value.copy(template.wallPosY.value);
    u.wallNegZ.value.copy(template.wallNegZ.value);
    u.wallPosZ.value.copy(template.wallPosZ.value);
    u.surfCfg.value.copy(template.surfCfg.value);
    // NO FRESNEL ON GIBS (owner, 2026-09-27: "remove the fresnel effect that creates the pale
    // outline around them as it shimmers and looks distracting"). surfCfg.z is the march's fresnel
    // strength (light.wgsl.ts fres); the origin body keeps its own.
    u.surfCfg.value.z = CHUNK_FRESNEL;
    u.surfCfg2.value.copy(template.surfCfg2.value);
    u.surfCfg3.value.copy(template.surfCfg3.value);
    u.meatCfg.value.copy(template.meatCfg.value);
    u.mottleColor.value.copy(template.mottleColor.value);
    u.fatColor.value.copy(template.fatColor.value);
    u.boneColor.value.copy(template.boneColor.value);
    u.organColor.value.copy(template.organColor.value);
    u.organAmp.value = template.organAmp.value;
    u.visceraColor.value.copy(template.visceraColor.value);
    u.visceraDepth.value = template.visceraDepth.value;
    u.marchCfg.value.copy(template.marchCfg.value);
    u.woundCfg.value.copy(template.woundCfg.value);
    u.woundCfg2.value.copy(template.woundCfg2.value);
    u.woundShadowCfg.value.copy(template.woundShadowCfg.value);
    u.perfCfg.value.copy(template.perfCfg.value);
    u.normalGradientCfg.value.copy(template.normalGradientCfg.value);
    u.bodyHalf.value.copy(template.bodyHalf.value);
    u.faceCfg.value.copy(template.faceCfg.value);
    u.faceCfg2.value.copy(template.faceCfg2.value);
    u.faceGlowRedOnly.value = template.faceGlowRedOnly.value;
    u.faceEyeMask.value.copy(template.faceEyeMask.value);
    u.faceCfg3.value.copy(template.faceCfg3.value);
    u.lodCfg.value.copy(template.lodCfg.value);
    u.faceProj.value.copy(template.faceProj.value);
    u.headQuat.value.copy(template.headQuat.value);
    u.faceAtlas.value.copy(template.faceAtlas.value);
    u.faceGlowColor.value.copy(template.faceGlowColor.value);
  }

  /**
   * Transform a bent prim's Bezier control point by the chunk's own transform.
   *
   * WITHOUT THIS A BENT BAR STRAIGHTENS AS THE CHUNK TURNS. `apply` rewrites
   * primA/primB into world space every frame, but ROW_PRIM_BEND was written
   * ONCE by `reset` in local space and never again — so the endpoints rotated
   * with the chunk while the control point stayed where the chunk was born.
   * On the melt's released ribcage that is the whole defect the owner saw: the
   * ribs are two BENT bars per hoop, and a hoop whose control point no longer
   * matches its endpoints collapses into a straight rod. Twelve of those is
   * "a linear bundle of sticks" rather than a ribcage.
   *
   * The row stores the ABSOLUTE control point (pack.ts), so this is exactly
   * the transform the endpoints get — not a displacement that needs rotating.
   * `posedBones()` already knew this and did it for its own read path; the
   * render path simply never got the same treatment.
   *
   * Prims with no bend are left alone: their row carries a BOX's corner
   * rounding in .w, which this must not clobber.
   */
  function writeBend(p: Primitive, o: number, sx: number, sy: number, sz: number): void {
    if (p.bend === undefined) return;
    packed.primBend.set(
      [...chunkPoint(current, bendCtrl(p.a, p.b, p.bend), sx, sy, sz), 0], o);
  }

  /** Writes the local prims into the world-space data rows for state `c`. */
  function apply(c: Chunk): { sx: number; sy: number; sz: number } {
    current = c;
    const { sx, sy, sz } = squashFactors(c);
    local.forEach((p, i) => {
      const o = i * PRIM_STRIDE;
      packed.primA.set(chunkPoint(c, p.a, sx, sy, sz), o);
      packed.primB.set(chunkPoint(c, p.b, sx, sy, sz), o);
      // Squash multiplies the world-axis ellipsoid scale. Approximation: the
      // authored per-axis scale does not rotate with the chunk (the yaw-only
      // version had the same limitation) — limb prims are near-uniform so this
      // never shows.
      packed.primScale.set([p.scale[0] * sx, p.scale[1] * sy, p.scale[2] * sz,
        p.op === 'sub' ? 1 : 0], o);
      if (c.slice) packed.primQuat.set(p.orient ? qMul(c.quat, p.orient) : c.quat, o);
      writeBend(p, o, sx, sy, sz);
    });
    if (c.slice) writeRow(ROW_PRIM_QUAT, packed.primQuat, stride);
    // Bones ride the same squash and transform, written at the rows packBody
    // put them on — AFTER the flesh. Missing this would leave them in local
    // space while the meat moved, so a thrown forearm would trail its own
    // bone across the room. W_BONE is re-asserted here rather than copied
    // from packBody's row, because this loop overwrites primScale wholesale.
    // Bone tubes: with packBones OFF, op 'bone' rows are skipped exactly as
    // packBody skipped them — organs still rewritten — and a running row
    // counter keeps the surviving rows compacted onto packBody's indices.
    let boneRow = 0;
    localBones.forEach((p) => {
      if (!packBones && p.op === 'bone') return;
      const o = (local.length + boneRow) * PRIM_STRIDE;
      boneRow++;
      packed.primA.set(chunkPoint(c, p.a, sx, sy, sz), o);
      packed.primB.set(chunkPoint(c, p.b, sx, sy, sz), o);
      packed.primScale.set(
        [p.scale[0] * sx, p.scale[1] * sy, p.scale[2] * sz,
        p.op === 'organ' ? W_ORGAN : W_BONE], o);
      writeBend(p, o, sx, sy, sz);
    });
    packed.clusterBounds.set([c.pos[0], c.pos[1], c.pos[2], extent * Math.max(sx, sy, sz)], 0);
    // The chunk's one bound group IS its cluster (singleGroup above): same
    // sphere, rewritten from the chunk's position every frame.
    packed.groupBounds.set([c.pos[0], c.pos[1], c.pos[2], extent * Math.max(sx, sy, sz)], 0);

    writeRow(ROW_PRIM_A, packed.primA, stride);
    writeRow(ROW_PRIM_B, packed.primB, stride);
    writeRow(ROW_PRIM_SCALE, packed.primScale, stride);
    writeRow(ROW_PRIM_BEND, packed.primBend, stride);
    writeRow(ROW_CLUSTER_BOUNDS, packed.clusterBounds, 1);
    writeRow(ROW_GROUP_BOUNDS, packed.groupBounds, 1);

    if (tornLocals.length > 0) {
      // Torn ends ride the same rotate-then-squash transform as the prims, so
      // they stay welded to the stumps as the piece tumbles.
      const ats = tornLocals.map(t => chunkPoint(c, t, sx, sy, sz));
      u.woundCfg.value.x = writeWounds(
        texels, ats, tornRadii, ats.map(() => 1), ats.map(() => 0), undefined, undefined, { stride });
    } else {
      u.woundCfg.value.x = 0;
    }

    if (u.faceCfg.value.x > 0.5) {
      u.headCentre.value.set(...chunkPoint(c, faceCentreLocal, sx, sy, sz));
      u.headQuat.value.set(...qMul(c.quat, faceRestQuat));
      u.headAxes.value.set(faceRestAxes[0] * sx, faceRestAxes[1] * sy, faceRestAxes[2] * sz);
    }

    // Noise anchor: the chunk's gore mottle rides the CHUNK, not the world.
    // Overwrites the body root shift the template copy brought over — a
    // severed limb tumbling away keeps its own mottle glued to its flesh
    // (translation only; tumble rotation still slides it, same as the body's
    // minimum fix).
    u.faceCfg3.value.z = c.pos[0];
    u.faceCfg3.value.w = c.pos[2];

    dataTex.needsUpdate = true;
    return { sx, sy, sz };
  }

  function reset(
    c: Chunk, nextPrims: Primitive[], nextTornAt?: Vec3[], nextBones?: Primitive[], nextTemplate?: MarchUniforms,
  ) {
    if (nextTemplate) template = nextTemplate;
    lastReset = { c, prims: nextPrims, tornAt: nextTornAt, bones: nextBones };
    copyTemplateLook();

    // c.pos is the cluster centre at sever time, so this recentres the
    // severed limb's rest-space primitives around the chunk's own origin.
    local = nextPrims.map(p => ({
      ...p,
      cluster: 0,
      a: vsub(p.a, c.pos),
      b: vsub(p.b, c.pos),
    }));
    // Bones recentre on the SAME origin as the flesh, so the stub stays where
    // the limb's own geometry put it. Cluster 0 because a chunk is one cluster.
    localBones = (nextBones ?? []).map(p => ({
      ...p,
      cluster: 0,
      a: vsub(p.a, c.pos),
      b: vsub(p.b, c.pos),
    }));
    // Extent sizes the proxy box AND the cluster sphere. A BONE-ONLY chunk
    // (the melt's released skeleton groups) has no flesh to measure — take
    // the bones, or the box comes out 5 cm and culls the very bones it
    // exists to show.
    extent = chunkExtent(nextPrims.length > 0 ? nextPrims : (nextBones ?? []), c.pos);
    tornLocals = (nextTornAt ?? []).map(t => vsub(t, c.pos));
    // Girth at the tear, not the length-dominated proxy extent (X1.16).
    tornRadii = tornLocals.map(t => tornEndRadius(local, t));

    if (local.length + localBones.length > stride) {
      throw new Error(`[chunk] ${local.length} flesh + ${localBones.length} bone prims exceed the chunk's ${stride}-wide data texture`);
    }
    packed = packBody({
      prims: local,
      clusters: [{
        id: 0, limb: c.limb, start: 0, count: local.length,
        center: [0, 0, 0], radius: extent, alive: true,
      }],
      bones: new Map(), bonePrims: localBones,
    }, undefined, { singleGroup: true, packBones });

    // A sliced torso can start upright and turn onto its side. Keep the oriented fold even at identity
    // so the face and chest ellipsoids rotate with the bones. Preserve the group's fractional owner.
    if (c.slice) {
      packed.clusterRange[3] = packed.clusterRange[3]! | 1;
      if (!(packed.groupRange[3]! & 1)) packed.groupRange[3] = packed.groupRange[3]! + 1;
    }
    // Full-width copies intentionally zero any rows left by the previous
    // occupant of this slot.
    writeRow(ROW_PRIM_A, packed.primA, stride);
    writeRow(ROW_PRIM_B, packed.primB, stride);
    writeRow(ROW_PRIM_SCALE, packed.primScale, stride);
    writeRow(ROW_PRIM_QUAT, packed.primQuat, stride);
    writeRow(ROW_REST_A, packed.restA, stride);
    writeRow(ROW_REST_B, packed.restB, stride);
    writeRow(ROW_PRIM_SHAPE, packed.primShape, stride);
    writeRow(ROW_PRIM_BEND, packed.primBend, stride);
    writeRow(ROW_PRIM_COLOR, packed.primColor, stride);
    writeRow(ROW_PRIM_SHELL, packed.primShell, stride);
    writeRow(ROW_PRIM_WARP, packed.primWarp, stride);
    writeRow(ROW_PRIM_STRAND, packed.primStrand, stride);
    writeRow(ROW_PRIM_CLIP, packed.primClip, stride);
    writeRow(ROW_CLUSTER_RANGE, packed.clusterRange, 1);
    writeRow(ROW_GROUP_RANGE, packed.groupRange, stride);
    writeRow(ROW_CLUSTER_GROUPS, packed.clusterGroups, 1);

    u.counts.value.set(packed.primCount, 1, packed.carveCount, packed.maxBlendK);
    // counts2.y is the BARE-BONES bypass: a bone-only chunk (the melt's
    // released skeleton groups) has no wound to be near, and the nearWound
    // gate would march an empty field — the chunk would be invisible.
    // w is the per-ray wound list gate (march.wgsl.ts counts2.w), preserved
    // across uploads like z above.
    u.counts2.value.set(packed.boneCount, nextPrims.length === 0 ? 1 : 0, u.counts2.value.z, u.counts2.value.w);
    if (!c.slice) u.marchCfg.value.x = 48; // ordinary chunks are small
    else u.marchCfg.value.x = Math.max(96, u.marchCfg.value.x);
    // Torn-meat gore mask — for FLESH chunks. A bone-only chunk (the melt's
    // released skeleton groups) is not torn meat; the mask would paint bare
    // bone red and the puddle's pale bits would read as more goo.
    u.lodCfg.value.w = !c.slice && nextPrims.length > 0 ? 1 : 0;
    // Preserve the source projection/mode; a spherical extent is not the
    // skull's authored projection frame. The frame tumbles with its piece.
    u.faceCfg.value.x = c.limb === 'head' && nextPrims.length > 0 ? template.faceCfg.value.x : 0;
    faceCentreLocal = vsub(template.headCentre.value.toArray() as Vec3, c.pos);
    faceRestQuat = template.headQuat.value.toArray() as Quat;
    faceRestAxes = template.headAxes.value.toArray() as Vec3;
    proxySize = extent * 2 * 1.4 + packed.maxBlendK * 4 + 0.05;
    morphBox = null;

    const { sx, sy, sz } = apply(c);
    mesh.position.set(c.pos[0], c.pos[1], c.pos[2]);
    // No mesh rotation: this box covers every orientation of the rotated
    // field, while squash remains in world axes.
    mesh.scale.set(proxySize * sx, proxySize * sy, proxySize * sz);
    u.bodyHalf.value.set(proxySize * sx / 2, proxySize * sy / 2, proxySize * sz / 2);
    syncChunkRecord();
  }

  reset(chunk, prims, tornAt, bones);

  return {
    object: mesh,
    uniforms: u,
    volumeTexture: volTex,
    dataTexture: dataTex,
    records,
    instCfg: ownInstCfgNode,
    reset,
    setPackBones(on: boolean) {
      if (on === packBones) return;
      packBones = on;
      // Re-pack from the stored reset() args so counts2.x and the packed
      // rows flip NOW, not on the next sever.
      if (lastReset) reset(lastReset.c, lastReset.prims, lastReset.tornAt, lastReset.bones);
    },
    packsBones() { return packBones; },
    // Chunks stay on the FLAT bone fold — see ChunkGpuView.setBoneCull.
    setBoneCull() {},
    setBoneCullMode() {},
    bakeData() {
      const c = current;
      const { sx, sy, sz } = squashFactors(c);
      // A prim's bend displacement is MID-RELATIVE (types.ts), so its world
      // transform is rotate-then-scale with NO translate — exactly
      // chunkPoint's map minus the pos term. At settle the predicate has
      // squash = 0, so this is a pure rotation either way.
      const xfVec = (v: Vec3): Vec3 => {
        const r = qRotate(c.quat, v);
        return [r[0] * sx, r[1] * sy, r[2] * sz];
      };
      const xf = (p: Primitive): Primitive => ({
        ...p,
        cluster: 0,
        ...(c.slice ? { orient: p.orient ? qMul(c.quat, p.orient) : c.quat } : {}),
        a: chunkPoint(c, p.a, sx, sy, sz),
        b: chunkPoint(c, p.b, sx, sy, sz),
        bend: p.bend === undefined ? undefined : xfVec(p.bend),
      });
      const col = (u2: { value: THREE.Color }): Vec3 =>
        [u2.value.r, u2.value.g, u2.value.b];
      return {
        // Keep the cap carves: dropping them turns cut meat back into rounded limbs.
        flesh: local.map(xf),
        bones: localBones.map(xf),
        torn: tornLocals.map((t, i) => ({
          at: chunkPoint(c, t, sx, sy, sz),
          radius: tornRadii[i]!,
        })),
        carveK: u.woundCfg.value.y,
        centre: [c.pos[0], c.pos[1], c.pos[2]],
        extent,
        quat: c.quat,
        look: {
          baseColor: col(u.baseColor),
          deepColor: col(u.deepColor),
          fatColor: col(u.fatColor),
          mottleColor: col(u.mottleColor),
          organColor: col(u.organColor),
          boneColor: col(u.boneColor),
          visceraColor: col(u.visceraColor),
          woundDepthAmp: u.surfCfg3.value.x,
          fatDepth: u.surfCfg3.value.y,
          muscleDepth: u.surfCfg3.value.z,
          visceraAmp: u.surfCfg3.value.w,
          visceraDepth: u.visceraDepth.value,
          mottleAmp: u.surfCfg2.value.z,
          mottleScale: u.surfCfg2.value.w,
          organAmp: u.organAmp.value,
          goreStrength: u.lodCfg.value.w,
        },
        surface: { legacyGamma: u.lodCfg.value.y, wetness: u.surfCfg2.value.x,
          roughness: u.surfCfg.value.y, specIntensity: u.surfCfg.value.x, noiseAmp: u.marchCfg.value.z, fresnel: u.surfCfg.value.z },
        gore: u.lodCfg.value.w,
        // The head's face frame, in the same world values the march reads. The
        // bake attenuates its gore by this coverage so a settled head keeps its
        // face (task 2); non-head chunks and face-off views omit it.
        face: u.faceCfg.value.x > 0.5
          ? {
            centre: u.headCentre.value.toArray() as Vec3,
            quat: u.headQuat.value.toArray() as Quat,
            axes: u.headAxes.value.toArray() as Vec3,
            forward: u.faceCfg.value.z,
            reach: 1 + 0.5 * (Math.abs(u.faceCfg.value.x - 2) < 0.5 ? 1 : 0),
          }
          : undefined,
      };
    },
    posedBones(): Primitive[] {
      const { sx, sy, sz } = squashFactors(current);
      return localBones.filter(p => p.op === 'bone').map(p => ({
        ...p,
        a: chunkPoint(current, p.a, sx, sy, sz),
        b: chunkPoint(current, p.b, sx, sy, sz),
        scale: [p.scale[0] * sx, p.scale[1] * sy, p.scale[2] * sz] as Vec3,
        // bend rides the endpoints: recompute its control displacement in world
        bend: p.bend ? vsub(chunkPoint(current, bendCtrl(p.a, p.b, p.bend), sx, sy, sz),
          bendCtrl(chunkPoint(current, p.a, sx, sy, sz), chunkPoint(current, p.b, sx, sy, sz))) : undefined,
      }));
    },
    morph(ends) {
      // Chunk-local endpoints; apply() (next update()) rewrites the world rows
      // from `local`, so this costs no re-pack. `extent` stays the reset() one.
      ends.forEach((e, i) => { const p = local[i]; if (p) local[i] = e.scale ? { ...p, a: e.a, b: e.b, scale: e.scale } : { ...p, a: e.a, b: e.b }; });
      // The tight local AABB of the bent piece (flesh and bones), padded like proxySize: the blend reach
      // plus a margin.
      const pad = packed.maxBlendK * 2 + 0.01;
      const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      for (const p of [...local, ...localBones]) {
        if (p.op === 'sub') continue;
        // The prim's own reach (radius x scale, box/strand/shell): chunkExtent of it collapsed to a point.
        const r = chunkExtent([{ ...p, b: p.a, bend: undefined }], p.a) + pad;
        const ends = p.bend === undefined ? [p.a, p.b] : [p.a, p.b, bendCtrl(p.a, p.b, p.bend)];
        for (const e of ends) for (let k = 0; k < 3; k++) {
          min[k] = Math.min(min[k]!, e[k]! - r); max[k] = Math.max(max[k]!, e[k]! + r);
        }
      }
      morphBox = Number.isFinite(min[0]) ? { min: min as unknown as Vec3, max: max as unknown as Vec3 } : null;
    },
    update(c: Chunk) {
      const { sx, sy, sz } = apply(c);
      if (morphBox) {
        // The box's 8 corners through the chunk transform → the world AABB. Mesh position and bodyHalf
        // ARE the march's box (writeViewRecord's bodyCentre/bodyHalf); the prims are world-space rows.
        const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < 8; i++) {
          const w = chunkPoint(c, [
            (i & 1 ? morphBox.max : morphBox.min)[0], (i & 2 ? morphBox.max : morphBox.min)[1],
            (i & 4 ? morphBox.max : morphBox.min)[2]] as Vec3, sx, sy, sz);
          for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k]!, w[k]!); hi[k] = Math.max(hi[k]!, w[k]!); }
        }
        const ctr = [(lo[0]! + hi[0]!) / 2, (lo[1]! + hi[1]!) / 2, (lo[2]! + hi[2]!) / 2] as const;
        const size = [hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!] as const;
        mesh.position.set(ctr[0], ctr[1], ctr[2]);
        mesh.scale.set(size[0], size[1], size[2]);
        u.bodyHalf.value.set(size[0] / 2, size[1] / 2, size[2] / 2);
        // The cluster (= its one group) sphere: around the box, not reset()'s straight-piece extent.
        const rad = Math.hypot(size[0], size[1], size[2]) / 2;
        packed.clusterBounds.set([ctr[0], ctr[1], ctr[2], rad], 0);
        packed.groupBounds.set([ctr[0], ctr[1], ctr[2], rad], 0);
        writeRow(ROW_CLUSTER_BOUNDS, packed.clusterBounds, 1);
        writeRow(ROW_GROUP_BOUNDS, packed.groupBounds, 1);
      } else {
        mesh.position.set(c.pos[0], c.pos[1], c.pos[2]);
        mesh.scale.set(proxySize * sx, proxySize * sy, proxySize * sz);
        u.bodyHalf.value.set(proxySize * sx / 2, proxySize * sy / 2, proxySize * sz / 2);
      }
      syncChunkRecord();
    },
    syncRecord: syncChunkRecord,
    dispose() {
      mesh.geometry.dispose();
      if (ownsMaterial) material.dispose();
      dataTex.dispose();
      if (ownsVolume) volTex.dispose();
      // Crowd stage a (task 7c): return the shared record slot to the pool.
      sharedMaterial?.freeSlot(slot);
      delete mesh.userData[CHUNK_MATERIAL_STATE];
    },
  };
}
