// src/lab/sdf-zombie/webgpu/zombie-gpu.ts
//
// The WebGPU view of the body: packs primitives into a float data texture and
// drives the WGSL march.
//
// The pure modules (build-body, pack, clusters, validate, face, damage, sever,
// gib-chunks) are shared with the WebGL path UNCHANGED. That is the point of
// the migration being lab-scoped — only the rendering tail differs, so a bug in
// the field maths cannot diverge between the two paths.

import { LIVE_WOUNDED_LEAN } from './march/wound-work.wgsl';
import { LIVE_FLESH } from './march/flesh-net-flag';
import { graphicsSettings, type FleshPreset } from './game-graphics';
import { CROWN_MODE, crownReachK } from './march/crown-flag';
import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { stepClothSway } from '../cloth-sway';
import {
  wgslFn, positionWorld, cameraPosition, vec4, uniform, texture, texture3D, float,
  cameraProjectionMatrix, cameraViewMatrix, cameraNear, cameraFar, modelWorldMatrix, normalize, sub, mul, add, screenUV,
  cameraProjectionMatrixInverse, cameraWorldMatrix,
  storage, attribute, positionGeometry, vec3, mix, Fn, If, Discard, positionLocal, select,
} from 'three/tsl';
import type { BuildResult } from '../build-body';
import {
  REGION_MARGIN, SPLIT_REOPEN_FRAC, splitBound, splitDrawDistance, splitFrame, splitHoldBall, splitNearReach,
  type SplitWarp,
} from '../head-split';
import { SPLIT_BOUND, boundsSplit, splitAblate } from './split-ablate';
import { packBody, PRIM_STRIDE, W_BONE, W_ORGAN } from '../pack';
import { MAX_PRIMS, MAX_CLUSTERS, BONE_SEG_MAX, BASE_PRIM_STRIDE, bodyPrimStride } from '../validate';
import { MAX_WOUNDS } from '../damage';
import { WOUND_VOL, WV_MAX_ENTRIES, WV_TABLE_COL } from './march/wound-volume-flag';
import { WOUND_GRID, WOUND_GRID_SLACK } from './march/wound-grid-flag';
import { woundGridFresh, woundGridKey, writeWoundGrid, type WoundGridKey, type WoundGridStats } from '../wound-grid';
import { woundVolumeAtlas } from './wound-volume-store';
import { worldSlice, type SlicePlane } from '../saw-slice';
import { chunkPoint, squashFactors, type Chunk } from '../gib-chunks';
import type { FleshMaterial, LightPreset } from '../material';
import type { Primitive, Vec3 } from '../types';
import { bendCtrl, qRotate, qMul, type Quat, sub as vsub } from '../vec';
import { chunkExtent, tornEndRadius } from '../extent';
import { TORN } from '../torn-lips';
import { createFallbackHandVolumeTexture } from './hand-volume';
import { LIST_VEC4S } from './light-list';
import {
  TILE_SIZE_PX,
} from './tile-cull';
import { meshGradientHelpers, NORMAL_GRADIENT_HELPERS, NORMAL_GRADIENT_GAME_HELPERS } from './normal-gradient.wgsl';
import { withCullSphere, type TileGroupInput } from './tile-cull';
import type { ComputeTileBinding } from './tile-bin-compute';
import {
  HELPERS, MARCH_BODY, REFINE_BODY, CONE_MARCH, DEPTH_PREPASS_MARCH, DATA_ROWS, MARCH_BURN_OUT, DETAIL_FIELD, HASH13, NOISE3, FBM,
  ROW_PRIM_A, ROW_PRIM_B, ROW_PRIM_SCALE, ROW_PRIM_QUAT, ROW_REST_A, ROW_REST_B, ROW_PRIM_SHAPE,
  ROW_PRIM_BEND, ROW_PRIM_COLOR, ROW_PRIM_SHELL, ROW_PRIM_WARP, ROW_PRIM_STRAND, ROW_PRIM_CLIP,
  ROW_CLUSTER_BOUNDS, ROW_CLUSTER_RANGE, ROW_GROUP_BOUNDS, ROW_GROUP_RANGE, ROW_CLUSTER_GROUPS,
  ROW_WOUND, ROW_WOUND_META, ROW_WOUND_CAP, ROW_WOUND_FLAGS, ROW_WOUND_CUT, ROW_PREV_A, ROW_PREV_B, ROW_PREV_QUAT,
  QUAD_TILE_EMPTY_WGSL,
} from './march.wgsl';
import { cutLipAmp, cutThreatWound, woundThreatMasks, type ThreatWound } from './wound-threat';

/** The shipped owner re-fold mode (counts2.z): 2 = the raiser gate (map-body.wgsl.ts).
 *  0 = the full re-fold it replaced; see game-seams-world.ts for the others. */
export const SHIP_REFOLD_MODE = 2;
/** The wound EXACT FIXES bit of counts2.z (map-body.wgsl.ts `exactFix`, wounds.wgsl.ts `gWoundExact`): a wound
 *  row's reach uses the sample's own depth inside the body in place of a fixed 0.25 m, and the owner re-fold is
 *  skipped where a pre-scan proves it must lose. Value-preserving by argument and by measurement. */
export const WOUND_EXACT_BIT = 8;
/** The whole shipped counts2.z: the raiser gate, + 32, the NORMAL HINT (calcNormal's taps
 *  re-fold only the limb that won at the hit; owner A/B 2026-09-22: no visible difference,
 *  -1.0 ms wounded melee), + 8, the wound EXACT FIXES (shipped 2026-10-08).
 *
 *  THE EXACT FIXES SHIPPED OFF FOR TWO WEEKS: on 2026-09-22 they measured "~0 gain" on melee bodies carrying 3 or 4
 *  wounds. On a body with 32 (two buckshot volleys) every march step folded 19 wound rows, most of them reached only
 *  through the fixed slack; with the fixes the walk folds 1.88M rows where it folded 7.79M, and the frame at 0.8 m is
 *  3 to 5 ms shorter (7 to 9 ms with a torso chop and the head split wide). The float march target is the same to
 *  the bit on every wound stage tried, colour and depth, and no `march-hash` pin moves
 *  (docs/dev-notes/2026-10-08-frame-cost). `__sdfGame.setWoundExact(false)` is the old reach. */
export const SHIP_COUNTS2_Z = SHIP_REFOLD_MODE + 32 + WOUND_EXACT_BIT;
import { marchNormalRead, marchAnchorRead, marchMotionRead } from './march-private-reads';
import { TEMPORAL_START_WGSL } from './temporal-start';
import { SPLIT_INFO_READ, splitMarchEntries } from './march/body/entry.wgsl';
import { MAP_BODY, meshShadeBody, meshSurfaceReads } from './march/map-body.wgsl';
import { APPLY_BONES, MESH_APPLY_BONES } from './march/fields/bones.wgsl';
import { SPLIT_MARCH, MARCH_COMPUTE, MARCH_DISCARD_READ, marchBodyForCompute } from './march/compute-flag';
import type { MarchStage, MarchComputeNodes } from './march-compute';
import { bareBonesFlag, createCrowdRecords, fallbackCrowdRecords, allocateSlot, MAX_CROWD_INSTANCES, type CrowdRecords } from './crowd-records';
import { createCrowdPrimAtlas, type PrimSink } from './crowd-atlas';
import { sdfSurfaceMarch, sdfSurfaceMrtNodes } from './deferred-sdf';
import { EARLYZ_BOX_EXIT_WGSL } from './earlyz/box-exit.wgsl';
import { applyConservativeDepth } from './earlyz/conservative-depth-material';
import {
  encodeSurfaceClass, SURFACE_CLASS_FLESH,
  type ShadowReceiver, type SurfaceOutputOptions,
} from './deferred-surface';

export interface ZombieGpuView {
  object: THREE.Object3D;
  /** The coarse cone-march twin, rendered into the pre-pass targets. */
  coneObject: THREE.Object3D;
  /** The quarter-res depth-prepass twin (close-up task 3) — same proxy
   *  geometry, distance-writing material, rendered into the layer's
   *  depthPre target only when the caller passes opts.depthPre. Present but
   *  never rendered when omitted, so callers may add it to the scene
   *  unconditionally. */
  depthPreObject?: THREE.Object3D;
  /** Run 5: the output-res refine twin — same proxy geometry, the refineBody entry,
   *  rendered into the layer's output-res target only when opts.refine is passed. */
  refineObject?: THREE.Mesh;
  /** Live uniforms — the WebGPU stand-in for `ShaderMaterial.uniforms`. */
  uniforms: MarchUniforms;
  /** Run 5b: which lighting tail the refine twin runs ('slim' by default). */
  readonly refineTail: RefineTail;
  /** Run 5b: rebuilds the refine twin's material on the other tail (A/B bench).
   *  No-op without a refine twin. */
  setRefineTail(tail: RefineTail): void;
  /** The 3D texture bound to the march's volume slot (X1.26). The shared
   *  1-cubed fallback while the volume branch stays disabled; a view that
   *  created its own fallback disposes it in dispose(). */
  volumeTexture: THREE.Texture;
  /** The packed prim DataTexture this view uploads to — the hull extraction
   *  kernel reads the same texture the march does. */
  dataTexture: THREE.Texture;
  /**
   * Re-upload after the body changes (sever, override edit, rig step).
   * `rest` is the same body in its authored rest pose (motion-polish task 6 —
   * the rest-space noise anchor); omitted, the posed prims double as rest,
   * which is right for never-rigged bodies.
   */
  update(body: BuildResult, rest?: BuildResult): void;
  /** Uploads wounds already transformed to world space by the caller.
   *  splay/offsetScales are the per-wound rim multipliers (WOUND_PROFILES); for a cut wound
   *  (see `cuts`) the offsetScales entry is its sag, not a rim scale;
   *  omitted, they default to 1 — chunk torn ends pass nothing and get 1s.
   *  caps are the per-wound depth-slab (inward normal + max depth); omitted
   *  = uncapped spheres (the lab — its look is pinned; old wounds). */
  setWounds(worldPositions: Vec3[], radii: number[], types: number[], ages: number[],
    splayScales?: number[], offsetScales?: number[],
    caps?: readonly ({ n: Vec3; depth: number } | null)[],
    owners?: readonly ({ cluster: number; start: number; count: number } | null)[],
    /** Per-wound CLOTH BULLET HOLE flags (damage.ts clothifyWound 'hole'):
     *  ROW_WOUND_FLAGS.x bit 1. Omitted = none. */
    holes?: readonly boolean[],
    /** Per-wound CLOTH DECAL flags (damage.ts clothDecal): bit 2. Omitted = none. */
    decals?: readonly boolean[],
    /** Per-wound TORN flags (damage.ts Wound.tear, the flail): bit 3. Omitted = none. */
    tears?: readonly boolean[],
    /** Per-wound WET-LIP flags (damage.ts Wound.wetLip, the gun): bit 4, shading only. Omitted = none. */
    wetLips?: readonly boolean[],
    /** Per-wound cut data (cut-wound.ts): ROW_WOUND_CUT = (along unit, kerf), flags bit 5. Omitted = craters. */
    cuts?: readonly ({ dir: Vec3; kerf: number; sawn?: boolean; live?: boolean } | null)[],
    /** Per-wound CROWN flags (the crown spike, march/crown-flag.ts): bit 6. Omitted = none. */
    crowns?: readonly boolean[]): void;
  /** Wound union-reach cull gate (close-up wound-cull task, 2026-09-05).
   *  Ships ON — the cull is a value no-op (outside the bound every per-wound
   *  reach test would `continue`). false parks the bound's radius at 1e9 (the
   *  no-cull identity) for the bench A/B; the computed radius is kept, so
   *  true restores it without a re-upload. */
  setWoundCull(on: boolean): void;
  /** THE BAKED WOUND VOLUME (`?woundvol`, wound-volume-store.ts): this body's table of wounded primitives
   *  (WV_MAX_ENTRIES x 4 texels, written into the wound rows' free columns) and their union bound, or null to
   *  clear it. The wound bound the shader culls by becomes the union of the list's and this. */
  setWoundVolumes?(table: Float32Array | null, bound: readonly [number, number, number, number] | null): void;
  /** What the crater grid last wrote for this body (`?woundgrid`, wound-grid.ts), or null. */
  woundGridStats?(): (WoundGridStats & { builds: number }) | null;
  /** Diagnostic: the per-wound threat masks last written (wound-threat.ts). */
  woundThreats(): number[];
  readonly woundThreatMargin: number;
  /** The skull's centre and semi-axes, which the face projection normalises by. */
  setHeadShape(centre: Vec3, axes: Vec3): void;
  /** The rigid head rotation (rig-bind headQuatOf); identity resets it. */
  setHeadRotation(q: [number, number, number, number]): void;
  /** Drives the eye-glow flicker. Seconds. */
  setTime(seconds: number): void;
  /**
   * Anchors the surface/gore/silhouette noise to the body's root translation
   * (motion-polish): every fbm in the march samples at p - (x, 0, z), so the
   * texture rides the flesh while the body walks instead of the body sliding
   * through a stationary noise field. Ground-plane only — the y shift is
   * structurally zero (wander translates on the floor), which is why the
   * packed channel is a vec2. Statue bodies leave the default (0, 0).
   */
  setRootShift(x: number, z: number, bodyYaw?: number, dt?: number): void;
  /**
   * Swaps the face sheet, its crop rect (as uv scale/offset) and its mean.
   *
   * Does NOT dispose the outgoing texture: one sheet is shared across every
   * body in the scene, so a view that disposed on swap would pull the texture
   * out from under its neighbours. The caller owns the lifecycle.
   */
  setFaceTexture(tex: THREE.Texture, atlas: THREE.Vector4, mean: number): void;
  /**
   * The character's BODY NORMAL MAP (march/body/blocks/post/body-normal.wgsl.ts): a tangent-space torso relief
   * projected round the rest-space axis. `null` (or strength 0) switches it off and the body shades exactly as
   * before. Like the face sheet the texture is shared across a character's bodies; the caller owns it.
   */
  setBodyNormal(tex: THREE.Texture | null, map?: BodyNormalMap): void;
  /** Per-eye painted glow (melee head damage v2): false switches that eye's glow off (a popped eye). 'L' is
   *  the face sheet's IMAGE-left eye (hs.x < 0), which is the zombie's own RIGHT eye. */
  setEyeGlow(side: 'L' | 'R', on: boolean): void;
  applyMaterial(m: FleshMaterial, light: LightPreset): void;
  /**
   * PER-TILE LISTS (perf task 5). Present only when the view was created
   * with opts.tiles. The caller bins the view's posed bound groups per frame
   * (tile-cull.ts TileBinner) and uploads the result here.
   */
  tiles?: ViewTileBinding;
  /** This view's posed bound groups, as the binner consumes them. Reads the
   *  LAST uploaded pack — call after update(). */
  getTileGroups(): import('./tile-cull').TileGroupInput[];
  /**
   * Flip the packBones layout (bone tubes). Default TRUE — bone rows in the
   * field. FALSE takes effect on the NEXT update(): bones leave the marched
   * field for the instanced-tube renderer and counts2.x counts organs only.
   */
  setPackBones(on: boolean): void;
  /**
   * Flip the packOrgans layout (organs as mesh, 2026-10-06). Default TRUE —
   * organ rows in the field. FALSE: the mesh skeleton draws this actor's
   * organs as segment meshes, so with packBones also off the body packs NO
   * inside-flesh row, counts2.x is 0 and the march never calls applyBones.
   * A change re-packs the last uploaded body at once (a frozen frame flips
   * without waiting for a pose update), as setBoneCullMode does.
   */
  setPackOrgans(on: boolean): void;
  /**
   * One bound sphere per flesh cluster's bone rows (packBoneClusters). Default
   * FALSE — the old flat bone loop, bit-identical. TRUE takes effect on the
   * NEXT update(); __sdfGame.setBoneCull flips it live for the bench.
   * Equivalent to setBoneCullMode(on ? 'cluster' : 'off').
   */
  setBoneCull(on: boolean): void;
  /**
   * Three-way bone cull (bone-segment spheres): 'off' = the flat loop,
   * 'cluster' = one sphere per flesh cluster's bone rows, 'segment' = one
   * sphere per RIGID SEGMENT (skull / axial BoneFrame / limb bone / organs).
   * Default 'off'. Takes effect on the NEXT update(); the setter re-packs
   * the frozen pose immediately so the exactness gate can flip it live.
   */
  setBoneCullMode(mode: 'off' | 'cluster' | 'segment'): void;
  /**
   * Lift the march's nearWound gate on the inside-flesh rows (counts2.y) —
   * the melt's skeleton must fold WITHOUT a wound, because the melt sags
   * the flesh off the bones on purpose. Default FALSE; takes effect on the
   * NEXT update(). Set by the lab's melt and by a rupturing body (game-actor.ts beginTear). A body that packs no
   * inside-flesh rows writes 0 whatever this says (crowd-records.ts bareBonesFlag).
   */
  setBonesBare(on: boolean): void;
  /** DEBUG: draw no flesh (the march folds zero flesh prims), so a mesh skeleton can be looked at bare
   *  (__sdfGame.bareSkeleton). Takes effect at once, and holds over later uploads. */
  setFleshHidden(on: boolean): void;
  /** Rebind opt-in sampled-skeleton resources. The caller owns them. */
  setSkeletonVolume(atlas: THREE.Texture, meta: THREE.Texture): void;
  /** Melt progress 0..1 → meltCfg.x (zombie melt task 6). Only the lab's
   *  melting body (and its released bone chunks) ever set this non-zero. */
  setMelt(progress: number): void;
  /** Skin detail k → meltCfg.z (skin-detail-proto.ts): 0 off, 2 = the bumps' light ratio
   *  squared back on after the highlight shoulder. Per instance (crowd records copy meltCfg). */
  setSkinDetail(k: number): void;
  /** Motion vectors step 2 (MOTION-VECTORS-PLAN.md): meltCfg.y (gInstMelt.y) on = the march writes
   *  the object-motion MRT attachment. The layer turns it on only while temporal accumulation runs. */
  setMotionOut(on: boolean): void;
  /**
   * RUPTURE GORE 0..1 → lodCfg.w, the SAME channel a spawned flesh chunk sets
   * to 1 (body-to-gib task 3). A standing body is 0; a doomed body ramps it
   * toward 1.0 as it tears, so the release frame is the material the body was
   * already wearing rather than a switch. It is a VIEW-WIDE gate — that is the
   * channel's shape — which is why the ramp is tied to progress and is 0 for
   * the whole recoil phase: an intact body is never repainted.
   */
  setGoreStrength(v: number): void;
  /** THE HEAD SPLIT AT RANGE: the eye the split's draw distance is measured from (head-split.ts splitDrawDistance,
   *  with this view's own accept uniforms). Past that distance the record is written closed; the bounds follow the
   *  pose's split either way. Null (the default) draws the split at any distance. */
  setSplitEye(eye: Vec3 | null): void;
  /** The split the record carries after its last write: the pose's, or null for a closed pose or one closed for
   *  range. What the march draws; whatever else draws the head (the skull mesh) follows this, not the pose. */
  readonly splitDrawn: SplitWarp | null;
  /** Crowd stage a: the per-instance record buffer this view writes through
   *  syncRecord(). Exposed so the frame-hash seam can cover pose/wound state. */
  records: CrowdRecords;
  /** Crowd stage a: this view's base record slot + instance-count config. A
   *  twin material (the hull refine) binds the SAME record and slot. */
  instCfg: ReturnType<typeof uniform>;
  /** Copies every per-instance uniform into the record at this view's slot.
   *  Call after any setter that touches one of the record's fields. */
  syncRecord(): void;
  /** Crowd stage a: re-point this view at a new band/record/slot (Task 5's
   *  CrowdType.attach). Re-uploads the last pack into the new sink. */
  rebind(r: { sink: PrimSink; records: CrowdRecords; slot: number }): void;
  /** The level-shadow TextureNode this view's material binds (perf round 2
   *  task 7). Rebind `.value` to the twin light's real depthTexture once
   *  three has rendered it — same mechanism as setFaceTexture. */
  levelShadowTex: { value: THREE.Texture };
  dispose(): void;
}

/**
 * Builds the entry function with its helpers as `includes`.
 *
 * Not string concatenation: three's declarationRegexp is ^-anchored, so a
 * source that does not START with `fn` fails to parse, and WGSL requires
 * declaration before use so helpers cannot follow the entry point either.
 * `includes` is the mechanism three provides for precisely this, and it emits
 * them in the order given — hence HELPERS being dependency-ordered.
 *
 * Each helper is itself a node, built by folding so that every one carries the
 * helpers declared before it.
 */
// marchNormalRead / marchAnchorRead live in march-private-reads.ts so the
// DEFERRED surface chain (deferred-sdf.ts, which this module imports) can seed
// from the same node without an import cycle. Re-exported for existing callers.
export { marchNormalRead, marchAnchorRead, marchMotionRead };
/** Flame tongues (flame-tongues task 2): the burn-mask read (MARCH_BURN_OUT). Its private is
 *  declared in the FOLD_GROUP helper chunk every march chain carries; the include keeps the same
 *  lineage (and eval order after the march output) as the anchor read. */
export const marchBurnRead = wgslFn(MARCH_BURN_OUT, [marchAnchorRead] as never);
/** EARLY-Z (spec 2026-10-01 D4): the analytic proxy exit the front material hands the march as worldPos.
 *  LAZY on purpose: every wgslFn consumes a global three node id, and those ids spell the
 *  `NodeBuffer_<id>` names of every program built later. Creating this at import would renumber
 *  the shipped (flag-off) crowd shaders; first use is the front material, which only exists under
 *  ?earlyz=1. */
let earlyzBoxExitFn: ReturnType<typeof wgslFn> | null = null;
/** Run 4: the output-res detail field (DETAIL_FIELD) on the march's own hash/noise/fbm chain. */
export const detailFieldFn = (() => {
  const chain = [HASH13, NOISE3, FBM].reduce<ReturnType<typeof wgslFn>[]>((acc, src) => [...acc, wgslFn(src, acc.slice(-1))], []);
  return wgslFn(DETAIL_FIELD, chain.slice(-1));
})();

function buildEntryFn(entry: string, seed: ReturnType<typeof wgslFn> = marchNormalRead, meshShade = false) {
  // mapBody sits at a fixed place in HELPERS — after the things it calls,
  // before calcNormal which calls it — so any future per-body variant of it
  // would have to go in the SAME slot or WGSL's declaration-before-use rule
  // breaks. (The specialiser that used that slot was retired 2026-09-01,
  // perf r2 task 4: its emitted call signature had rotted against SD_PRIM's.)
  // TEMPORAL_START_WGSL last: MARCH_BODY calls temporalStartFetch (plan
  // 2026-09-10); it depends on nothing, and the chain carries it through.
  const helpers = meshShade ? HELPERS.map(src => {
    if (src === MAP_BODY) return meshShadeBody();
    if (src === APPLY_BONES) return MESH_APPLY_BONES;
    return src;
  }) : HELPERS;
  const gradients = meshShade
    ? meshGradientHelpers(meshSurfaceReads)
    : NORMAL_GRADIENT_GAME_HELPERS;
  const sources = [...helpers, ...NORMAL_GRADIENT_HELPERS, ...gradients, TEMPORAL_START_WGSL];
  // marchNormalRead seeds the chain (rather than being a source string) so the SAME node — and
  // its single `var<private> gMarchNormal` — is what the layer's MRT read includes. See MARCH_NORMAL_OUT.
  // EACH HELPER DEPENDS ON THE PREVIOUS ONE ONLY, not on every earlier one.
  // wgslFn includes a dependency's code transitively, and HELPERS is already a
  // strict declaration order, so a chain emits exactly the same WGSL as the
  // full cross-product did — with O(n) dependency edges instead of O(n^2).
  // At 26 helpers that is 25 edges rather than 325, and three's NodeBuilder
  // walks those edges repeatedly (NodeBuilder.get was 37.6% of a boot profile).
  const nodes = sources.reduce<ReturnType<typeof wgslFn>[]>(
    (acc, src) => [...acc, wgslFn(src, acc.slice(-1))], [seed],
  );
  return wgslFn(entry, nodes.slice(-1));
}

/** THE COMPUTE MARCH (march/compute-flag.ts): the march entry with its discards as a flag, and the flag's read.
 *  LAZY, as earlyzBoxExitFn below and for the same reason: built at import these would renumber the shipped
 *  programs' buffers. First use is a crowd type's compute twin, which only exists under ?marchcompute. */
type ComputeFn = ReturnType<typeof wgslFn>;
// Keep a single-pass compute entry for the in-game comparison. Labs and
// replay captures select their fixed program without any extra nodes.
export const LIVE_SCAN = SPLIT_MARCH && LIVE_WOUNDED_LEAN;
let optimizedMarch = !LIVE_SCAN || graphicsSettings(location.search).optimizedMarch !== false;
export function setOptimizedMarch(on: boolean): void { optimizedMarch = on; }

let splitComputeFns: { original?: ComputeFn; mesh: ComputeFn; meshShade: ComputeFn; shade: ComputeFn; info: ComputeFn } | undefined;
let marchComputeFns: { march: ReturnType<typeof wgslFn>; discardRead: ReturnType<typeof wgslFn> } | null = null;
function marchComputeEntry() {
  if (!marchComputeFns) {
    const discardRead = wgslFn(MARCH_DISCARD_READ, [marchNormalRead] as never);
    if (SPLIT_MARCH) {
      const { geometry, shading } = splitMarchEntries();
      const info = wgslFn(SPLIT_INFO_READ, [discardRead] as never);
      const meshEntries = splitMarchEntries(true);
      const mesh = buildEntryFn(marchBodyForCompute(meshEntries.geometry), info);
      const surface = marchBodyForCompute(shading);
      const meshShade = buildEntryFn(meshSurfaceReads(surface), discardRead, true);
      const original = LIVE_SCAN ? buildEntryFn(marchBodyForCompute(MARCH_BODY), discardRead) : undefined;
      splitComputeFns = { original, mesh, meshShade, info, shade: buildEntryFn(surface, discardRead) };
      marchComputeFns = { march: buildEntryFn(marchBodyForCompute(geometry), info), discardRead };
    } else {
      marchComputeFns = { march: buildEntryFn(marchBodyForCompute(MARCH_BODY), discardRead), discardRead };
    }
  }
  return marchComputeFns;
}

/** The default march entry (plus its dependency-ordered helpers), shared by
 *  the body views and the hands view. */
export const marchBody = buildEntryFn(MARCH_BODY);

/** Run 5: the output-res refine entry (REFINE_BODY) on the same helper chain — same
 *  gMarchNormal private, so the layer's MRT read of the normal works for both. */
export const refineBody = buildEntryFn(REFINE_BODY);

/** The coarse cone-march entry, sharing the same dependency-ordered helpers. */
const coneMarch = (() => {
  const nodes = HELPERS.reduce<ReturnType<typeof wgslFn>[]>(
    (acc, src) => [...acc, wgslFn(src, acc.slice(-1))], [],
  );
  return wgslFn(CONE_MARCH, nodes.slice(-1));
})();

/** The quarter-res depth-prepass entry (close-up task 3), same helper chain.
 *  Its own chain rather than coneMarch's final node — buildEntryFn's edge
 *  structure is load-bearing and boot-profiled, and this page is not the
 *  place to optimise node sharing away from a shipping path. */
const depthPreMarch = (() => {
  const nodes = HELPERS.reduce<ReturnType<typeof wgslFn>[]>(
    (acc, src) => [...acc, wgslFn(src, acc.slice(-1))], [],
  );
  return wgslFn(DEPTH_PREPASS_MARCH, nodes.slice(-1));
})();

/** MISS CULL depth (2026-09-22): the prepass distance as hardware depth, except the
 *  MISS sentinel (-2), which goes to the far end so any touch or unknown covering the
 *  same block wins the nearest-depth test over it. Unknown (-1) clamps to 0 and wins. */
const depthPreDepthNode = (t: unknown) => select(
  (t as { lessThan: (x: number) => unknown }).lessThan(-1.5) as never,
  float(0.9999) as never,
  (t as { div: (d: number) => unknown }).div(CONE_DEPTH_RANGE) as never,
);

/** MISS CULL coverage (2026-09-22): the prepass proxy grown by ~1.5 coarse blocks of
 *  screen footprint at each vertex's distance, so a body whose box only clips a 4x4
 *  block still covers that block's centre texel and votes (a touch or unknown beats a
 *  miss). cfg.y is the block cone's radius per metre (half-diagonal); x3 ~ 1.5 blocks.
 *  cfg.z = 0 (cull off) is the undilated box. */
const depthPreMarginAt = (cfg: unknown, world: unknown) => {
  const c = cfg as { y: { mul: (x: unknown) => { mul: (x: unknown) => unknown } }; z: unknown };
  const dist = (world as { sub: (x: unknown) => { length: () => unknown } }).sub(cameraPosition).length();
  return c.y.mul(3.0).mul(dist) as { mul: (x: unknown) => unknown };
};

/**
 * Stand-in face sheet, so the texture binding exists before the real art
 * loads. A 1x1 opaque white texel is the identity for everything the face does
 * — the multiplier divides by its own mean, and the relief differences are all
 * zero — so a body whose face never loads simply renders untextured rather
 * than black or pink. Exported for the hands view (which has no face at all).
 */
/** MOTION VECTORS (2026-09-22, MOTION-VECTORS-PLAN.md): rendered-frame counter, ticked once per
 *  sdf-layer render(). A body's packer advances prev <- cur on its first upload in a NEW frame, so
 *  "prev" is always the pose the previous rendered frame used — a dt = 0 re-update, a setter re-pack
 *  or a debug step(0) inside one frame cannot collapse prev onto cur. */
let motionFrame = 0;
export function tickMotionFrame(): void { motionFrame++; }
/** Motion vectors step 2: whether every body writes the object-motion attachment (meltCfg.y), set by
 *  the sdf layer while temporal accumulation runs. Applied in each body's per-frame update(), so
 *  bodies spawned later pick it up too. */
let motionOutAll = false;
export function setMotionOutAll(on: boolean): void { motionOutAll = on; }
/** NEAR-MISS EDGE (checker edge experiment 2026-09-23): meltCfg.y = 2 also makes a missed ray write
 *  its closest approach instead of discarding (MARCH_TRACE_POST). Implies the motion write (> 0.5). */
let edgeOutAll = false;
export function setEdgeOutAll(on: boolean): void { edgeOutAll = on; }

// Shared by existing and newly spawned actors, including the crowd compute pass.
const woundedLeanMode = LIVE_WOUNDED_LEAN ? uniform(Number(graphicsSettings(location.search).woundedLean)) : null;
export function setWoundedLean(enabled: boolean): void {
  if (woundedLeanMode) woundedLeanMode.value = Number(enabled);
}

// The original material skips both optional looks. Mode 2 adds the corpse skin.
const fleshModes = { original: 0, flesh: 1, corpse: 2, lite: 3, net: 4 } as const;
const fleshMode = LIVE_FLESH ? uniform(fleshModes[graphicsSettings(location.search).flesh]) : null;
export function setFleshShader(preset: FleshPreset): void {
  if (fleshMode) fleshMode.value = fleshModes[preset];
}

/** Where a body normal map lands (setBodyNormal): strength, the rest-space height band and axis the texture is
 *  projected round (scripts/bake-body-normal.ts writes them beside the PNG), and the prim index range of the
 *  torso cluster, the only prims whose hits take the map. */
export interface BodyNormalMap {
  strength: number;
  yMin: number;
  yMax: number;
  axisX: number;
  axisZ: number;
  primStart: number;
  primEnd: number;
  /** Where the body was PLACED (translate.ts translateBody's offset; the game's spawn point). The map's regions are
   *  baked round the origin, and the shader tests them against the rest point, which a placed body carries moved by
   *  this much: without it every enemy away from the world origin lost its map in the game (the lab never moves its
   *  body, so it always showed there). Absent: [0, 0, 0]. */
  origin?: readonly [number, number, number];
}

let blankBodyNorm: THREE.DataTexture | null = null;
/** The flat tangent-space normal (0, 0, 1): bound wherever no body map is, so the input always exists. */
export function blankBodyNormalTexture(): THREE.DataTexture {
  if (blankBodyNorm) return blankBodyNorm;
  blankBodyNorm = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1, THREE.RGBAFormat);
  blankBodyNorm.needsUpdate = true;
  return blankBodyNorm;
}

export function blankFaceTexture(): THREE.DataTexture {
  const tex = new THREE.DataTexture(
    new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat,
  );
  tex.needsUpdate = true;
  return tex;
}

/**
 * Every uniform the march reads.
 *
 * Defaults mirror zombie.ts's uniform block exactly, so both renderer paths
 * start from the same look and a divergence on screen means a port bug rather
 * than a different starting value.
 *
 * Values are packed into vec4s rather than one uniform per scalar because the
 * entry function takes them as PARAMETERS, and twenty-odd loose floats would
 * make an already-long signature unreadable. Slot meanings are documented on
 * MARCH_BODY in march.wgsl.ts and repeated in the comments below.
 */
/** The default uniform block — exported so the hands view can start from the
 *  same look defaults before copying the hero's live template. */
export function defaultUniforms(faceTex: THREE.Texture) {
  return {
    /** x primCount, y clusterCount, z carveCount, w maxBlendK */
    counts: uniform(new THREE.Vector4(0, 0, 0, 0)),
    /** x boneCount, yzw spare (wound pass r2). Bone rows pack at
     *  [counts.x, counts.x + boneCount) and applyBones walks exactly that
     *  range, gated on nearWound. A NEW vec4 rather than a spare channel:
     *  counts was already full and woundCfg2.w is the volume hitEps
     *  override — NOT spare (see the woundShadowCfg note below). */
    // counts2.z = owner re-fold mode; SHIP_REFOLD_MODE (2, the raiser gate) since
    // 2026-09-21 — melee bench: -2.7 ms wounded, -3.6 ms wounded+fire; march-hash equal.
    counts2: uniform(new THREE.Vector4(0, 0, SHIP_COUNTS2_Z, 0)),
    /** x melt progress 0..1 (zombie melt task 6), y motion-out switch, z skin detail k
     *  (skin-detail-proto.ts, setSkinDetail), w body grain (FleshMaterial.grain,
     *  written by applyMaterial; body-grain.ts). x drives the
     *  flesh-only wet-red albedo/gloss ramp in MARCH_BODY — the body goes red
     *  while still standing, before it visibly sags. 0 everywhere except a
     *  melting body (and the bone chunks it releases), so every other view
     *  shades bit-identical to before the slot existed. */
    meltCfg: uniform(new THREE.Vector4(0, 0, 0, 0)),
    /** x steps, y stepMul, z silhouetteNoiseAmp */
    marchCfg: uniform(new THREE.Vector3(96, 0.6, 0.016)),
    /** x count, y blendK, z rimSplay, w rimOffset */
    woundCfg: uniform(new THREE.Vector4(0, 0.015, 0.55, 1.15)),
    /**
     * x rimWidth, y relaxation factor, z shellAmp (silhouette shell noise).
     *
     * y: 1.4, from a measured sweep (10 bodies, occluder on, cooled, with an
     * interleaved control): 1.0 → 14.89 ms, 1.4 → 9.31, 1.6 → 9.81, 1.8 →
     * 10.17. Higher factors save steps but pay for them in overshoot
     * retractions — each one costs extra samples and drops the ray to plain
     * tracing — and the curve bottoms at 1.4. The textbook 1.6 was adopted
     * before it could be measured honestly. Purely a perf knob: the overshoot
     * test makes any factor exact on a conservative field. At or below 1.0
     * the relaxed path is off.
     *
     * z: shell-displacement silhouette amplitude (gobs-and-goo task 4). 0 is
     * off — normals still carry the fbm via calcNormal. 0.016, matching
     * marchCfg.z's silhouette value, turns the REAL field bumpy inside a thin
     * shell of the surface. Bench-gated OFF (task 4, 10 bodies, occluder on,
     * 0.70 scale, second of two runs quoted, all hiddenSteps 0): shell off
     * 12.03 ms, shell on 12.36 ms — over the 12 ms gate. A reverse-order
     * control (on first) gave on 10.79 / off 12.72, so the real shell cost is
     * inside the ±2 ms thermal noise; the gate is simply conservative. Drive
     * it live from the panel or __sdfLab.setShellDisplace.
     */
    // rimWidth 0.25, not 0.42 (cyclops 2026-08-23): at 0.42 a blast's lip was
    // an 11 cm wide, 3 cm tall torus — painted wet-red and glossed, it read as
    // a red BALL from the side (owner screenshots; with splay 0 the same wound
    // was a clean dish). 0.25 is a lip, not a donut.
    // y (relax) = 1.0, NOT the swept 1.4 optimum (owner isolation,
    // 2026-08-24 night): with wounds carved, the omega>1 paths — the
    // overshoot retraction and especially the deep-crossing retract guard —
    // fire at grazing wound angles, step rays BACKWARD, and do not reliably
    // reconverge: rays terminate at offset depths and whole screen-space
    // circles render the body from a displaced view (the 'distorted lens'
    // halo/clipping chased all day; killing relax live fixed it instantly,
    // occluder/adaptive/shading all exonerated by direct A/B). The ~1.6x
    // crowd speedup of 1.4 comes back when the retract guard learns to
    // reconverge (bound the back-step, then finish conservative) — do NOT
    // raise this default before that rework; the X1.10 sweep predates wounds
    // in the scene.
    woundCfg2: uniform(new THREE.Vector4(0.42, 1.0, 0, 0)),
    baseColor: uniform(new THREE.Color(0xc46a72)),
    deepColor: uniform(new THREE.Color(0x8c1420)),
    charColor: uniform(new THREE.Color(0x1a1214)),
    lightDir: uniform(new THREE.Vector3(0.45, 0.72, 0.53)),
    keyColor: uniform(new THREE.Color(1, 0.96, 0.92)),
    /** x keyIntensity, y fillIntensity */
    lightCfg: uniform(new THREE.Vector2(2.4, 0.06)),
    /** Flashlight world position. */
    spotPos: uniform(new THREE.Vector3(0, 0, 0)),
    /** Flashlight beam axis, normalised, pointing AWAY from the lamp. */
    spotAxis: uniform(new THREE.Vector3(0, 0, -1)),
    /** x intensity (0 disables), y cosInner, z cosOuter, w range. */
    spotCfg: uniform(new THREE.Vector4(0, 0.93, 0.80, 16)),
    spotColor: uniform(new THREE.Color(0.94, 0.96, 1.0)),
    /** x beamKeyGain (how hard the beam drives the key), y highlightShoulder
     *  (0 = hard clip, the pre-2026-09-01 behaviour; higher = more headroom
     *  above the knee so wounds keep contrast under direct light), z ambient
     *  key floor (what is left of the PRESET key when the beam is off — 1.0
     *  restores the old always-lit behaviour; 0, the shipped value, leaves an
     *  unlit body on ambientAt's fill term alone, which is what makes the
     *  carried lamp the reason anything is visible). */
    spotCfg2: uniform(new THREE.Vector4(4, 0.35, 0, 0)),
    /** x specIntensity, y specRoughness, z fresnelBoost, w translucency */
    surfCfg: uniform(new THREE.Vector4(0.95, 0.12, 0.85, 0.45)),
    /** x wetness, y surfaceNoiseAmp, z mottleAmp, w mottleScale */
    surfCfg2: uniform(new THREE.Vector4(1.0, 0.06, 0, 1.2)),
    /** x woundDepthAmp, y fatDepth, z muscleDepth, w visceraAmp — the
     *  wound tissue ramp (march.wgsl.ts TISSUE_RAMP). Defaults mirror
     *  henenlotter-latex; applyMaterial overwrites from the material. */
    surfCfg3: uniform(new THREE.Vector4(1.0, 0.004, 0.014, 1.0)),
    /** MEAT DETAIL (soldier wounds, 2026-09-12): x amp, y clot, z glint, w crevice — wound panel MEAT group. */
    meatCfg: uniform(new THREE.Vector4(1.0, 1.0, 1.0, 1.0)),
    /** The colour the albedo mottle mixes toward. Inert while surfCfg2.z is 0,
     *  which is every stock preset — see FleshMaterial.mottleAmp. */
    mottleColor: uniform(new THREE.Color(0.62, 0.24, 0.30)),
    /** Subcutaneous fat for the wound tissue ramp (linear RGB). */
    fatColor: uniform(new THREE.Color(0.83, 0.72, 0.42)),
    /** Exposed bone (wound pass r2), mixed toward deepColor at the flesh
     *  junction. Matches the FleshMaterial preset default. */
    boneColor: uniform(new THREE.Color(0.71, 0.53, 0.35)),
    /** Cavity organ prims (organs r3), pale salmon. Mixed over the shaded
     *  albedo by organAmp; at amp 0 organ prims shade as plain bone. Matches
     *  the FleshMaterial preset default. */
    organColor: uniform(new THREE.Color(0.72, 0.32, 0.30)),
    organAmp: uniform(1),
    /** Cavity interior for the viscera stop (entrails, linear RGB). Darker
     *  than deepColor so it separates by VALUE at combat range. Inert while
     *  surfCfg3.w (visceraAmp) is 0. Matches the FleshMaterial preset default. */
    visceraColor: uniform(new THREE.Color(0.28, 0.06, 0.10)),
    /** Depth beneath the original skin at which muscle gives way to cavity,
     *  metres (entrails). Matches the FleshMaterial preset default. */
    visceraDepth: uniform(0.045),
    /** x enabled (1 multiplier sheet, 2 decal sheet), y strength, z forward (+1/-1), w relief */
    faceCfg: uniform(new THREE.Vector4(0, 0.85, 1, 1.4)),
    /** x projMode (0 planar, 1 spherical), y mean, z glowThreshold, w glowStrength */
    // 0.88, not the 0.72 this used to be. Measured off the sheet: at 0.72 the
    // mask covers 314 texels spanning y 0-35 — most of the upper face — while
    // at 0.9 it is 30 texels in a tight band at y 20-25, which is the eyes and
    // nothing else. The loose value only ever worked because the glow was a
    // faint ADDITIVE tint that spilled unnoticeably; now that the eye replaces
    // the flesh under it, a loose threshold paints a solid red patch across
    // the brow. Re-measure this if the art changes.
    faceCfg2: uniform(new THREE.Vector4(0, 0.5, 0.88, 1.6)),
    faceGlowRedOnly: uniform(0),
    /** Per-eye glow switch (onL, onR, radiusUV, 0): melee head damage v2 (march/body/face.wgsl.ts). Not a
     *  march param — it rides the per-instance record (REC_GORE.yzw, writeViewRecord). */
    faceEyeMask: uniform(new THREE.Vector4(1, 1, 0.07, 0)),
    /** x glowFlicker, y timeSeconds, zw = noise root shift xz (setRootShift —
     *  the only spare vec2 in this uniform set; see march.wgsl.ts). Chunks
     *  overwrite zw per frame with their own position instead. */
    faceCfg3: uniform(new THREE.Vector4(0.45, 0, 0, 0)),
    faceProj: uniform(new THREE.Vector4(1.15, 1.15, 0.5, 0.52)),
    faceAtlas: uniform(new THREE.Vector4(1, 1, 0, 0)),
    headCentre: uniform(new THREE.Vector3(0, 1.6, 0)),
    /** Rigid head rotation (xyzw quat); identity for statues and chunks. */
    headQuat: uniform(new THREE.Vector4(0, 0, 0, 1)),
    headAxes: uniform(new THREE.Vector3(0.12, 0.13, 0.12)),
    // Bright red, and deliberately over 1.0 on the red channel: an emissive
    // that only reaches 1.0 cannot read as a LIGHT, and a value above it is
    // also what a bloom pass would key on if one is added later.
    //
    // Green and blue are much lower than the WebGL path's 0.18/0.10, and that
    // divergence is deliberate. These are LINEAR values that go through the
    // output sRGB encode on this path, which lifts the low channels far more
    // than the clamped red one — 0.18 linear encodes to 0.46, so the "red" eye
    // came out salmon. At 1.6 strength these land near RGB(255, 42, 28).
    // The WebGL path has no output encode (see the parity note), so its
    // numbers stay as authored; both converge at the preset retune, X1.3.
    faceGlowColor: uniform(new THREE.Color(1.9, 0.012, 0.005)),
    /** The face sheet itself. Swapped by the panel; see setFaceTexture(). */
    faceTex: texture(faceTex),
    /** VOLUME BRANCH (X1.26 task B3), disabled by default so every existing
     *  view marches the primitive fold bit-for-bit as before:
     *  volumePose0.xyz = the volume's world centre, .w = enable flag;
     *  volumePose1 = local-to-world quaternion (identity);
     *  volumeMin / volumeInvExtent = the manifest AABB in local metres and
     *    its per-axis uv normaliser;
     *  volumeWarp.xyz = distal warp offset in local metres (CPU clamps it to
     *    12 mm), zero = no warp. */
    volumePose0: uniform(new THREE.Vector4(0, 0, 0, 0)),
    volumePose1: uniform(new THREE.Vector4(0, 0, 0, 1)),
    volumeMin: uniform(new THREE.Vector3(0, 0, 0)),
    volumeInvExtent: uniform(new THREE.Vector3(0, 0, 0)),
    volumeWarp: uniform(new THREE.Vector4(0, 0, 0, 0)),
    /**  volumeClip (X1.27 task C3) — x/y = adjacent frame indices, z = mix
     *   alpha, w = frame depth. The default [0,0,0,1] is the FALLBACK
     *   semantics: a 1-deep slab, frame 0, alpha 0 — every non-clip view
     *   (bodies, chunks, primitive hands) stays exactly where it was. A
     *   static v1 view binds [0,0,0,nz] (slab 0 of the v1 texture, the
     *   bit-identical X1.26 sample); a v2 clip view binds frameDepth and
     *   drives x/y/z per frame. No 0-depth sentinel exists in WGSL. */
    volumeClip: uniform(new THREE.Vector4(0, 0, 0, 1)),
    /**
     * x = aoEnabled, w = goreStrength (0 body, 1 chunk views).
     *
     * The two levers that need their own uniform: every other one is
     * switched off by driving its existing amplitude to zero, and the shader
     * branches on that. "No ambient occlusion" and "no gore mask" have no
     * amplitude to turn down.
     */
    // y = legacyGamma, default ON: presets read as tuned (see march.wgsl.ts).
    lodCfg: uniform(new THREE.Vector4(1, 1, 0, 0)),
    /**
     * Wound soft shadow (iq rsmshadows, gated on the wound zone — see
     * WOUND_SHADOW in march.wgsl.ts). x strength 0..1 (0 = the shadow march
     * never fires), y softness k (~8 hard edge, ~16 very soft). A NEW vec2
     * rather than a packed spare: every channel of woundCfg/woundCfg2/
     * surfCfg/lodCfg is already consumed (woundCfg2.w overrides hitEps in
     * volume mode — NOT spare), so nothing here could be reused safely.
     * Widened to a vec4 for the SDF self-shadow (shared light list spec §6,
     * self-shadow.ts): z self-shadow strength (0 = off, the lab default; the
     * game writes it via applySelfShadow), w self-shadow reach in metres.
     */
    woundShadowCfg: uniform(new THREE.Vector4(0.0, 12.0, 0.0, 0.4)),
    /**
     * ENVIRONMENT BOUNCE (lighting P1). The enclosure's bounds and its six
     * wall colours, from which `ambientAt` derives an analytic chromatic
     * ambient — no field sampling, by design and by test.
     *
     * bounceCfg: x probeWeight (0 = flat fill exactly as before, the
     * shipped default), y ambientGain, z ceilingEnabled, w chromaGain.
     *
     * Defaults describe the lab's Cornell box but contribute NOTHING until
     * probeWeight moves, so this whole block is inert on arrival.
     */
    /**
     * WIND (shell cloth). The world-space offset in METRES that a warped
     * shell's fold lattice has drifted — the host accumulates wind velocity
     * times elapsed time and writes the result, so the shader needs no clock
     * and every pass reads one number.
     *
     * A NEW uniform rather than a packed spare, for the reason woundShadowCfg
     * gives above: nothing in woundCfg/woundCfg2/surfCfg/lodCfg is free, and
     * `woundCfg2.w` in particular is the volume hitEps override despite what
     * an older comment in march.wgsl.ts called it.
     *
     * ZERO by default, which is exactly the field as authored: sdShell skips
     * the drift entirely when the warp branch is off, and subtracting a zero
     * vector is a no-op when it is on.
     */
    windDrift: uniform(new THREE.Vector3(0, 0, 0)),
    /**
     * THE BODY'S NOISE FRAME as (rootShiftX, bodyYaw, rootShiftZ) — the same
     * triple `noiseLocal` takes, and written by the same `setRootShift` that
     * already feeds faceCfg3.zw and lodCfg.z.
     *
     * It exists as its own uniform because the CONE PRE-PASS needs it and
     * has neither faceCfg3 nor lodCfg. Rebuilding the triple independently in
     * each entry point is how the two would drift apart, and a cone anchored
     * to a different frame than the march certifies emptiness against a
     * surface the march does not have.
     *
     * Zero is world-anchored, which is the pre-2026-09-05 behaviour and what
     * a statue wants.
     */
    bodyAnchor: uniform(new THREE.Vector3(0, 0, 0)),
    bounceCfg: uniform(new THREE.Vector4(0, 1, 1, 1)),
    boxMin: uniform(new THREE.Vector3(-2, 0, -2)),
    boxMax: uniform(new THREE.Vector3(2, 3.2, 2)),
    wallNegX: uniform(new THREE.Color(0.63, 0.06, 0.05)),
    wallPosX: uniform(new THREE.Color(0.15, 0.48, 0.09)),
    wallNegY: uniform(new THREE.Color(0.73, 0.71, 0.68)),
    wallPosY: uniform(new THREE.Color(0.73, 0.72, 0.70)),
    wallNegZ: uniform(new THREE.Color(0.73, 0.71, 0.68)),
    wallPosZ: uniform(new THREE.Color(0.73, 0.71, 0.68)),
    /**
     * Debug instrumentation (perf-plan task 2): x = 0 off / 1 steps
     * heatmap / 2 prims heatmap. INERT until the march consumes it — the
     * bench page (bench-main.ts) sets it per body under ?debug=steps|prims,
     * and MARCH_BODY reads it only inside `if (debugCfg.x > 0.5)` guards so
     * the shipping path (x 0) pays nothing. y/w are spare.
     */
    /**
     * Antialiasing epsilon (2026-08-25). x = the ray's footprint RADIUS PER
     * UNIT DISTANCE for one pixel — tan(fovY/2) / sdfPassHeight, the same
     * quantity coneMarch uses at tile granularity. y = strength, 0 = OFF.
     *
     * Ships off: it prefilters geometry below Nyquist (real AA, and fewer
     * steps with it) but mapBody under-reports Euclid distance by the group
     * distortion factor, so a large epsilon can stop rays short in
     * high-distortion regions. See the hitEps block in march.wgsl.ts.
     */
    // x = one-pixel cone k, y = accept strength (far), z = NEAR strength (0 = off: y
    // everywhere), w = fade distance: strength goes z -> y over [w/2, w] metres
    // (distance-based accept, 2026-09-22 — owner: invisible up close, visible far).
    aaCfg: uniform(new THREE.Vector4(0.02, 0, 0, 0)),
    debugCfg: uniform(new THREE.Vector2(0, 0)),
    /** Perf round 2 seams (plan 2026-09-01): x hull-exit tMax bound, y wound
     *  early-out, z near-wound step multiplier override (2026-09-04; 0 = the
     *  compiled WOUND_STEP_MUL), w spare. All zero = the pre-plan shader,
     *  which is what the lab binds. */
    perfCfg: uniform(new THREE.Vector4(0, 0, 0, 0)),
    /** x legacy/hybrid, y beauty/normal/eligibility, zw reserved. */
    normalGradientCfg: uniform(new THREE.Vector4(0, 0, 0, 0)),
    /** Wound union-reach bound (close-up wound-cull task, 2026-09-05): xyz
     *  centre, w radius — one sphere covering every wound's reach, computed
     *  by setWounds from the live woundCfg/woundCfg2 (woundReachBound below).
     *  applyWounds tests it BEFORE the wound loop; outside it, every loop
     *  iteration would early-out anyway, so the skip is a value no-op.
     *  Default w = 1e9 is the NO-CULL identity: views whose wounds are
     *  written without a bound (chunk torn ends, the hands view) pay the
     *  loop exactly as before. __sdfGame.setWoundCull flips w between the
     *  computed radius and 1e9 for the A/B bench. */
    woundBound: uniform(new THREE.Vector4(0, 0, 0, 1e9)),
    /** Half extents of the view's proxy box, world space (perf round 2 task
     *  5): the accumulated-depth gate's conservative per-body ray entry —
     *  box ⊇ hull ⊇ flesh, so nothing of this body is nearer than the
     *  ray-box entry. The box CENTRE rides the mesh's model matrix, not a
     *  uniform. (0,0,0) is a safe identity: the degenerate point at the mesh
     *  origin only ever discards when even that point lies beyond prevT. */
    bodyHalf: uniform(new THREE.Vector3(0, 0, 0)),
    /**
 * PER-TILE PRIMITIVE LISTS (perf task 5, now compute-binned). x enabled,
 * y tiles-per-row, z tile px size, w tile rows. INERT at x=0: MARCH_BODY
 * reads it once per pixel and the cluster walk applies exactly as before.
 * A view opts in by passing a ComputeTileBinding as `tiles` to
 * createZombieGpuView and binning per frame; every other view keeps this at 0
 * and binds the shared one-element fallback buffers (never read while x stays
 * 0). THE GRID IS CARRIED HERE, never inferred from resource dimensions —
 * that inference is what broke under adaptive resolution on the old
 * DataTexture path.
 */
    tileCfg: uniform(new THREE.Vector4(0, 0, TILE_SIZE_PX, 0)),
    /** Level-only shadow (perf round 2 task 7). The matrix is copied from
     *  the twin light's `shadow.matrix` each frame by the owner; cfg =
     *  (enabled, normalBias m, depthBias, spare) with enabled 0 — the
     *  shader returns 1.0 before sampling, so every view (lab, hands, gibs)
     *  rides inert until the game page's seam turns it on. normalBias
     *  0.02 m keeps the body's own surface off the shadow plane; 0.05 is
     *  the ceiling — past it the shadow visibly slides off the body. */
    levelShadowMatrix: uniform(new THREE.Matrix4()),
    levelShadowCfg: uniform(new THREE.Vector4(0, 0.02, 0.0005, 0)),
    /** STATIC PROBE GRID (lighting P3 step 1, lab spike). probeTex is the
     *  packed L1-SH probe texture (3 RGBA32F texels per probe, see
     *  probe-grid.ts packProbeTexture); a TextureNode so the lab can swap
     *  `.value` after a rebuild without recompiling. probeCfg.x is the
     *  weight toward the probe irradiance (0 = bit-identical to the
     *  ambientAt result, which is what every non-lab view rides), .y the
     *  gain applied to the probe irradiance. The 1x1 fallback plus x = 0
     *  keeps the fetch out of every view that never opts in. */
    probeTex: texture(fallbackProbeTexture()),
    probeMin: uniform(new THREE.Vector3(0, 0, 0)),
    probeInvExtent: uniform(new THREE.Vector3(0, 0, 0)),
    probeDims: uniform(new THREE.Vector4(1, 1, 1, 0)),
    probeCfg: uniform(new THREE.Vector4(0, 0.25, 0, 0)),
    /** FLASHLIGHT BOUNCE SPOT (lighting P4 step 1). The beam's lit patch on
     *  the level as one analytic disc light: position, normal, radiance and
     *  cfg (x gain — 0 is bit-identical — y radius). Rewritten per frame by
     *  the game from computeBounceSpot; the lab leaves it at 0. */
    bounceSpotPos: uniform(new THREE.Vector3(0, 0, 0)),
    bounceSpotNormal: uniform(new THREE.Vector3(0, 1, 0)),
    bounceSpotRadiance: uniform(new THREE.Vector3(0, 0, 0)),
    bounceSpotCfg: uniform(new THREE.Vector4(0, 0.5, 0, 0)),
    /** GPU PROBE GATHER dynamic layer: x radiance gain, y visibility strength.
     *  Both 0 skips the storage read — bit-identical. The buffer itself is a
     *  storage node passed at material creation (probeDyn option), like the
     *  tile binding; the 4-vec4 fallback rides views without a gather. */
    probeDynCfg: uniform(new THREE.Vector4(0, 0, 0, 0)),
    /** DIRECT MUZZLE FLASH on this body: xyz the nearest burning muzzle in
     *  world space, w its intensity (0 = none, bit-identical). Stamped per
     *  frame by the game from the player's and the soldiers' flashes. */
    bodyFlash: uniform(new THREE.Vector4(0, 0, 0, 0)),
    /** SHARED LIGHT LIST: this body's four packed light picks (`index +
     *  weight`, -1 empty; slot 0 the dominant light). NOT bound to the march:
     *  it is a per-view holding slot that writeViewRecord copies into the
     *  body's record (REC_LIGHTS), like bodyFlash. */
    bodyLights: uniform(new THREE.Vector4(-1, -1, -1, -1)),
    /** BURNING BODY (flame lab): x = burn 0..1, y = seconds alight, z = char
     *  0..1, w spare. Per VIEW, so a single body burns through this; crowd
     *  instances burn through REC_BURN. */
    burnCfg: uniform(new THREE.Vector4(0, 0, 0, 0)),
    /** Rest-space frequency of the fire noise. */
    burnNoiseScale: uniform(7),
    /** Rest-space units per second the fire noise scrolls upward. */
    burnRiseSpeed: uniform(1.8),
    /** How much of a charred surface stays dark instead of burning, 0..1. */
    burnCharPatch: uniform(0.55),
    /** Emissive multiplier on the surface fire. */
    burnFireGain: uniform(2.8),
    /** Fraction of the surface carrying flame at once, 0..1 — slides the fire
     *  noise threshold, so one field decides flame vs soot. */
    burnFireCoverage: uniform(0.9),
    /** How far the flesh thins to show bone at full char, 0..1 — the skeleton
     *  show-through strength. Scaled by char in the shader, so a freshly lit
     *  body stays opaque. */
    burnSkeleton: uniform(0.5),
    /** Metres the bone probe reads through before its falloff hits zero
     *  (flame-polish task 4). The old shader constant was 0.08; exposed so the
     *  panel and capture can trade limb clutter for rib coverage. */
    burnSkeletonDepth: uniform(0.08),
    /** SHARED LIGHT LIST (plan 1 task 9): x > 0 lights this body by its four
     *  REC_LIGHTS picks from the list buffer (the march's `lightList` storage
     *  param); 0 (the default everywhere until task 10) takes the old key path,
     *  unchanged. yzw spare. */
    lightListCfg: uniform(new THREE.Vector4(0, 0, 0, 0)),
    /** BODY NORMAL MAP (body-normal.wgsl.ts): the baked torso relief, flat by default. */
    bodyNormTex: texture(blankBodyNormalTexture()),
    /** x strength (0 skips the block: every body without a map), y z the rest height band. w spare. */
    bodyNormCfg: uniform(new THREE.Vector4(0, 0, 0, 0)),
    /** x y the rest-space projection axis (x, z), z w the torso prim range [start, end). */
    bodyNormAxis: uniform(new THREE.Vector4(0, 0, 0, 0)),
  };
}

/**
 * Shared fallback bindings for views that do not opt into tiles. Zero-filled:
 * even if a stray enable ever flipped, the header count reads 0 and the fold
 * folds nothing — never garbage. Storage buffers, not textures: the march
 * reads them through ptr<storage> params now, so the fallback must be one
 * too (WebGPU will not bind a texture to a storage signature).
 */
let fallbackTileNodes: { header: unknown; entries: unknown } | null = null;
let fallbackProbeDynNode: unknown;
/** One zero probe (4 vec4) so views without a gather bind a well-formed
 *  storage buffer; probeDynCfg = 0 means it is never read. */
function fallbackProbeDyn() {
  if (!fallbackProbeDynNode) {
    const a = new THREE.StorageBufferAttribute(4, 4);
    fallbackProbeDynNode = storage(a, 'vec4', 4).toReadOnly();
  }
  return fallbackProbeDynNode;
}
let fallbackLightListNodeRef: unknown;
/** The shared light list's zero fallback (LIST_VEC4S zeros): the header's light count reads 0,
 *  so a view without the game's list still binds a well-formed storage buffer, never null.
 *  createMarchMaterial binds it wherever no real list is passed (an unbound declared storage
 *  input kills the pipeline); lightListCfg.x = 0 there, so it is never read. */
export function fallbackLightListNode() {
  if (!fallbackLightListNodeRef) {
    const a = new THREE.StorageBufferAttribute(LIST_VEC4S, 4);
    fallbackLightListNodeRef = storage(a, 'vec4', LIST_VEC4S).toReadOnly();
  }
  return fallbackLightListNodeRef;
}
let fallbackInstCfgNode: ReturnType<typeof uniform> | null = null;
/** One-instance config for materials built without a crowd (tests, hands view). */
function fallbackInstCfg() { return (fallbackInstCfgNode ??= uniform(new THREE.Vector4(1, 0, 0, 0))); }
let fallbackInstCentreNode: ReturnType<typeof uniform> | null = null;
let fallbackInstHalfNode: ReturnType<typeof uniform> | null = null;
/** Zero proxy-box overrides for materials built without a crowd — instCfg.y 0
 *  makes MARCH_TRACE_SETUP select the record's centre/half instead. */
function fallbackInstCentre() { return (fallbackInstCentreNode ??= uniform(new THREE.Vector3())); }
function fallbackInstHalf() { return (fallbackInstHalfNode ??= uniform(new THREE.Vector3())); }

function fallbackTileBindings() {
  if (!fallbackTileNodes) {
    const h = new THREE.StorageBufferAttribute(1, 2);
    const e = new THREE.StorageBufferAttribute(3, 4);
    fallbackTileNodes = {
      header: storage(h, 'uvec2', 1).toReadOnly(),
      entries: storage(e, 'vec4', 3).toReadOnly(),
    };
  }
  return fallbackTileNodes;
}

/**
 * The no-map identity for the level-shadow binding (perf round 2 task 7).
 *
 * `light.shadow.map` is null until three has rendered the light once, and
 * the lab/hand/gib materials never get a light at all — but MARCH_BODY's
 * signature binds the depth-texture slot unconditionally, so EVERY material
 * needs some `texture_depth_2d`. cfg.x = 0 (the uniform default) makes
 * levelShadow() return 1.0 before its first textureLoad, so this texture is
 * never actually read. depth16unorm (UnsignedShortType) rather than the
 * DepthTexture default: a depth32float BINDING needs the 'depth32float'
 * GPU feature; 16-bit needs nothing.
 */
let fallbackLevelShadow: THREE.DepthTexture | null = null;
function fallbackLevelShadowTexture() {
  if (!fallbackLevelShadow) {
    const t = new THREE.DepthTexture(1, 1);
    t.type = THREE.UnsignedShortType;
    fallbackLevelShadow = t;
  }
  return fallbackLevelShadow;
}

let fallbackCrowdVolume: THREE.Data3DTexture | null = null;
/** The shared 1-cubed volume a crowd material binds (its volume branch is off,
 *  volumePose0.w stays 0). One per page, never disposed — the crowd types
 *  outlive any single one of them. */
function fallbackCrowdVolumeTexture() { return (fallbackCrowdVolume ??= createFallbackHandVolumeTexture()); }

let fallbackSegmentVolume: { atlas: THREE.Data3DTexture; meta: THREE.DataTexture } | null = null;
function fallbackSegmentVolumeTextures() {
  if (!fallbackSegmentVolume) {
    // THE BAKED WOUND VOLUME (march/wound-volume-flag.ts) takes this binding: with the switch on the "fallback" is
    // the wound atlas, and the zero meta below keeps the segment-volume reader off it.
    const atlas = WOUND_VOL ? woundVolumeAtlas().texture : new THREE.Data3DTexture(new Float32Array(8), 2, 2, 2);
    if (!WOUND_VOL) {
      atlas.format = THREE.RedFormat;
      atlas.type = THREE.FloatType;
      atlas.minFilter = atlas.magFilter = THREE.NearestFilter;
      atlas.needsUpdate = true;
    }
    const meta = new THREE.DataTexture(new Float32Array(BONE_SEG_MAX * 4 * 4), BONE_SEG_MAX, 4);
    meta.format = THREE.RGBAFormat;
    meta.type = THREE.FloatType;
    meta.minFilter = meta.magFilter = THREE.NearestFilter;
    meta.needsUpdate = true;
    fallbackSegmentVolume = { atlas, meta };
  }
  return fallbackSegmentVolume;
}

/** A tiled view's binning surface: delegates to the owner's GPU binding and
 *  flips this view's tileCfg gate. */
export interface ViewTileBinding {
  /** Bin this frame's posed groups (see ComputeTileBinding.bin). Returns
   *  false when the group count exceeded the binding's capacity — the caller
   *  treats that as "fall back this frame". */
  bin(
    groups: TileGroupInput[], camera: THREE.PerspectiveCamera, maxBlendK: number,
    grid: { widthPx: number; heightPx: number },
  ): boolean;
  setEnabled(on: boolean): void;
  /** Per-ray sphere compaction of the tile list (prototype): with tiles
   *  enabled, tileCfg.x becomes 2 and the march drops entries whose inflated
   *  sphere the pixel's ray never enters. Off by default. */
  setRayCull(on: boolean): void;
  dispose(): void;
}

/**
 * The live uniform set — the WebGPU stand-in for `ShaderMaterial.uniforms`.
 *
 * Derived from the factory rather than declared by hand so the node types stay
 * exact: `wgslFn` takes Nodes, and a hand-written `{ value: Vector4 }` shape
 * would not satisfy it.
 */
export type MarchUniforms = ReturnType<typeof defaultUniforms>;

/** Run 5b: which lighting tail the refine twin runs. */
export type RefineTail = 'full' | 'slim';

/**
 * Run 5b: the refine twin's lighting tail. 'slim' (the default) is a SHALLOW COPY of the
 * body's uniforms in which the terms the refine head does not need are twin-owned zeros —
 * the shader already skips each one at 0 (pinned in zombie-gpu.test.ts): scatter
 * (surfCfg.w), the wound soft shadow (woundShadowCfg.x) and self-shadow (.z), the ambient bounce
 * (bounceCfg.x = 0 is the flat fill "exactly as before"), and the probe gather
 * (probeCfg.x, probeDynCfg.x/.y). Key light, flashlight beam, level shadow and bodyFlash
 * stay. 'full' binds the body's own uniforms (run 5's behaviour), kept for the A/B bench.
 *
 * The twin's surfCfg.xyz are LIVE look knobs (spec/roughness/fresnel) that the twin must
 * FOLLOW, so only `.w` is zeroed and `sync()` re-copies xyz each frame; the other four
 * overrides are constant, so their sync is nothing.
 */
export function refineTailUniforms(u: MarchUniforms, tail: RefineTail):
  { uniforms: MarchUniforms; sync: () => void } {
  if (tail === 'full') return { uniforms: u, sync: () => {} };
  const s = u.surfCfg.value;
  const surfCfg = uniform(new THREE.Vector4(s.x, s.y, s.z, 0));
  const woundShadowCfg = uniform(new THREE.Vector4(0, u.woundShadowCfg.value.y, 0, 0));
  const bounceCfg = uniform(new THREE.Vector4(0, 1, 1, 1));
  const probeCfg = uniform(new THREE.Vector4(0, 0, 0, 0));
  const probeDynCfg = uniform(new THREE.Vector4(0, 0, 0, 0));
  return {
    uniforms: { ...u, surfCfg, woundShadowCfg, bounceCfg, probeCfg, probeDynCfg },
    sync: () => {
      surfCfg.value.set(u.surfCfg.value.x, u.surfCfg.value.y, u.surfCfg.value.z, 0);
    },
  };
}

/**
 * Swizzle accessors on a wgslFn result.
 *
 * three 0.185 types wgslFn's return as a plain Node, which has no `.xyz` or
 * `.w` on it even though the node system supplies them at runtime. Casting
 * through a named shape keeps the two uses below honest about what they
 * expect, rather than scattering `as any` at each call site.
 */
type Swizzled = { xyz: unknown; w: unknown };

/** The level-shadow TextureNode createMarchMaterial attaches to its material
 *  (perf round 2 task 7). `.value` is rebound to the twin light's real
 *  depthTexture once three has rendered it — the same live-rebind mechanism
 *  as setFaceTexture. */
interface MaterialWithLevelShadowTex {
  levelShadowTex: { value: THREE.Texture };
}
interface MaterialWithSegmentVolume {
  segVolumeAtlas: { value: THREE.Texture };
  segVolumeMeta: { value: THREE.Texture };
}
/** Surface-mode march materials carry the packed emission-class uniform
 *  (M2 task 2): base class + shadow receiver bit, flippable at runtime via
 *  `.value` without rebuilding the pipeline. `surfaceKind` is the same
 *  value, frozen at construction, for route diagnostics. */
export interface MaterialWithSurfaceClass {
  surfaceClass: { value: number };
  surfaceKind: number;
}
/** The same handle, as the view exposes it. */
export interface LevelShadowTexHandle {
  value: THREE.Texture;
}

/**
 * Builds the marching material for one data texture + uniform set.
 *
 * Shared by the body and by every gib chunk. Both march the identical WGSL, so
 * three hashes them to ONE pipeline and only the bind groups differ — which is
 * what makes a two-dozen-chunk gib explosion affordable on this path.
 */
/**
 * Reads the coarse pass's start distance for this pixel.
 *
 * Deliberately a NEAREST fetch of the tile the pixel falls in: interpolating
 * two tiles would produce a distance neither of them proved safe, which is how
 * a ray ends up starting past geometry and the body develops holes.
 */
const CONE_FETCH_WGSL = /* wgsl */ `fn coneFetch(
  coneTex: texture_2d<f32>,
  screenUV: vec2<f32>,
  enabled: f32
) -> f32 {
  if (enabled < 0.5) { return 0.0; }
  let dims = vec2<f32>(textureDimensions(coneTex, 0));
  let c = clamp(vec2<i32>(floor(screenUV * dims)), vec2<i32>(0, 0), vec2<i32>(dims) - vec2<i32>(1, 1));
  return textureLoad(coneTex, c, 0).x;
}`;
/** Shared with the merged path, which needs the identical NEAREST tile fetch. */
export const coneFetchNode = wgslFn(CONE_FETCH_WGSL);
const coneFetch = coneFetchNode;

/**
 * Reads the occluder pre-pass's distance for this pixel.
 *
 * ZERO IS THE "NOTHING HERE" SENTINEL, and it has to be: the target is cleared
 * to zero, and clamping a ray's tMax to zero would erase the whole layer. A
 * real occluder distance of exactly zero would mean the camera is exactly on
 * the hull surface, which the near plane already excludes.
 */
const OCC_FETCH_WGSL = /* wgsl */ `fn occFetch(
  occTex: texture_2d<f32>,
  screenUV: vec2<f32>,
  enabled: f32
) -> f32 {
  if (enabled < 0.5) { return 1e9; }
  let dims = vec2<f32>(textureDimensions(occTex, 0));
  let hi = vec2<i32>(dims) - vec2<i32>(1, 1);
  let c = clamp(vec2<i32>(floor(screenUV * dims)), vec2<i32>(0, 0), hi);
  // ERODED: the max over this texel and its four DIAGONAL neighbours, and no
  // bound at all if any of them is empty. The march pixel is upscaled (and in
  // field mode woven) onto a footprint about one texel wide, while the kit
  // cloth rasterises at full resolution; a ray clamped because its CENTRE is
  // under cloth would otherwise leave a fringe of background where the
  // footprint pokes out past a cloth edge over flesh (a waistband, a hem). The
  // diagonals bound the footprint's square, so a straight edge crossing it
  // always uncovers one of them. max() of distances is conservative (a later
  // tMax only marches further).
  var v = textureLoad(occTex, c, 0).x;
  let a = textureLoad(occTex, clamp(c + vec2<i32>(-1, -1), vec2<i32>(0, 0), hi), 0).x;
  let b = textureLoad(occTex, clamp(c + vec2<i32>(1, -1), vec2<i32>(0, 0), hi), 0).x;
  let d = textureLoad(occTex, clamp(c + vec2<i32>(-1, 1), vec2<i32>(0, 0), hi), 0).x;
  let e = textureLoad(occTex, clamp(c + vec2<i32>(1, 1), vec2<i32>(0, 0), hi), 0).x;
  if (min(min(v, a), min(b, min(d, e))) <= 0.0) { return 1e9; }
  v = max(max(v, a), max(b, max(d, e)));
  return v;
}`;
export const occFetchNode = wgslFn(OCC_FETCH_WGSL);

/**
 * Reads one of the outer hull's distance targets (shell-hull-outer.ts).
 *
 * ZERO MEANS ABSENT, same contract as the occluder and for the same reason —
 * the targets clear to zero. But unlike the occluder the caller must choose
 * what "the shell is switched off" means per target, because entry and exit
 * want OPPOSITE identities: a disabled entry must read 0 (start at the camera,
 * change nothing) while a disabled exit must read 1e9 (bound nothing). Passing
 * that in as `disabledValue` keeps both in one helper and makes the asymmetry
 * explicit at the two call sites instead of hiding it in a branch.
 */
const SHELL_FETCH_WGSL = /* wgsl */ `fn shellFetch(
  shellTex: texture_2d<f32>,
  screenUV: vec2<f32>,
  enabled: f32,
  disabledValue: f32
) -> f32 {
  if (enabled < 0.5) { return disabledValue; }
  let dims = vec2<f32>(textureDimensions(shellTex, 0));
  let c = clamp(vec2<i32>(floor(screenUV * dims)), vec2<i32>(0, 0), vec2<i32>(dims) - vec2<i32>(1, 1));
  return textureLoad(shellTex, c, 0).x;
}`;
export const shellFetchNode = wgslFn(SHELL_FETCH_WGSL);

/**
 * Reads the accumulated frame state (sdf-layer's `prev` target) for the
 * front-to-back per-body passes (perf round 2 task 5).
 *
 * Returns the RAY DISTANCE to the nearest hit already recorded at this pixel,
 * or 1e9 when nothing is recorded (alpha >= 1.0 is the composite's "nothing
 * here" sentinel; the target clears to it) or when the gate is off — both
 * identities, so a march built without a prev source is bit-identical.
 *
 * Alpha holds WebGPU clip depth in [0,1] from three's perspective projection,
 * depth = far*(z-near)/((far-near)*z), so z = near*far / (far - depth*(far-near));
 * the ray distance is z over the cosine between the ray and the camera forward
 * axis (t is euclidean; z is the forward-axis distance, z = t*cos).
 */
const PREV_FETCH_WGSL = /* wgsl */ `fn prevFetch(prevTex: texture_2d<f32>, screenUV: vec2<f32>, enabled: f32, near: f32, far: f32, cosRay: f32) -> f32 {
  if (enabled < 0.5) { return 1e9; }
  let dims = vec2<f32>(textureDimensions(prevTex, 0));
  let c = clamp(vec2<i32>(floor(screenUV * dims)), vec2<i32>(0, 0), vec2<i32>(dims) - vec2<i32>(1, 1));
  let depth = textureLoad(prevTex, c, 0).a;
  if (depth >= 1.0) { return 1e9; }
  let z = near * far / max(far - depth * (far - near), 1e-6);
  return z / max(cosRay, 1e-4);
}`;
export const prevFetchNode = wgslFn(PREV_FETCH_WGSL);

/**
 * QUAD empty-tile gate (crowd firefight task 2). `createMarchMaterial` wraps
 * the quad crowd material's march in a TSL Fn whose first statement calls
 * this and discards on a true result, so an empty-tile fragment never
 * evaluates the occ/shell/prev/temporal/depth-pre fetches, the record load or
 * the march. Only the quad crowd material uses it (see the `rays.rayDir`
 * guard); per-body and box materials are byte-identical.
 */
export const quadTileEmptyNode = wgslFn(QUAD_TILE_EMPTY_WGSL);

/** Last FRESH frame's final layer (RGBA, NDC depth in .a, >= 1 = nothing)
 *  plus the inverse view-projection that made it — the temporal
 *  reprojection start's source (plan 2026-09-10). Bound unconditionally;
 *  `cfg.x` gates the fetch, 0 is the bit-identical march. */
export interface LastFrameSource {
  texture: THREE.Texture;
  uniforms: { invVp: ReturnType<typeof uniform>; cfg: ReturnType<typeof uniform> };
}
let fallbackLast: { tex: THREE.DataTexture; invVp: ReturnType<typeof uniform>; cfg: ReturnType<typeof uniform> } | null = null;
/** One shared fallback for views without a source: alpha 1 (nothing here),
 *  identity inverse VP, cfg 0 (never fetched). One texture node per material
 *  is built from it, so the shared-texture collapse trap does not apply. */
function fallbackLastFrame() {
  if (!fallbackLast) {
    const tex = new THREE.DataTexture(new Float32Array([0, 0, 0, 1]), 1, 1, THREE.RGBAFormat, THREE.FloatType);
    tex.needsUpdate = true;
    fallbackLast = { tex, invVp: uniform(new THREE.Matrix4()), cfg: uniform(new THREE.Vector4(0, 0, 0, 0)) };
  }
  return fallbackLast;
}

/** The accumulated-depth gate's input, as the march material needs it. Same
 *  shape as OccluderSource: the texture binds unconditionally, the uniform
 *  gates the fetch. */
export interface PrevSource {
  texture: THREE.Texture;
  uniforms: { enabled: ReturnType<typeof uniform> };
}

/** The outer hull's entry/exit pre-pass output, as the march material needs
 *  it. Same shape as OccluderSource; a distinct type so the two hulls cannot
 *  be passed to each other's parameter by accident — they are opposites. */
export interface ShellSource {
  entry: THREE.Texture;
  exit: THREE.Texture;
  uniforms: { enabled: ReturnType<typeof uniform> };
}

/** The occluder pre-pass's output, as the march material needs it. */
export interface OccluderSource {
  texture: THREE.Texture;
  uniforms: { enabled: ReturnType<typeof uniform> };
}

/**
 * The cone pre-pass's output, as the march material needs it.
 *
 * Built by a factory so the node types stay exact — `wgslFn` takes Nodes, and
 * a hand-written `{ value: number }` does not satisfy it. Same reason
 * MarchUniforms is derived rather than declared.
 */
export function createConeUniforms() {
  return {
    /** Whether the FULL march starts from the pre-pass at all. */
    enabled: uniform(0),
    /** Footprint radius per unit distance for the level being rendered. */
    k: uniform(0.02),
    /** Whether the cone pass itself chains from the coarser level's result. */
    chain: uniform(0),
  };
}
export type ConeUniforms = ReturnType<typeof createConeUniforms>;

export interface ConeSource {
  /** Finest level, read by the full-resolution march. */
  texture: THREE.Texture;
  /**
   * Coarsest level, read by the cone pass itself when chaining.
   *
   * Fixed rather than swapped per pass: pass A simply runs with `chain` at 0
   * and ignores it, so no texture binding has to change between the two.
   */
  coarseTexture: THREE.Texture;
  uniforms: ConeUniforms;
}

/**
 * The quarter-res depth pre-pass's uniforms (close-up task 3). Same shape as
 * the cone's — the texture binds unconditionally, the uniforms gate and size.
 * enabled 0 is the full identity — the pass does not run and the march's
 * fetch hands back 0, which folds away inside the ray start's max().
 */
export function createDepthPreUniforms() {
  return {
    /** ONE vec4 — x enabled, y the coarse block footprint — and NOT two
     *  scalar uniforms composed with vec4(a, b, 0, 0) in the material
     *  literal: a JoinNode over uniform SCALARS breaks three's WGSL
     *  generation (WGSLNodeBuilder.getTypeFromLength null deref), the
     *  console error is easy to miss, and the material falls back to a
     *  pipeline with NO working uniforms — bodies render unlit-black and
     *  every uniform write goes dead (2026-09-05, boot-screenshot bisect).
     *  A vec4 uniform passed WHOLE is the house pattern in this file, and
     *  it is load-bearing. x 0 is the full identity — the pass does not
     *  run and the march's fetch hands back 0, folding away inside the ray
     *  start's max(). y is consumed twice on purpose: the coarse march's
     *  cone radius (the proof's own radius) and the full march's start
     *  backoff (insurance beyond the proof). One number, one source. */
    cfg: uniform(new THREE.Vector4(0, 0, 0, 0)),
  };
}
export type DepthPreUniforms = ReturnType<typeof createDepthPreUniforms>;

/** The quarter-res depth pre-pass's output, as the march material needs it.
 *  Same shape as OccluderSource/ConeSource. */
export interface DepthPreSource {
  texture: THREE.Texture;
  uniforms: DepthPreUniforms;
}

/** Run 5: what the refine twin binds — the march target (400x300 colour + clip depth in
 *  alpha) and the layer's refine uniforms. cfg: x enabled, y reject (march texels),
 *  z normal stencil (output-pixel footprints), w Newton steps. */
export function createRefineUniforms() {
  return {
    cfg: uniform(new THREE.Vector4(0, 1, 0.25, 2)),
    nearFar: uniform(new THREE.Vector2(0.1, 200)),
  };
}
export type RefineUniforms = ReturnType<typeof createRefineUniforms>;
/** The refine twin's bound sources — same shape as DepthPreSource. */
export interface RefineSource {
  texture: THREE.Texture;
  /** The march MRT's normal attachment. Run 5b: its alpha carries the per-body key the
   *  twin's ownership early-out compares against (REFINE_LOOP `nk != myKey`). */
  normalTexture: THREE.Texture;
  uniforms: RefineUniforms;
}

/**
 * The 1×1 depth-prepass texture views bind when their caller passes no
 * DepthPreSource — same contract as fallbackLevelShadowTexture. The binding
 * must exist (MARCH_BODY declares the input), the fetch never reads it:
 * cfg.x 0 returns before the load. Zero-valued so even a stray read is the
 * "no start" identity rather than garbage.
 */
let fallbackDepthPre: THREE.DataTexture | null = null;
let fallbackDepthPreCfg: { value: THREE.Vector4 } | null = null;
let fallbackProbe: THREE.DataTexture | null = null;
/** One zero probe (3 RGBA texels) so views that never build a grid still
 *  bind a well-formed texture; probeCfg.x = 0 means it is never read. */
function fallbackProbeTexture() {
  if (!fallbackProbe) {
    const t = new THREE.DataTexture(new Float32Array(12), 3, 1, THREE.RGBAFormat, THREE.FloatType);
    t.needsUpdate = true;
    fallbackProbe = t;
  }
  return fallbackProbe;
}
function fallbackDepthPreTexture() {
  if (!fallbackDepthPre) {
    const t = new THREE.DataTexture(new Float32Array([0]), 1, 1, THREE.RedFormat, THREE.FloatType);
    t.needsUpdate = true;
    fallbackDepthPre = t;
  }
  return fallbackDepthPre;
}
/** The no-source cfg identity — a shared all-zero vec4 UNIFORM, not a
 *  composed constant node (see createDepthPreUniforms for the JoinNode
 *  trap that forces this shape). */
function fallbackDepthPreUniform() {
  if (!fallbackDepthPreCfg) fallbackDepthPreCfg = uniform(new THREE.Vector4(0, 0, 0, 0));
  return fallbackDepthPreCfg;
}

/** Hull-refine (phase 0): per-fragment ray overrides so the SHIPPED march
 *  does a short band walk from a rasterised hull instead of a proxy-box
 *  march. `worldPos` feeds tMaxBox = length(worldPos - camPos) — pass the
 *  hull point pushed 2*band along the ray to bound the walk; `startT` is
 *  the hull point's own distance; `marchCfg` a separate steps uniform so
 *  the inner view's 96 stays untouched; `side` FrontSide for a hull. */
export interface MarchRayOverride {
  /** THE COMPUTE MARCH: the nodes that stand in for the fragment stage's own (the pixel's screenUV, the camera),
   *  and where the march node is handed back. Absent on every material that is drawn. */
  stage?: MarchStage;
  worldPos: unknown;
  startT: unknown;
  marchCfg: unknown;
  side: THREE.Side;
  /** Optional explicit world ray direction. Per-body/box materials leave this
   *  off and derive it from the fragment's positionWorld; a quad-dispatch
   *  crowd has no meaningful positionWorld (clip-space vertex override) and
   *  passes the reconstructed direction so the depth node and cosRay agree
   *  with the ray the marcher integrates. */
  rayDir?: unknown;
}

/** Builds the march material (depth-writing proxy-box shader). Exported for
 *  the hands view — one material builder, one look.
 *
 *  `volumeTex` (X1.26) may be the raw THREE.Texture (wrapped here in a
 *  texture3D node) or a pre-built texture3D node — the hands view passes its
 *  own node so it can rebind .value between the fallback and a loaded volume
 *  without recompiling a pipeline. */
export function createMarchMaterial(
  dataTex: THREE.Texture | ReturnType<typeof texture>,
  volumeTex: THREE.Texture | ReturnType<typeof texture3D>,
  u: MarchUniforms,
  march = marchBody,
  cone?: ConeSource, occluder?: OccluderSource,
  tiles?: { header: unknown; entries: unknown },
  shell?: ShellSource,
  prev?: PrevSource,
  levelShadow?: { light: THREE.SpotLight },
  rays?: MarchRayOverride,
  depthPre?: DepthPreSource,
  // Hybrid deferred M1 (task 2), POSITIONALLY LAST. 'lit' (the default) is
  // the existing path, byte-identical. 'surface' swaps the entry for
  // sdfSurfaceMarch — SAME signature, so the one binding block below serves
  // both — and replaces the lit outputNode with the four named G-buffer MRT
  // attachments (deferred-sdf.ts). The march argument is ignored in surface
  // mode: the whole point is that no caller-supplied variant of the marcher
  // may diverge from the production trace/material sections.
  output: 'lit' | 'surface' = 'lit',
  // Hybrid deferred M2 (task 2), POSITIONALLY LAST after `output`. Which
  // flashlight shadow map the surface samples — packed into emissionClass.a
  // via encodeSurfaceClass. Ignored in lit mode. Default 'full' keeps the M1
  // encoding (class 2, no bit) exact.
  shadowReceiver?: ShadowReceiver,
  // GPU probe gather dynamic layer (P3/P4): the read-only storage node of
  // the dynamic probe buffer, or the 4-vec4 fallback.
  probeDyn?: unknown,
  // Temporal reprojection start (plan 2026-09-10), POSITIONALLY LAST: last
  // fresh frame's layer + inverse VP + cfg, or the never-fetched fallback.
  lastFrame?: LastFrameSource,
  // Run 5: extra named inputs for an entry whose signature extends MARCH_BODY's
  // (refineBody). Spread LAST into the call object; bound by name like every other
  // input. (The POSITIONALLY LAST notes above are about THIS FUNCTION'S OWN TS
  // parameters — its callers pass them positionally — not the wgslFn call object.)
  extra?: Record<string, unknown>,
  // Run 5, POSITIONALLY LAST: share an EXISTING level-shadow TextureNode instead of
  // building a local one. Per-material nodes drift — the game's per-frame rebind
  // (game-main's `view.levelShadowTex.value = map`) knows only the one node the view
  // publishes, so a twin with its own node stays on the 1x1 fallback, LEVEL_SHADOW
  // returns 0 and the key diffuse+spec vanish. Omitted, the local node is built as
  // before and the main material is unchanged.
  levelShadowTexNodeIn?: ReturnType<typeof texture>,
  // Run 5, POSITIONALLY LAST after levelShadowTexNodeIn: share EXISTING segment-volume
  // nodes. Same drift hazard as the level shadow — the view's setSkeletonVolume rebinds
  // .value on the nodes it knows about, and a twin holding its own pair would keep
  // marching the all-zero fallback atlas. On a volume-backed body that makes mapBody
  // disagree between the two entries and the refine's SDF reject discards every pixel.
  segVolumeAtlasNodeIn?: ReturnType<typeof texture3D>,
  segVolumeMetaNodeIn?: ReturnType<typeof texture>,
  // Crowd stage a, POSITIONALLY LAST: the per-instance record storage node
  // and its config (x = instance count, y = 1 for a crowd material). Omitted,
  // a one-slot fallback record keeps every existing material marching the
  // pre-crowd one-instance field. instCentre/instHalf are the crowd proxy-box
  // overrides; per-body materials bind zero vec3s and instCfg.y 0 ignores them.
  crowd?: {
    inst: CrowdRecords['node']; instCfg: ReturnType<typeof uniform>;
    instCentre?: unknown; instHalf?: unknown;
  },
  // Shared light list (plan 1 task 9), POSITIONALLY LAST: the read-only storage
  // node of the game's one list buffer (ctx.world.light.list.node). Omitted,
  // the zero fallback is bound; u.lightListCfg.x gates every read.
  lightList?: unknown,
) {
  const dataNode = dataTex instanceof THREE.Texture
    ? texture(dataTex)
    : dataTex as ReturnType<typeof texture>;
  const volumeNode = volumeTex instanceof THREE.Texture
    ? texture3D(volumeTex)
    : volumeTex as ReturnType<typeof texture3D>;
  const segFallback = fallbackSegmentVolumeTextures();
  const segVolumeAtlasNode = segVolumeAtlasNodeIn ?? texture3D(segFallback.atlas);
  const segVolumeMetaNode = segVolumeMetaNodeIn ?? texture(segFallback.meta);
  // Hoisted above the march call: the accumulated-depth gate's cosRay reads
  // the same ray the march integrates.
  // The ray's world direction. Per-body/box materials derive it from the
  // fragment's interpolated positionWorld; a quad-dispatch crowd reconstructs
  // it from screenUV and passes it through `rays` (see crowdRayNodes).
  // THE STAGE'S NODES. A drawn material reads the fragment stage's own; the compute twin (rays.stage) brings its
  // pixel and camera as uniforms. Undefined, every name below is the node it always was.
  const st = rays?.stage;
  const stCamPos = (st?.camPos ?? cameraPosition) as typeof cameraPosition;
  const stView = (st?.view ?? cameraViewMatrix) as typeof cameraViewMatrix;
  const stProj = (st?.proj ?? cameraProjectionMatrix) as typeof cameraProjectionMatrix;
  const stNear = (st?.near ?? cameraNear) as typeof cameraNear;
  const stFar = (st?.far ?? cameraFar) as typeof cameraFar;
  const stUV = (st?.screenUV ?? screenUV) as typeof screenUV;
  const rayDir = (rays?.rayDir ?? normalize(sub(positionWorld, stCamPos))) as never;
  /** The ray's cosine against the view axis — one definition, shared by the prev-depth
   *  fetch and (via `extra`) any entry that needs it. */
  const cosRay = mul(stView, vec4(rayDir, 0.0)).z.negate();
  // Level-only shadow map (perf round 2 task 7). The node rides the march's
  // last three slots; its .value starts on the 1×1 fallback whenever the
  // twin light has not rendered yet (shadow.map is null before three's
  // first shadow pass) and is rebound to the real depthTexture per frame by
  // the game page — same rebind-without-recompile mechanism as
  // setFaceTexture below.
  const levelShadowTexNode = levelShadowTexNodeIn ?? texture(
    levelShadow
      ? (levelShadow.light.shadow.map?.depthTexture ?? fallbackLevelShadowTexture())
      : fallbackLevelShadowTexture(),
  );
  const callMarch = (split?: { splitRay: unknown; splitInfo: unknown }, geometry = march, shade = splitComputeFns?.shade) =>
    (split ? shade! : output === 'surface' ? sdfSurfaceMarch : geometry)({
    worldPos: (rays?.worldPos ?? positionWorld) as never,
    camPos: stCamPos,
    data: dataNode,
    volumeTex: volumeNode,
    faceTex: u.faceTex,
    volumeMin: u.volumeMin,
    volumeInvExtent: u.volumeInvExtent,
    volumeWarp: u.volumeWarp,
    volumeClip: u.volumeClip,
    segVolumeAtlas: segVolumeAtlasNode,
    segVolumeMeta: segVolumeMetaNode,
    marchCfg: (rays?.marchCfg ?? u.marchCfg) as never,
    woundCfg: u.woundCfg,
    woundCfg2: u.woundCfg2,
    baseColor: u.baseColor,
    deepColor: u.deepColor,
    charColor: u.charColor,
    lightDir: u.lightDir,
    keyColor: u.keyColor,
    lightCfg: u.lightCfg,
    spotPos: u.spotPos,
    spotAxis: u.spotAxis,
    spotCfg: u.spotCfg,
    // KEYS BIND BY NAME HERE, not by position. three 0.187 resolves every
    // WGSL input through parameters[inputNode.name]
    // (nodes/code/FunctionCallNode.js, generate — proven GPU-free in
    // wgslfn-binding.test.ts), so a key's ORDER in this object cannot
    // misbind it; only the ARRAY form — fn(a, b) — binds positionally, and
    // this call is the object form. The real hazard is a MISSING or MISNAMED
    // key: it binds float(0) with only a console error, GPU-only. (The
    // 2026-09-01 beam fix reordered the two keys right below on an order
    // theory; three 0.185.1 already bound objects by name, so the reorder
    // was not what fixed it.)
    spotCfg2: u.spotCfg2,
    spotColor: u.spotColor,
    surfCfg: u.surfCfg,
    surfCfg2: u.surfCfg2,
    surfCfg3: u.surfCfg3,
    meatCfg: u.meatCfg,
    mottleColor: u.mottleColor,
    fatColor: u.fatColor,
    boneColor: u.boneColor,
    organColor: u.organColor,
    organAmp: u.organAmp,
    visceraColor: u.visceraColor,
    visceraDepth: u.visceraDepth,
    faceCfg: u.faceCfg,
    faceCfg2: u.faceCfg2,
    faceGlowRedOnly: u.faceGlowRedOnly,
    faceCfg3: u.faceCfg3,
    faceProj: u.faceProj,
    faceAtlas: u.faceAtlas,
    headAxes: u.headAxes,
    faceGlowColor: u.faceGlowColor,
    lodCfg: u.lodCfg,
    woundShadowCfg: u.woundShadowCfg,
    bounceCfg: u.bounceCfg,
    boxMin: u.boxMin,
    boxMax: u.boxMax,
    wallNegX: u.wallNegX,
    wallPosX: u.wallPosX,
    wallNegY: u.wallNegY,
    wallPosY: u.wallPosY,
    wallNegZ: u.wallNegZ,
    wallPosZ: u.wallPosZ,
    aaCfg: u.aaCfg,
    debugCfg: u.debugCfg,
    ...(fleshMode ? { fleshMode } : {}),
    ...(woundedLeanMode ? { woundedLeanMode } : {}),
    tileHdr: (tiles?.header ?? fallbackTileBindings().header) as never,
    tileEnt: (tiles?.entries ?? fallbackTileBindings().entries) as never,
    tileCfg: u.tileCfg,
    screenUV: stUV,
    startT: rays
      ? (rays.startT as never)
      : cone
        ? coneFetch({
            coneTex: texture(cone.texture),
            screenUV: stUV,
            enabled: cone.uniforms.enabled,
          })
        : float(0),
    occT: occluder
      ? occFetchNode({
          occTex: texture(occluder.texture),
          screenUV: stUV,
          enabled: occluder.uniforms.enabled,
        })
      : float(1e9),
    // 0 and 1e9 are the no-shell identities — see shellFetch. A material built
    // without a shell source therefore marches exactly as before.
    shellIn: shell
      ? shellFetchNode({
          shellTex: texture(shell.entry),
          screenUV: stUV,
          enabled: shell.uniforms.enabled,
          disabledValue: float(0),
        })
      : float(0),
    shellOut: shell
      ? shellFetchNode({
          shellTex: texture(shell.exit),
          screenUV: stUV,
          enabled: shell.uniforms.enabled,
          disabledValue: float(1e9),
        })
      : float(1e9),
    // Perf round 2 seams. Bound BY NAME (see the KEYS BIND BY NAME note
    // above) — the hazard is a missing key, which binds float(0) with only a
    // console error.
    perfCfg: u.perfCfg,
    // Accumulated-depth gate (perf round 2 task 5), bound BY NAME. 1e9 is
    // the no-gate identity: a material built without a prev source marches
    // exactly as before.
    prevT: prev
      ? prevFetchNode({
          prevTex: texture(prev.texture),
          screenUV: stUV,
          enabled: prev.uniforms.enabled,
          near: stNear,
          far: stFar,
          cosRay,
        })
      : float(1e9),
    // Level-only shadow (perf round 2 task 7), bound BY NAME in the same
    // commit as the WGSL inputs (see the KEYS BIND BY NAME note above).
    levelShadowTex: levelShadowTexNode,
    levelShadowMatrix: u.levelShadowMatrix,
    levelShadowCfg: u.levelShadowCfg,
    // Quarter-res depth prepass (close-up task 3), bound BY NAME in the
    // same commit as the WGSL input (the meltCfg rule). Without a source the
    // fallback 1×1 texture and the all-zero cfg
    // keep the fetch at its "no start" identity — the disabled march is
    // bit-identical, and cfg.y (the block footprint) is only read after the
    // enabled test in DEPTH_PRE_FETCH's consumer.
    depthPreTex: texture(depthPre ? depthPre.texture : fallbackDepthPreTexture()),
    depthPreCfg: (depthPre ? depthPre.uniforms.cfg : fallbackDepthPreUniform()) as never,
    normalGradientCfg: u.normalGradientCfg,
    // Static probe grid (lighting P3 step 1), bound BY NAME in the same
    // commit as the WGSL inputs (the meltCfg rule). probeCfg.x = 0 keeps
    // every view that does not build a grid bit-identical.
    probeTex: u.probeTex,
    probeMin: u.probeMin,
    probeInvExtent: u.probeInvExtent,
    probeDims: u.probeDims,
    probeCfg: u.probeCfg,
    // Flashlight bounce spot (P4 step 1), bound BY NAME in the same commit
    // as the WGSL inputs.
    bounceSpotPos: u.bounceSpotPos,
    bounceSpotNormal: u.bounceSpotNormal,
    bounceSpotRadiance: u.bounceSpotRadiance,
    bounceSpotCfg: u.bounceSpotCfg,
    // GPU probe gather dynamic layer, bound BY NAME in the same commit as
    // the WGSL inputs.
    probeDyn: (probeDyn ?? fallbackProbeDyn()) as never,
    probeDynCfg: u.probeDynCfg,
    // Temporal reprojection start, bound BY NAME in the same commit as the
    // WGSL inputs.
    lastTex: texture(lastFrame ? lastFrame.texture : fallbackLastFrame().tex),
    lastInvVp: lastFrame ? lastFrame.uniforms.invVp : fallbackLastFrame().invVp,
    temporalCfg: lastFrame ? lastFrame.uniforms.cfg : fallbackLastFrame().cfg,
    // Crowd stage a — the tail order is ..., temporalCfg, inst, instCfg,
    // instCentre, instHalf. An unbound declared storage input reads as a null
    // pointer and the pipeline dies, so the fallback record is always bound.
    inst: (crowd?.inst ?? fallbackCrowdRecords().node) as never,
    instCfg: crowd?.instCfg ?? fallbackInstCfg(),
    instCentre: (crowd?.instCentre ?? fallbackInstCentre()) as never,
    instHalf: (crowd?.instHalf ?? fallbackInstHalf()) as never,
    // BURNING BODY (flame lab), bound BY NAME in the same commit as the
    // WGSL inputs (the meltCfg rule). All-zero burnCfg keeps every view that
    // does not ignite bit-identical.
    burnCfg: u.burnCfg,
    burnNoiseScale: u.burnNoiseScale,
    burnRiseSpeed: u.burnRiseSpeed,
    burnCharPatch: u.burnCharPatch,
    burnFireGain: u.burnFireGain,
    burnFireCoverage: u.burnFireCoverage,
    burnSkeleton: u.burnSkeleton,
    burnSkeletonDepth: u.burnSkeletonDepth,
    // SHARED LIGHT LIST (plan 1 task 9), bound BY NAME in the same commit
    // as the WGSL inputs. The
    // storage node is ALWAYS bound (the zero fallback when this view has no
    // list); lightListCfg.x = 0 keeps the old key path.
    lightListCfg: u.lightListCfg,
    lightList: (lightList ?? fallbackLightListNode()) as never,
    // BODY NORMAL MAP, bound BY NAME in the same commit as the WGSL inputs.
    // bodyNormCfg.x = 0 (every body without a map) skips the block.
    bodyNormTex: u.bodyNormTex,
    bodyNormCfg: u.bodyNormCfg,
    bodyNormAxis: u.bodyNormAxis,
    ...(extra ?? {}),
    // Geometry already consumed the occluder, shell and previous-depth taps.
    ...(split ? { ...split, occT: float(1e9), shellIn: float(0), shellOut: float(1e9), prevT: float(1e9) } : {}),
  }) as unknown as Swizzled;

  // QUAD EMPTY-TILE GATE (crowd firefight cost, task 2). The quad crowd
  // material rasterises the union rect and discards on an empty tile, but
  // INSIDE MARCH_TRACE_SETUP that discard runs after the material's
  // occ/shell/prev/temporal/depth-pre fetches have evaluated (they are call
  // arguments) and after the record load. Wrapping the whole march in a TSL
  // Fn whose FIRST statement reads this pixel's tile header and discards
  // moves the gate ahead of every one of them; the existing `gTileN < 0.5`
  // discard inside the trace stays and still covers tiles-off callers. Only
  // the quad crowd material (the sole caller with an explicit `rays.rayDir`)
  // takes this path — per-body and box materials generate byte-identical
  // source.
  let marched: Swizzled;
  if (rays?.rayDir !== undefined && tiles) {
    const gateInstCfg = (crowd?.instCfg ?? fallbackInstCfg()) as unknown as {
      y: { greaterThan: (v: number) => { and: (b: unknown) => { and: (c: unknown) => unknown } } };
    };
    const tileEmpty = quadTileEmptyNode({
      tileHdr: tiles.header as never,
      tileCfg: u.tileCfg as never,
      screenUV: stUV,
    });
    // THE COMPUTE MARCH has no discard: the kernel takes the same gate as a condition and skips the march.
    if (st) {
      marched = callMarch();
      const split = splitComputeFns;
      st.capture({
        marched,
        split: split && {
          original: split.original && {
            marched: callMarch(undefined, split.original as unknown as typeof marchBody),
            enabled: () => !optimizedMarch,
          },
          mesh: {
            marched: callMarch(undefined, split.mesh as unknown as typeof marchBody),
            shade: (splitRay, splitInfo) =>
              callMarch({ splitRay, splitInfo }, march, split.meshShade),
            enabled: () => (!woundedLeanMode || Number(woundedLeanMode.value) > 0.5) &&
              u.normalGradientCfg.value.z === 0 && u.normalGradientCfg.value.y === 0 && u.debugCfg.value.x !== 12,
          },
          info: (dep) => split.info({ dep: dep as never }),
          shade: (splitRay, splitInfo) => callMarch({ splitRay, splitInfo }),
        },
        emptyTile: (gateInstCfg.y.greaterThan(1.5).and(u.tileCfg.x.greaterThan(0.5)).and(tileEmpty as never)),
        discarded: (dep: unknown) => marchComputeEntry().discardRead({ dep: dep as never }),
      } as MarchComputeNodes);
    } else marched = Fn(() => {
      If(
        (gateInstCfg.y.greaterThan(1.5).and(u.tileCfg.x.greaterThan(0.5)).and(tileEmpty as never)) as never,
        () => { Discard(); },
      );
      return callMarch();
    })() as unknown as Swizzled;
  } else {
    marched = callMarch();
  }

  const material = new MeshBasicNodeMaterial();
  material.side = rays?.side ?? THREE.BackSide;

  /** The level-shadow TextureNode this material binds, exposed for the
   *  owner's per-frame rebind (see the comment at its creation). */
  (material as unknown as MaterialWithLevelShadowTex).levelShadowTex =
    levelShadowTexNode as unknown as { value: THREE.Texture };
  (material as unknown as MaterialWithSegmentVolume).segVolumeAtlas =
    segVolumeAtlasNode as unknown as { value: THREE.Texture };
  (material as unknown as MaterialWithSegmentVolume).segVolumeMeta =
    segVolumeMetaNode as unknown as { value: THREE.Texture };

  // Depth from the marched hit, so the body composites with real geometry.
  // WebGPU clip z is already [0,1] — no `* 0.5 + 0.5` remap, unlike the GLSL.
  //
  // SURFACE MODE (hybrid deferred M1 task 2): the trace result is cached with
  // toVar so the whole fragment — three MRT readbacks, the surfaceDepth
  // attachment and this depthNode — evaluates the march ONCE. The readbacks
  // additionally take the cached result as an input (the `dep` parameter in
  // deferred-sdf.ts), which is what orders their global reads AFTER the trace
  // write in the generated WGSL; toVar alone does not prove that ordering.
  const tracedHit = output === 'surface'
    ? (marched as unknown as { toVar: (name: string) => Swizzled }).toVar('sdfTrace')
    : marched;
  const hitPos = add(stCamPos, mul(rayDir, tracedHit.w as never));
  const clip = mul(stProj, mul(stView, vec4(hitPos, 1.0)));
  const depth = clip.z.div(clip.w);

  if (output === 'surface') {
    // The four named attachments (deferred-surface.ts) via the material-level
    // mrtNode — the same mechanism as the task-1 mesh producer. depthNode
    // keeps the REAL traced hit depth in the hardware depth buffer, so the
    // proxy box depth-tests exactly as the lit path does. No colorNode/
    // outputNode: with a material mrtNode the output struct IS the MRT (the
    // task-1 note on MRTNode.js), and the deferred SDF target has no legacy
    // depth-alpha channel to feed.
    //
    // M2 task 2: the class channel is an UNLIT UNIFORM seeded from the
    // shadowReceiver option (default keeps the M1 encoding exactly), exposed
    // on the material so a caller can flip a body's receiver without
    // rebuilding the pipeline. The tail still writes the plain flesh class
    // into the private global; the emission readback substitutes this value.
    const surfaceClass = uniform(encodeSurfaceClass(SURFACE_CLASS_FLESH, shadowReceiver ?? 'full'));
    material.mrtNode = sdfSurfaceMrtNodes(tracedHit, depth, surfaceClass) as never;
    material.depthNode = depth;
    material.depthWrite = true;
    (material as unknown as MaterialWithSurfaceClass).surfaceClass = surfaceClass;
    (material as unknown as { surfaceKind: number }).surfaceKind = surfaceClass.value;
    return material;
  }

  material.colorNode = vec4(marched.xyz as never, 1.0);
  // NEAR-MISS EDGE: a miss that writes (w < 0, MARCH_TRACE_POST) takes a hardware depth in
  // [1 - 1e-5, 1 - 2e-6), nearer miss (smaller x) lower, so under LessEqual every hit beats every miss
  // and overlapping boxes keep the closest approach. Its alpha stays the 1.0 "nothing here" sentinel.
  // For every hit (w = t >= 0) both selects return `depth` unchanged.
  const missEdge = (marched.w as unknown as { lessThan: (v: number) => unknown }).lessThan(0);
  material.depthNode = select(missEdge as never, float(1 - 1e-5).add(mul((marched as unknown as { x: unknown }).x as never, 5e-7) as never), depth) as never;
  material.depthWrite = true;

  // Depth goes out in ALPHA as well as to depthNode, via `outputNode`.
  //
  // It has to be outputNode and not colorNode: three builds `DiffuseColor =
  // vec4(colorNode.xyz, 1.0)` and then forces `DiffuseColor.w = 1.0` again for
  // an opaque material, so an alpha written through colorNode never reaches
  // the target. That cost a pass where the composite discarded every pixel and
  // no body appeared at all. outputNode replaces the final RGBA outright.
  //
  // The alpha copy is what lets the half-resolution SDF layer composite: its
  // pass renders into a float target, and the composite reads depth straight
  // back out of the colour it already samples. Attaching a DepthTexture and
  // sampling it as `texture_depth_2d` was the first attempt and read as "near"
  // everywhere, so the quad passed the depth test across the whole screen and
  // painted out the floor. Depth in a float alpha channel has no such
  // ambiguity, and FloatType keeps it exact rather than quantised to 8 bits.
  //
  // Harmless when the material draws straight to the canvas: it is opaque, so
  // the framebuffer alpha is never read.
  material.outputNode = vec4(marched.xyz as never, select(missEdge as never, float(1), depth) as never);
  return material;
}

/** What a crowd type needs back from its one material pair. */
export interface CrowdMaterialHandles {
  material: MeshBasicNodeMaterial;
  depthPreMaterial: MeshBasicNodeMaterial;
  /** Rebinds the shared sampled-skeleton atlas/meta on BOTH materials — same
   *  drift hazard the per-body twins have (see createMarchMaterial's tail). */
  setSkeletonVolume(atlas: THREE.Texture, meta: THREE.Texture): void;
  /** The quad dispatch's NDC rasterisation rect — the SAME uniform node the
   *  lit material and its depth-pre twin read. Undefined on the box material. */
  quadRect?: { value: THREE.Vector4 };
  /** THE COMPUTE MARCH (?marchcompute, quad dispatch with tile lists only): wires the SAME march call this
   *  material makes onto a compute stage's nodes, and hands the march node back through stage.capture. */
  buildCompute?: (stage: MarchStage, ray: { worldPos: unknown; rayDir: unknown }) => void;
  /** The quad's clip-space vertex node, for the material that copies the compute march's result. */
  quadClip?: unknown;
}

/** TSL's `attribute` factory is untyped at runtime; this names the node
 *  shape the crowd material's `iCentre`/`iHalf` attributes are used as. */
type Vec3Node = ReturnType<typeof vec3>;

/**
 * The sampled start/early-out sources a crowd material must bind to stay
 * bit-identical to the per-body material it replaces. The per-body view binds
 * every one of these (GpuViewOpts); a crowd material that omits them marches
 * from a different start, so even a lone body stops matching. `levelShadow` is
 * deliberately absent: the crowd material builds its own node and publishes it
 * through CrowdMaterialHandles for the game's per-frame rebind.
 */
export interface CrowdMaterialSources {
  occluder?: OccluderSource;
  shell?: ShellSource;
  prev?: PrevSource;
  depthPre?: DepthPreSource;
  lastFrame?: LastFrameSource;
  probeDyn?: { node: unknown };
  /** The shared light list's storage node (plan 1 task 9). Undefined = fallback. */
  lightList?: { node: unknown };
}

/**
 * Crowd stage a (task 7c): copy every per-instance uniform into a record slot.
 * ONE writer for every view that marches a record (the per-body view, the FPV
 * hands, the hull refine through its inner view, and the shared chunk
 * material), so the record layout cannot drift between them.
 *
 * `band` overrides the data-texture row band the record points at. The default
 * (undefined -> slot * DATA_ROWS) is the banded-atlas case. Chunks bind their
 * OWN single-band DataTexture per draw and share only the record buffer, so
 * they pass band 0 — their slot indexes the record, not a band.
 */
/** The wound count a body's record carries. With boxes in the baked wound volume and NO wound on the list it is
 *  0.75: the list's loops still run zero times (they take i32 of it), and the lean walk's test (lean-walk.wgsl.ts,
 *  "wound count < 0.5") fails, so the body is marched by mapBody, which reads the boxes. At 0 the lean field drew
 *  such a body with its craters' colour and none of their shape. */
export function recordWoundCount(u: { woundCfg: { value: { x: number } }; woundVolumeOn?: { value: number } }): number {
  return u.woundCfg.value.x > 0 ? u.woundCfg.value.x : (u.woundVolumeOn?.value ? 0.75 : 0);
}

export function writeViewRecord(
  records: CrowdRecords, slot: number, u: MarchUniforms, centre: THREE.Vector3, band?: number,
  split?: SplitWarp | SlicePlane | null,
): void {
  records.write(slot, {
    counts: u.counts.value.toArray(), counts2: u.counts2.value.toArray(),
    woundBound: u.woundBound.value.toArray(), bodyAnchor: u.bodyAnchor.value.toArray(),
    windDrift: u.windDrift.value.toArray(), meltCfg: u.meltCfg.value.toArray(),
    bodyFlash: u.bodyFlash.value.toArray(),
    noiseShift: [u.faceCfg3.value.z, u.lodCfg.value.z, u.faceCfg3.value.w], bodyYaw: u.lodCfg.value.z,
    headCentre: u.headCentre.value.toArray(), woundCount: recordWoundCount(u),
    headQuat: u.headQuat.value.toArray(), volumePose0: u.volumePose0.value.toArray(),
    volumePose1: u.volumePose1.value.toArray(),
    bodyCentre: centre.toArray(), variantSeed: 0, bodyHalf: u.bodyHalf.value.toArray(),
    damageRevision: 0,
    // The per-instance half of the rupture material ramp: `lodCfg.w` is a
    // per-VIEW uniform, and the crowd shares one material, so the only way a
    // doomed body can wear the gore the chunks wear is through its own record.
    gore: u.lodCfg.value.w,
    eyeMask: u.faceEyeMask.value.toArray(),
    // The per-instance half of the burn ramp, for the same reason as `gore`:
    // burnCfg is per VIEW and the crowd shares one material.
    burn: u.burnCfg.value.x, burnSec: u.burnCfg.value.y, charAmount: u.burnCfg.value.z,
    // The body's light picks ride its record (REC_LIGHTS): every SDF view is a
    // crowd slot, so this is the one path to the march for single actors too.
    lights: u.bodyLights.value.toArray(),
    split,
    // The body normal map's placement (setBodyNormal writes it to bodyNormCfg.yzw): per body, because the crowd
    // shares one copy of the uniforms (REC_NMAP_ORIGIN).
    nmapOrigin: [u.bodyNormCfg.value.y, u.bodyNormCfg.value.z, u.bodyNormCfg.value.w],
    // The face sheet's head size (setHeadShape writes it every frame): per body for the same reason (REC_HEAD_AXES).
    headAxes: u.headAxes.value.toArray(),
  }, band);
}

/**
 * The full-screen-quad ray reconstruction (stage a-2). PlaneGeometry(2, 2)
 * spans clip xy in [-1, 1]; z = w = 1 places the quad on the far plane so it
 * never clips, and the marcher writes the real hit depth through depthNode.
 * `screenUV` is three's screenCoordinate/screenSize — origin TOP-left, y down
 * — so NDC.y = 1 - 2 uv.y, the same flip the tile binner uses (see
 * tile-cull.ts). `worldPos` is the true far-plane point, which makes the march's
 * `tMax = length(worldPos - camPos)` the pixel's actual far distance.
 *
 * Stage a-2 (3): the quad no longer spans the whole screen. `quadRect` is the
 * union NDC rect of the type's visible instances (crowdScreenRect, CPU); the
 * clip vertex maps the unit plane into it. The fragment's ray still comes from
 * screenUV (the real pixel), so shrinking the quad only reduces the pixels the
 * material runs for — every pixel inside is identical. The lit material and its
 * depth-pre twin share this one uniform.
 */
function crowdRayNodes() {
  const quadRect = uniform(new THREE.Vector4(-1, -1, 1, 1));
  const uv2 = positionGeometry.xy.mul(0.5).add(0.5);
  const clip = vec4(
    mix(quadRect.x, quadRect.z, uv2.x),
    mix(quadRect.y, quadRect.w, uv2.y),
    float(1.0), float(1.0),
  );
  const ndc = vec4(
    screenUV.x.mul(2).sub(1),
    float(1).sub(screenUV.y).mul(2).sub(1),
    float(1.0), float(1.0),
  );
  const view = cameraProjectionMatrixInverse.mul(ndc);
  const viewFar = view.xyz.div(view.w);
  const farWorld = cameraWorldMatrix.mul(vec4(viewFar, float(1.0))).xyz;
  return { clip, worldPos: farWorld, rayDir: normalize(farWorld.sub(cameraPosition)), quadRect };
}

/**
 * Crowd stage a (Task 5): the ONE material pair a character type draws every
 * instance with. A thin wrapper around createMarchMaterial that
 *
 *   (i)  places the unit proxy box per instance — positionNode reads the
 *        per-instance `iCentre` / `iHalf` interleaved attributes;
 *   (ii) passes the same two attributes as the WGSL `instCentre` / `instHalf`
 *        box-entry overrides (instCfg.y = 1 selects them in MARCH_TRACE_SETUP);
 *   (iii) binds the type's shared record buffer and tile header/entry nodes;
 *   (iv) builds the quarter-res depth-prepass twin on the same record path.
 *
 * The fragment's `startT` still comes from its own box face, so a lone body is
 * bit-identical to the per-body material; the fold set is the tile list.
 */
export function createCrowdMaterial(
  dataTex: THREE.Texture,
  u: MarchUniforms,
  crowd: { inst: CrowdRecords['node']; instCfg: ReturnType<typeof uniform> },
  tiles?: ComputeTileBinding,
  sources?: CrowdMaterialSources,
  dispatch: 'boxes' | 'quad' = 'boxes',
  // Quad dispatch builds a SECOND material pair per type; handing it the box
  // pair's level-shadow node keeps the game's single per-frame rebind reaching
  // whichever dispatch is active (a private node would stay on the fallback).
  sharedLevelShadowTex?: ReturnType<typeof texture>,
  // EARLY-Z (spec 2026-10-01 D2-D4), POSITIONALLY LAST. `front: true` builds the
  // front-face, conservative-depth twin of the boxes material. Omitted: unchanged.
  // With dispatch 'quad' it is silently ignored (the quad has no front face to proxy).
  earlyz?: { front: boolean },
): CrowdMaterialHandles {
  const quad = dispatch === 'quad';
  const earlyzFront = earlyz?.front === true && !quad;
  // Box: a [-1, 1]^3 BoxGeometry scaled by the instance's half extents and
  // moved to its centre — the iCentre/iHalf attributes ARE the box-entry
  // override the shader reads. Quad: the plane carries no such attributes, so
  // bind zero vec3 uniforms; MARCH_TRACE_SETUP still evaluates the box branch
  // but selects the tile-sphere entry in quad mode, so the zeros never become
  // the march's entry.
  const instCentre = (quad
    ? uniform(new THREE.Vector3(0, 0, 0))
    : attribute('iCentre', 'vec3')) as unknown as Vec3Node;
  const instHalf = (quad
    ? uniform(new THREE.Vector3(0, 0, 0))
    : attribute('iHalf', 'vec3')) as unknown as Vec3Node;
  const positionNode = instCentre.add(positionGeometry.mul(instHalf));
  const quadNodes = quad ? crowdRayNodes() : undefined;
  // The march body is NOT edited: the override hands it the ANALYTIC box exit as
  // worldPos, so ray-window's tMaxBox = length(worldPos - camPos) is the exit the back
  // face used to give it (the hull-refine-view.ts pattern). startT 0 and the type's own
  // marchCfg are exactly what the boxes path passes when `rays` is undefined (no cone).
  // Do NOT add `rayDir` here: `rays?.rayDir !== undefined && tiles` (createMarchMaterial)
  // switches to the quad empty-tile gate path.
  const frontRays: MarchRayOverride | undefined = earlyzFront
    ? {
        worldPos: (earlyzBoxExitFn ??= wgslFn(EARLYZ_BOX_EXIT_WGSL))({
          camPos: cameraPosition,
          rd: normalize(sub(positionWorld, cameraPosition)),
          centre: instCentre,
          halfExt: instHalf,
        }),
        startT: float(0),
        marchCfg: u.marchCfg,
        side: THREE.FrontSide,
      }
    : undefined;
  const volumeTex = fallbackCrowdVolumeTexture();
  const segFallback = fallbackSegmentVolumeTextures();
  const depthSegAtlasNode = texture3D(segFallback.atlas);
  const depthSegMetaNode = texture(segFallback.meta);

  const material = createMarchMaterial(
    dataTex, volumeTex, u,
    marchBody,
    undefined, sources?.occluder,
    tiles ? { header: tiles.headerNode, entries: tiles.entryNode } : undefined,
    sources?.shell, sources?.prev, undefined,
    quadNodes
      ? {
          worldPos: quadNodes.worldPos,
          rayDir: quadNodes.rayDir,
          startT: float(0),
          marchCfg: u.marchCfg,
          side: THREE.DoubleSide,
        }
      : frontRays,
    sources?.depthPre, 'lit', undefined,
    sources?.probeDyn?.node, sources?.lastFrame,
    undefined,
    sharedLevelShadowTex,
    undefined, undefined,
    { inst: crowd.inst, instCfg: crowd.instCfg, instCentre, instHalf },
    sources?.lightList?.node,
  );
  if (quad) {
    // Full-screen quad: the raw clip-space vertex; the ray override above
    // carries worldPos/rayDir to the march and to the depth node.
    material.vertexNode = quadNodes!.clip as never;
  } else {
    material.positionNode = positionNode as never;
  }
  // D3: front material only. The clamp keeps the `greater` promise; the property is
  // what the r186 builder patch keys on (earlyz/conservative-depth-patch.ts).
  if (earlyzFront) applyConservativeDepth(material);

  const depthPreCfg = sources?.depthPre ? sources.depthPre.uniforms.cfg : createDepthPreUniforms().cfg;
  const depthPreT = depthPreMarch({
    worldPos: (quad ? quadNodes!.worldPos : positionWorld) as never,
    camPos: cameraPosition,
    data: texture(dataTex),
    volumeTex: texture3D(volumeTex),
    volumeMin: u.volumeMin,
    volumeInvExtent: u.volumeInvExtent,
    volumeWarp: u.volumeWarp,
    volumeClip: u.volumeClip,
    segVolumeAtlas: depthSegAtlasNode,
    segVolumeMeta: depthSegMetaNode,
    marchCfg: u.marchCfg,
    woundCfg: u.woundCfg,
    woundCfg2: u.woundCfg2,
    depthPreCfg,
    perfCfg: u.perfCfg,
    inst: crowd.inst as never,
    instCfg: crowd.instCfg,
    aaCfg: u.aaCfg,
  }) as unknown as { div: (d: unknown) => unknown };
  const depthPreMaterial = new MeshBasicNodeMaterial();
  if (quad) {
    depthPreMaterial.vertexNode = quadNodes!.clip as never;
    depthPreMaterial.side = THREE.DoubleSide;
  } else {
    // Dilated for the miss cull (depthPreMarginAt); margin 0 while the cull is off.
    const mCrowd = depthPreMarginAt(depthPreCfg, positionNode).mul((depthPreCfg as unknown as { z: unknown }).z);
    depthPreMaterial.positionNode = instCentre.add(positionGeometry.mul(instHalf.add(vec3(mCrowd as never).mul(2.0) as never))) as never;
    depthPreMaterial.side = THREE.BackSide;
  }
  // FOG STAYS OFF: this material writes a distance through the main scene, and
  // scene fog would smoothstep-mix it toward fogColor (see the per-body twin).
  depthPreMaterial.fog = false;
  depthPreMaterial.outputNode = vec4(depthPreT as never, 0, 0, 1);
  depthPreMaterial.depthNode = depthPreDepthNode(depthPreT) as never;
  depthPreMaterial.depthWrite = true;
  depthPreMaterial.depthTest = true;

  const mainSegVolume = material as unknown as MaterialWithSegmentVolume;
  return {
    material,
    depthPreMaterial,
    quadRect: quad
      ? (quadNodes!.quadRect as unknown as { value: THREE.Vector4 })
      : undefined,
    quadClip: quad ? quadNodes!.clip : undefined,
    // The compute twin binds what the drawn material binds, argument for argument, and SHARES its level-shadow and
    // segment-volume nodes: the owner rebinds those per frame through the drawn material only.
    buildCompute: quad && MARCH_COMPUTE && tiles
      ? (stage, ray) => {
          createMarchMaterial(
            dataTex, volumeTex, u,
            marchComputeEntry().march as unknown as typeof marchBody,
            undefined, sources?.occluder,
            { header: tiles.headerNode, entries: tiles.entryNode },
            sources?.shell, sources?.prev, undefined,
            { stage, worldPos: ray.worldPos, rayDir: ray.rayDir, startT: float(0), marchCfg: u.marchCfg, side: THREE.DoubleSide },
            sources?.depthPre, 'lit', undefined,
            sources?.probeDyn?.node, sources?.lastFrame,
            undefined,
            (material as unknown as MaterialWithLevelShadowTex).levelShadowTex as never,
            mainSegVolume.segVolumeAtlas as never, mainSegVolume.segVolumeMeta as never,
            { inst: crowd.inst, instCfg: crowd.instCfg, instCentre, instHalf },
            sources?.lightList?.node,
          );
        }
      : undefined,
    setSkeletonVolume(atlas, meta) {
      mainSegVolume.segVolumeAtlas.value = atlas;
      mainSegVolume.segVolumeMeta.value = meta;
      (depthSegAtlasNode as unknown as { value: THREE.Texture }).value = atlas;
      (depthSegMetaNode as unknown as { value: THREE.Texture }).value = meta;
    },
  };
}

/** Per-object inputs consumed by the one NodeMaterial shared by every gib.
 *
 * Three's object uniform group is rewritten before each draw. The update
 * callbacks below select this state from the mesh currently being rendered,
 * so simultaneous chunks share the expensive node graph while retaining
 * exclusive textures and values. */
interface ChunkMaterialState {
  dataTexture: THREE.Texture;
  volumeTexture: THREE.Texture;
  uniforms: MarchUniforms;
  /** Crowd stage a (task 7c): the shared record slot this chunk writes its
   *  per-instance state into. */
  slot: number;
  /** The record buffer the slot lives in (the shared material's, or a
   *  private one-slot buffer for an isolated chunk view). */
  records: CrowdRecords;
  /** Per-draw base-slot config: x = 1 (one field), z = record slot. */
  instCfg: THREE.Vector4;
}

const CHUNK_MATERIAL_STATE = '__sdfChunkMaterialState';

function chunkMaterialState(object: THREE.Object3D): ChunkMaterialState {
  const state = object.userData[CHUNK_MATERIAL_STATE] as ChunkMaterialState | undefined;
  if (!state) throw new Error('shared chunk material rendered without per-object state');
  return state;
}

type ObjectUpdatedNode = {
  onObjectUpdate(callback: (frame: { object: THREE.Object3D }) => unknown): unknown;
};

function bindObjectValue<T>(node: T, value: (state: ChunkMaterialState) => unknown): T {
  (node as unknown as ObjectUpdatedNode).onObjectUpdate(
    ({ object }) => value(chunkMaterialState(object)),
  );
  return node;
}

/** A single externally-owned march material for every simultaneously-live
 * gib chunk. Creating a fresh NodeMaterial per chunk makes Three rebuild the
 * complete WGSL node graph for each render object even when program keys
 * match; this object-update binding keeps that graph singular.
 *
 * M2 task 2: `options` selects the output mode. Surface mode (used by the
 * deferred game) emits the four named G-buffer attachments from the SAME
 * graph — the per-draw data rebinding below is what keeps two differently
 * bound chunks correct under one shared surface material. The per-draw
 * bound nodes are exposed (`dataNode`, `volumeNode`, `uniformNodes`) so a
 * test can perform exactly the rebinding a render performs:
 * `node.update({ object })` is the same callback the renderer invokes. */
export interface SharedChunkGpuMaterial {
  material: MeshBasicNodeMaterial;
  /** The per-draw bound data-texture node. */
  dataNode: { value: THREE.Texture; update: (frame: { object: THREE.Object3D }) => void };
  /** The per-draw bound volume-texture node. */
  volumeNode: { value: THREE.Texture; update: (frame: { object: THREE.Object3D }) => void };
  /** The per-draw bound base-slot node (x=1, z = the object's record slot). */
  instCfgNode: { value: THREE.Vector4; update: (frame: { object: THREE.Object3D }) => void };
  /** The seed uniform NODES — every one rebinds its .value per draw. */
  uniformNodes: MarchUniforms;
  /** Crowd stage a (task 7c): ONE record buffer shared by every chunk view;
   *  each view owns a distinct slot (chunks share the material's `inst` node,
   *  so they cannot own per-chunk buffers). */
  records: CrowdRecords;
  /** Lowest free record slot, or -1 when all `maxChunks` slots are taken. */
  allocSlot(): number;
  freeSlot(slot: number): void;
  dispose(): void;
}

export function createSharedChunkGpuMaterial(
  prev?: PrevSource,
  options?: SurfaceOutputOptions,
  /** Shared light list (plan 1, Task 12): the game's list storage node. Omitted, the zero
   *  fallback (each view's lightListCfg.x then stays 0). */
  lightList?: unknown,
): SharedChunkGpuMaterial {
  // These seeds establish the binding types before any chunk exists. They are
  // never sampled by a chunk draw: every node below swaps to the current
  // mesh's state through onObjectUpdate first.
  const seedFace = blankFaceTexture();
  const seedUniforms = defaultUniforms(seedFace);
  const { tex: seedData } = createDataTexture();
  const seedVolume = createFallbackHandVolumeTexture();
  // Crowd stage a (task 7c): ONE record buffer for every chunk, each chunk at
  // its own slot. Capacity defaults to the crowd maximum; the page passes its
  // own view cap (MAX_CHUNKS) so the pool can never under-allocate.
  const records = createCrowdRecords(options?.maxChunks ?? MAX_CROWD_INSTANCES);
  const freeSlots = new Set<number>();
  for (let i = 0; i < records.capacity; i++) freeSlots.add(i);

  for (const key of Object.keys(seedUniforms) as (keyof MarchUniforms)[]) {
    bindObjectValue(seedUniforms[key], state => state.uniforms[key].value);
  }
  const dataNode = bindObjectValue(texture(seedData), state => state.dataTexture);
  const volumeNode = bindObjectValue(texture3D(seedVolume), state => state.volumeTexture);
  // Per-draw base slot. The chunk's own instCfg vector is returned (never a
  // fresh allocation per draw) so the renderer's uniform write reads it.
  const instCfgNode = uniform(new THREE.Vector4(1, 0, 0, 0));
  bindObjectValue(instCfgNode, state => state.instCfg);
  const material = createMarchMaterial(
    dataNode, volumeNode, seedUniforms,
    undefined, undefined, undefined, undefined, undefined, prev,
    undefined, undefined, undefined, options?.output ?? 'lit', options?.shadowReceiver,
    undefined, undefined, undefined, undefined, undefined, undefined,
    { inst: records.node, instCfg: instCfgNode },
    lightList,
  );

  let disposed = false;
  return {
    material,
    dataNode: dataNode as unknown as SharedChunkGpuMaterial['dataNode'],
    volumeNode: volumeNode as unknown as SharedChunkGpuMaterial['volumeNode'],
    instCfgNode: instCfgNode as unknown as SharedChunkGpuMaterial['instCfgNode'],
    uniformNodes: seedUniforms,
    records,
    allocSlot() { return allocateSlot(freeSlots); },
    freeSlot(slot) {
      if (slot >= 0 && slot < records.capacity) freeSlots.add(slot);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      material.dispose();
      seedData.dispose();
      seedVolume.dispose();
      seedFace.dispose();
    },
  };
}

/**
 * Depth range the cone pass normalises its distance by.
 *
 * Only has to exceed any distance the lab's camera sits at — it exists so the
 * depth test can pick the nearest start, not to be metric. Larger than the
 * camera's far plane would waste precision; smaller would clamp distant starts
 * together and lose the ordering.
 */
export const CONE_DEPTH_RANGE = 32;

/** Allocates the RGBA32F data texture every march reads its field from.
 *  Exported for the FPV hands view, which marches its own small field the
 *  same way (X1.23 task 4) — one copy of the packing machinery. */
export function createDataTexture(stride = BASE_PRIM_STRIDE) {
  // Nearest filtering and no mips: these are DATA, and any interpolation
  // between texels would silently blend one primitive's endpoint into its
  // neighbour's. `stride` is the texture width in prims (validate.ts
  // primStride); every row write below uses it, never MAX_PRIMS.
  const texels = new Float32Array(stride * DATA_ROWS * 4);
  const tex = new THREE.DataTexture(
    texels, stride, DATA_ROWS, THREE.RGBAFormat, THREE.FloatType,
  );
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;

  /** Writes one row of the data texture from a packed Float32Array. */
  function writeRow(row: number, src: Float32Array, count: number, col = 0) {
    const base = row * stride * 4 + col * 4;
    for (let i = 0; i < count * 4; i++) texels[base + i] = src[i]!;
  }
  return { tex, texels, writeRow, stride };
}

/**
 * Writes the wound rows. Shared by the body and by a chunk's torn end, which
 * is itself just a single blast wound parked where the limb came away.
 * meta texel = (type, age, rimSplayScale, rimOffsetScale; a CUT wound (flag 32) carries its sag in .w instead); the scale slots
 * default to 1 so callers that pass nothing (chunk torn ends) keep the global
 * woundCfg rim settings unchanged.
 * Exported for the hands view, which owns its own (splash-wound) ring, and for
 * the humanoid view, whose data texture uses a different stride and wound rows
 * (Task 9 — the texel layout is identical, only the clamp/rows/stride differ).
 */
export interface WriteWoundsLayout {
  /** Clamp on the number of slots written (was MAX_WOUNDS). */
  maxWounds?: number;
  /** Row index for the wound world-position texels (was ROW_WOUND). */
  woundRow?: number;
  /** Row index for the wound meta texels (was ROW_WOUND_META). */
  metaRow?: number;
  /** Row index for the depth-slab cap texels (was ROW_WOUND_CAP). */
  capRow?: number;
  /** Row index for the per-wound flag texels (was ROW_WOUND_FLAGS). */
  flagsRow?: number;
  /** Row index for the cut texels (was ROW_WOUND_CUT). */
  cutRow?: number;
  /** Data-texture column stride (default BASE_PRIM_STRIDE, the width of a
   *  createDataTexture() texture — NOT MAX_PRIMS, which is only the ceiling). */
  stride?: number;
}

/** ROW_WOUND_FLAGS.x integer-part bits (the WGSL readers test `i32(flags.x) & bit`). */
export const WOUND_FLAG = { cavity: 1, hole: 2, decal: 4, tear: 8, wetLip: 16, cut: 32, crown: 64, sawn: 128, live: 256 } as const;

/** The integer part of ROW_WOUND_FLAGS.x for one wound. The threat mask rides the
 *  fraction (see writeWounds), so this stays an integer <= 511. Bit 6 (crown) is the crown spike's (march/crown-flag.ts):
 *  only a ?crown page's splash round sets it, and only a ?crown shader reads it. Bits 7 and 8 (sawn, live) are the
 *  chainsaw cut's (march/saw-walls.ts). */
export function woundFlagBits(f: { cavity?: boolean; hole?: boolean; decal?: boolean; tear?: boolean; wetLip?: boolean; cut?: boolean; crown?: boolean; sawn?: boolean; live?: boolean }): number {
  return (f.cavity ? WOUND_FLAG.cavity : 0) + (f.hole ? WOUND_FLAG.hole : 0)
    + (f.decal ? WOUND_FLAG.decal : 0) + (f.tear ? WOUND_FLAG.tear : 0)
    + (f.wetLip ? WOUND_FLAG.wetLip : 0) + (f.cut ? WOUND_FLAG.cut : 0) + (f.crown ? WOUND_FLAG.crown : 0)
    + (f.sawn ? WOUND_FLAG.sawn : 0) + (f.live ? WOUND_FLAG.live : 0);
}

export function writeWounds(
  texels: Float32Array,
  worldPositions: Vec3[], radii: number[], types: number[], ages: number[],
  splayScales?: number[], offsetScales?: number[],
  layout: WriteWoundsLayout = {},
  /** Depth-slab caps (ROW_WOUND_CAP: inward normal + depth). Omitted or
   *  null per wound = uncapped sphere — the row is left at whatever it held
   *  (zeroed at allocation; applyWounds treats w <= 0 as uncapped), so the
   *  LAB (which never passes caps) renders bit-identically to pre-slab. */
  caps?: readonly ({ n: Vec3; depth: number } | null)[],
  /** Per-wound cavity flags (ROW_WOUND_FLAGS: x = 1 = this wound opened a
   *  body cavity). Omitted or absent per wound = 0 — non-cavity, the state
   *  every pre-entrails wound had. Written for i < n only, like every row. */
  cavities?: readonly boolean[],
  /** Owning cluster and its primitive span. Omitted = legacy world-space wound. */
  owners?: readonly ({ cluster: number; start: number; count: number } | null)[],
  /** Per-wound threat masks (wound-threat.ts) — ride the FRACTION of flags.x as
   *  mask / 1024, below the 0.5 the cavity readers test. Omitted = 0, the state every
   *  view that does not run the threat-mask re-fold gate keeps. */
  threats?: readonly number[],
  /** Per-wound cloth BULLET HOLE flags (cultist, 2026-09-23): bit 1 (value 2)
   *  of flags.x's integer part, beside the cavity bit 0. The shader shades a
   *  hole's interior dark instead of as tissue (WOUND_MASK gWoundHole).
   *  Omitted = none — every view before cloth. */
  holes?: readonly boolean[],
  /** Per-wound CLOTH DECAL flags (soft targets, 2026-09-24; damage.ts
   *  clothDecal): bit 2 (value 4). The carve skips the wound and the paint
   *  block draws it. Omitted = none. */
  decals?: readonly boolean[],
  /** Per-wound TORN flags (flail lips, 2026-09-29; damage.ts Wound.tear): bit 3
   *  (value 8). The carve's edge takes a second octave and petal rims; the
   *  mask's gWoundTear shades it wet red. Omitted = none. */
  tears?: readonly boolean[],
  /** Per-wound WET-LIP flags (gun wounds, 2026-09-29; damage.ts Wound.wetLip): bit 4
   *  (value 16). SHADING only — the mask's gWoundTear footprint takes the wound, so
   *  the torn wet red lip / glossy walls / clotted floor shade it; the carve's shape
   *  and the analytic normal ignore the bit. Omitted = none. */
  wetLips?: readonly boolean[],
  /** Per-wound CUT data (cut-wound.ts): ROW_WOUND_CUT = (along unit, kerf) and flags bit 5 (value 32).
   *  Omitted or null per wound = a crater. Rows for non-cut slots are left at whatever they held,
   *  so readers MUST gate on flags bit 32 before reading ROW_WOUND_CUT or META.w as a sag. */
  cuts?: readonly ({ dir: Vec3; kerf: number; sawn?: boolean; live?: boolean } | null)[],
  /** Per-wound CROWN flags (the crown spike, march/crown-flag.ts): bit 6 (value 64). Omitted = none. */
  crowns?: readonly boolean[],
): number {
  const stride = layout.stride ?? BASE_PRIM_STRIDE;
  const woundRow = layout.woundRow ?? ROW_WOUND;
  const metaRow = layout.metaRow ?? ROW_WOUND_META;
  const n = Math.min(worldPositions.length, layout.maxWounds ?? MAX_WOUNDS);
  const wBase = woundRow * stride * 4;
  const mBase = metaRow * stride * 4;
  const capBase = (layout.capRow ?? ROW_WOUND_CAP) * stride * 4;
  const flagBase = (layout.flagsRow ?? ROW_WOUND_FLAGS) * stride * 4;
  for (let i = 0; i < n; i++) {
    const p = worldPositions[i]!;
    texels[wBase + i * 4] = p[0];
    texels[wBase + i * 4 + 1] = p[1];
    texels[wBase + i * 4 + 2] = p[2];
    texels[wBase + i * 4 + 3] = radii[i]!;
    texels[mBase + i * 4] = types[i]!;
    texels[mBase + i * 4 + 1] = ages[i]!;
    texels[mBase + i * 4 + 2] = splayScales?.[i] ?? 1;
    texels[mBase + i * 4 + 3] = offsetScales?.[i] ?? 1;
    const cap = caps?.[i];
    if (cap) {
      texels[capBase + i * 4] = cap.n[0];
      texels[capBase + i * 4 + 1] = cap.n[1];
      texels[capBase + i * 4 + 2] = cap.n[2];
      texels[capBase + i * 4 + 3] = cap.depth;
    }
    const cut = cuts?.[i];
    // A cut with no cap must not inherit a stale CAP texel from a reused slot: zero means "no inward axis", which the
    // shader's length(wCap.xyz) < 0.5 guard skips and threatMasks' cut && !cap shortcut relies on.
    if (cut && !cap) {
      texels[capBase + i * 4] = 0;
      texels[capBase + i * 4 + 1] = 0;
      texels[capBase + i * 4 + 2] = 0;
      texels[capBase + i * 4 + 3] = 0;
    }
    if (cut) {
      const cutBase = (layout.cutRow ?? ROW_WOUND_CUT) * stride * 4;
      texels[cutBase + i * 4] = cut.dir[0];
      texels[cutBase + i * 4 + 1] = cut.dir[1];
      texels[cutBase + i * 4 + 2] = cut.dir[2];
      texels[cutBase + i * 4 + 3] = cut.kerf;
    }
    // Integer part is a BITFIELD (woundFlagBits): bit 0 cavity, bit 1 cloth
    // bullet hole, bit 2 cloth decal (no carve), bit 3 torn, bit 4 wet lip, bit 5 cut,
    // bit 6 crown, bits 7 and 8 the cut record's sawn and live;
    // the fraction is the threat mask / 1024 (< 0.5).
    texels[flagBase + i * 4] = woundFlagBits({
      cavity: cavities?.[i], hole: holes?.[i], decal: decals?.[i], tear: tears?.[i], wetLip: wetLips?.[i], cut: !!cut, crown: crowns?.[i], sawn: !!cut?.sawn, live: !!cut?.live,
    }) + ((threats?.[i] ?? 0) & 511) / 1024;
    const owner = owners?.[i];
    texels[flagBase + i * 4 + 1] = owner ? owner.cluster + 1 : 0;
    texels[flagBase + i * 4 + 2] = owner?.start ?? 0;
    texels[flagBase + i * 4 + 3] = owner ? owner.start + owner.count : 0;
  }
  return n;
}

/**
 * Bounding sphere of every wound's REACH (close-up wound-cull task,
 * 2026-09-05). For each wound i the reach sphere is (centre worldPositions[i],
 * radius reach_i), where reach_i is EXACTLY the formula applyWounds' per-wound
 * early-out uses (march.wgsl.ts, pinned by test):
 *
 *   reach = radius * max(2, 2*rimOffset + 3*rimWidth) + 4*blendK + 0.25
 *
 * read here off the LIVE uniforms (woundCfg.y blendK, woundCfg.w rimOffset,
 * woundCfg2.x rimWidth) rather than hardcoded. The union bound is C = the
 * wound centroid and R = max_i(|w_i - C| + reach_i); containment is the
 * triangle inequality, exact for any centre, so this is a value no-op cull —
 * a sample outside it is outside every per-wound reach and the loop would
 * have `continue`d on all of them (d unchanged, near 0). Zero wounds return
 * radius 0 (the loop never runs, as before).
 *
 * CAVEAT: computed at upload time. A live wound-panel edit of blendK /
 * rimOffset / rimWidth WITHOUT a re-upload leaves the bound stale (too tight
 * if the knob grew) — re-stamp or nudge wounds to refresh. The game's wound
 * settings are boot constants, so this never bites in play.
 */
/** The crater grid's per-wound reach floors under the crown flag (march/crown-flag.ts): crownReachK on every wound
 *  that can wear a crown (`?crown=all`: all; `blast`: the flagged and the blast-typed, type 1 as the shader reads it; the default: the flagged), 0 on
 *  the rest, so an uncrowned wound keeps its tight cells. Undefined with crowns off. */
export function crownGridFloors(mode: typeof CROWN_MODE, n: number, types: readonly number[] | undefined, crowns: readonly boolean[] | undefined): number[] | undefined {
  if (mode === 'off') return undefined;
  const k = crownReachK();
  return Array.from({ length: n }, (_, i) => (mode === 'all' || !!crowns?.[i] || (mode === 'blast' && Math.floor((types?.[i] ?? 0) + 0.001) === 1) ? k : 0));
}

export function woundReachBound(
  worldPositions: Vec3[], radii: number[], count: number,
  blendK: number, rimOffset: number, rimWidth: number,
  /** A floor on the reach factor (the crown spike's crownReachK; 0 = none). */
  minFactor = 0,
): [number, number, number, number] {
  const n = Math.min(count, worldPositions.length, radii.length);
  if (n <= 0) return [0, 0, 0, 0];
  const f = Math.max(2, 2 * rimOffset + 3 * rimWidth, minFactor);
  const margin = 4 * blendK + 0.25;
  let cx = 0, cy = 0, cz = 0;
  for (let i = 0; i < n; i++) {
    const p = worldPositions[i]!;
    cx += p[0]; cy += p[1]; cz += p[2];
  }
  cx /= n; cy /= n; cz /= n;
  let r = 0;
  for (let i = 0; i < n; i++) {
    const p = worldPositions[i]!;
    const reach = radii[i]! * f + margin;
    const d = Math.hypot(p[0] - cx, p[1] - cy, p[2] - cz) + reach;
    if (d > r) r = d;
  }
  return [cx, cy, cz, r];
}

export interface GpuViewOpts {
  /** Coarse cone pre-pass to start the march from. Omit to march from the camera. */
  cone?: ConeSource;
  /**
   * Conservative inner hull of the scene, rasterised depth-only before the
   * march. Lets a ray stop early where something solid already covers it —
   * the early-Z that frag_depth + discard rule out.
   */
  occluder?: OccluderSource;
  /** Outer-hull entry/exit bounds (shell-hull-outer.ts). Omit for the
   *  unbounded march — the fetch identities make it bit-identical. */
  shell?: ShellSource;
  /** Accumulated colour+depth for the front-to-back per-body passes (perf
   *  round 2 task 5). Omit for the ungated march — 1e9 is the identity. */
  prev?: PrevSource;
  /** Temporal reprojection start (plan 2026-09-10). Omit for the
   *  from-camera march — the fetch identity is 0. */
  lastFrame?: LastFrameSource;
  /** Quarter-resolution depth prepass (close-up task 3): this view's coarse
   *  twin renders into it, and the march starts from its nearest-touch
   *  distance. Omit for the from-camera march — the fetch identity is 0. */
  depthPre?: DepthPreSource;
  /** Run 5: the output-res refine pass. Present only when the layer was created with
   *  refine — then this view gets a third twin mesh (refineObject) on REFINE_LAYER. */
  refine?: RefineSource;
  /** Level-only shadow light (perf round 2 task 7) — the twin of the
   *  flashlight. Omit in the lab/hands: the binding falls back to a 1×1
   *  depth texture and levelShadowCfg.x = 0 keeps the march inert. */
  levelShadow?: { light: THREE.SpotLight };
  /**
   * The 3D texture bound to the volume slot (X1.26). Omitted, the view binds
   * its own 1-cubed fallback and disposes it in dispose(); pass one to share
   * a single fallback across every non-volume view (the lab renderer owns
   * and disposes it — this view will not).
   */
  volumeTex?: THREE.Texture;
  /**
   * Opt this view into the per-tile fold path (perf task 5). The binding is
   * created by the CALLER (createComputeTileBinding — it needs the renderer)
   * and sized at the caller's worst-case SDF-pass grid; this view binds its
   * storage buffers into the march material and exposes the bin/setEnabled
   * facade through .tiles.
   */
  tiles?: ComputeTileBinding;
  /** GPU probe gather (P3/P4 dynamic layer): the read-only storage node of
   *  the dynamic probe buffer this view's march reads. Undefined = fallback. */
  probeDyn?: { node: unknown };
  /** The shared light list's read-only storage node (plan 1 task 9), bound at
   *  material creation like probeDyn. Undefined = the zero fallback. */
  lightList?: { node: unknown };
  /**
   * Pack bone rows (op 'bone') into the inside-flesh array. Default TRUE —
   * the shipped layout. The bone-tubes renderer sets it FALSE via
   * setPackBones: bones draw as instanced tubes, so the wound-zone fold sees
   * ORGANS only and counts2.x becomes the organ count.
   */
  packBones?: boolean;
  /**
   * Hybrid deferred M1 (task 2): 'surface' makes this view's march material
   * emit the four named surface G-buffer attachments (deferred-sdf.ts,
   * class 2 flesh) instead of lit colour, for the deferred layer's SDF
   * producer pass. Default 'lit' — every existing caller keeps the legacy
   * lit + depth-alpha output without opting in. The traced body, normals,
   * wounds and constants are IDENTICAL in both modes; surface mode only
   * exits before the light-dependent tail. The view's proxy geometry,
   * update/setWounds/setFaceTexture and disposal rules are unchanged, and
   * task 3 reaches the producer mesh/material through view.object.
   */
  output?: 'lit' | 'surface';
  /**
   * Hybrid deferred M2 (task 2): which flashlight shadow map this view's
   * surface samples when `output: 'surface'` — packed into emissionClass.a
   * by encodeSurfaceClass. Default 'full' keeps the M1 encoding EXACTLY
   * (class 2, no receiver bit); the game passes 'level-only' for flesh so a
   * character's own inflated hull cannot swallow its illumination.
   * Ignored in lit mode.
   */
  shadowReceiver?: ShadowReceiver;
  /** Crowd stage a (Task 5): pack into an EXTERNAL band of a shared type
   *  atlas instead of owning a one-band texture. `sinkTexture` is the
   *  DataTexture node the material binds (the shared atlas). */
  sink?: PrimSink;
  sinkTexture?: THREE.Texture;
  /** Minimum width (prims) of the view's OWN data texture; ignored with a
   *  `sink`. The texture is max(this, bodyPrimStride(body)) wide. A view that
   *  is re-fed LIVE-EDITED bodies (the lab hero: face sliders, bone ratio)
   *  passes MAX_PRIMS so an edit past 128 prims cannot outgrow it — width
   *  never changes pixels, only upload size. */
  stride?: number;
  /** Crowd stage a (Task 5): write records into a SHARED per-type buffer and
   *  attach at `slot` instead of owning a one-slot record. */
  records?: CrowdRecords;
  slot?: number;
}

/** Wires an externally-owned GPU binding into a view: the material gets the
 *  binding's read-only storage nodes; bin() delegates; setEnabled flips this
 *  view's tileCfg gate. The binding itself is disposed by its creator. */
function wireViewTiles(
  binding: ComputeTileBinding, tileCfg: THREE.Vector4,
): ViewTileBinding {
  let rayCull = false;
  return {
    bin(groups, camera, maxBlendK, grid) {
      const ok = binding.bin(groups, camera, maxBlendK, grid);
      // Stamp the ACTIVE grid for the shader on every bin — adaptive
      // resolution moves it under our feet. x is the enable gate and keeps
      // whatever setEnabled last set.
      tileCfg.set(
        tileCfg.x,
        Math.ceil(Math.max(1, grid.widthPx) / TILE_SIZE_PX),
        TILE_SIZE_PX,
        Math.ceil(Math.max(1, grid.heightPx) / TILE_SIZE_PX),
      );
      return ok;
    },
    setEnabled(on) {
      tileCfg.x = on ? (rayCull ? 2 : 1) : 0;
    },
    setRayCull(on) {
      rayCull = on;
      if (tileCfg.x > 0) tileCfg.x = on ? 2 : 1;
    },
    dispose() { /* owned by the caller */ },
  };
}

/** THE NEAR ACCEPT REACH, CHECKED (head-split.ts splitNearReach). An open split is sound up close only while the
 *  march's near accept reach stays within REGION_MARGIN; the game's defaults give 0.61 of it. A coarser SDF pass
 *  (aaCfg.x) or a larger last-step factor (perfCfg.w, ?laststep) can pass it, and then the region sphere may be
 *  drawn as a ball round the head at about 1.8 m. Nothing closes the split for it (it would vanish at melee range):
 *  a dev build says so once. */
let nearReachWarned = false;
function warnNearReach(u: MarchUniforms): void {
  if (nearReachWarned || !import.meta.env.DEV) return;
  const a = u.aaCfg.value;
  const reach = splitNearReach({ coneK: a.x, strength: a.y, near: a.z, fadeM: a.w, secant: u.perfCfg.value.w });
  if (reach <= REGION_MARGIN) return;
  nearReachWarned = true;
  console.warn(`[head-split] the march's near accept reach is ${(reach * 1000).toFixed(0)} mm, over REGION_MARGIN `
    + `(${REGION_MARGIN * 1000} mm): an open head's region sphere can be drawn as a surface near 1.8 m `
    + `(aaCfg ${a.toArray().map(v => +v.toPrecision(3)).join(', ')}; last-step ${u.perfCfg.value.w})`);
}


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
  let lastGroups: import('./tile-cull').TileGroupInput[] = [];
  let tileGroups: import('./tile-cull').TileGroupInput[] = [];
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

  let viewTiles: ViewTileBinding | undefined;
  let tileNodes: { header: unknown; entries: unknown } | undefined;
  if (opts.tiles) {
    viewTiles = wireViewTiles(opts.tiles, u.tileCfg.value);
    tileNodes = { header: opts.tiles.headerNode, entries: opts.tiles.entryNode };
  }

  const packed = upload(body);
  const segFallback = fallbackSegmentVolumeTextures();
  const coneSegAtlas = texture3D(segFallback.atlas);
  const coneSegMeta = texture(segFallback.meta);
  const material = createMarchMaterial(
    dataTex, volumeTex, u,
    marchBody,
    opts.cone, opts.occluder, tileNodes, opts.shell, opts.prev, opts.levelShadow,
    undefined, opts.depthPre, opts.output, opts.shadowReceiver,
    opts.probeDyn?.node,
    opts.lastFrame,
    undefined, undefined, undefined, undefined,
    { inst: records.node, instCfg },
    opts.lightList?.node,
  );

  // The coarse twin: same field, same proxy box, no shading, its own mesh on
  // its own layer. Writes the conservative start distance into .x, and the
  // same value normalised as DEPTH — so where proxy boxes overlap the hardware
  // depth test resolves to the NEAREST start, which is the one value that is
  // safe for every body in that tile.
  const coneT = coneMarch({
    worldPos: positionWorld,
    camPos: cameraPosition,
    data: texture(dataTex),
    volumeTex: texture3D(volumeTex),
    volumeMin: u.volumeMin,
    volumeInvExtent: u.volumeInvExtent,
    volumeWarp: u.volumeWarp,
    volumeClip: u.volumeClip,
    segVolumeAtlas: coneSegAtlas,
    segVolumeMeta: coneSegMeta,
    marchCfg: u.marchCfg,
    // NOTE: meltCfg is deliberately NOT bound here. The melt commit (c52b05b)
    // passed u.meltCfg into this literal while CONE_MARCH's WGSL signature
    // never declared the input — three threw "Input 'meltCfg' not found in
    // 'Fn()'" on every lab page boot (pre-existing on main 121ef37; found
    // while rendering hard-surface task 3's acceptance frames). The cone
    // keeps marching the SMOOTH field (its mapBody call passes noiseCfg 0),
    // which is the pre-melt contract exactly; when the melt chain plumbs melt
    // into the cone for real, it must add the WGSL input AND this binding in
    // the same commit.
    woundCfg: u.woundCfg,
    woundCfg2: u.woundCfg2,
    coneK: opts.cone ? opts.cone.uniforms.k : float(0.02),
    startT: opts.cone
      ? coneFetch({
          coneTex: texture(opts.cone.coarseTexture),
          screenUV: screenUV,
          enabled: opts.cone.uniforms.chain,
        })
      : float(0),
    // Bound BY NAME (see the KEYS BIND BY NAME note in createMarchMaterial)
    // — a missing key binds float(0) with only a console error. The cone
    // twin sees the same seams the march does.
    perfCfg: u.perfCfg,
    // Crowd stage a, bound BY NAME in the same commit as the WGSL inputs.
    // The cone marches the record field exactly like the main material.
    inst: records.node as never,
    instCfg,
  }) as unknown as { div: (d: unknown) => unknown };

  const coneMaterial = new MeshBasicNodeMaterial();
  coneMaterial.side = THREE.BackSide;
  coneMaterial.outputNode = vec4(coneT as never, 0, 0, 1);
  coneMaterial.depthNode = coneT.div(CONE_DEPTH_RANGE) as never;
  coneMaterial.depthWrite = true;
  coneMaterial.depthTest = true;

  /**
   * Proxy box covering every live cluster, plus blend margin.
   *
   * A true AABB, not a cube. A standing body is roughly 0.6 x 1.8 x 0.35, so
   * the cube this used to build — 1.8 on every side — covered about three
   * times the screen area of the body itself, and every one of those extra
   * pixels entered the march. Sphere tracing exits them quickly, but "quickly"
   * still means several full mapBody evaluations each.
   */
  function fit(body_: BuildResult, maxBlendK: number) {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (const c of body_.clusters) {
      if (!c.alive) continue;
      for (let i = 0; i < 3; i++) {
        min[i] = Math.min(min[i]!, c.center[i]! - c.radius);
        max[i] = Math.max(max[i]!, c.center[i]! + c.radius);
      }
    }
    // An open head's halves reach anywhere in the split's hold ball (head-split.ts splitHoldBall).
    const boxSplit = boundsSplit(body_.split, SPLIT_BOUND.box);
    if (boxSplit) {
      const b = splitHoldBall(boxSplit);
      for (let i = 0; i < 3; i++) {
        min[i] = Math.min(min[i]!, b.centre[i]! - b.radius);
        max[i] = Math.max(max[i]!, b.centre[i]! + b.radius);
      }
    }
    const pad = maxBlendK * 4 + 0.05;
    return {
      centre: new THREE.Vector3(...min.map((v, i) => (v + max[i]!) / 2)),
      size: new THREE.Vector3(...max.map((v, i) => v - min[i]! + pad * 2)),
    };
  }

  const first = fit(body, packed.maxBlendK);
  u.bodyHalf.value.set(first.size.x / 2, first.size.y / 2, first.size.z / 2);
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(first.size.x, first.size.y, first.size.z), material,
  );
  mesh.position.copy(first.centre);
  mesh.frustumCulled = false; // the proxy IS the bound; don't double-cull

  // Shares the geometry — same proxy box, different material — and follows the
  // main mesh's transform so severing keeps the two in step.
  const coneMesh = new THREE.Mesh(mesh.geometry, coneMaterial);
  coneMesh.frustumCulled = false;
  coneMesh.position.copy(mesh.position);

  // The quarter-res depth-prepass twin (close-up task 3): same proxy box,
  // a distance-writing material, its own layer. The coarse march inside it
  // stops at the first touch of a BLOCK-radius cone — a provable lower bound
  // on the first hit of every full-res ray in the block (proof on
  // DEPTH_PREPASS_MARCH). frag_depth is the touch distance normalised exactly
  // like the cone twin's, so where proxy boxes overlap the hardware depth
  // test keeps the NEAREST touch — the one value safe for every body at that
  // pixel. FOG IS OFF, and must stay off: this material renders through the
  // main scene, and the fog fix (8da0bdd) exists because scene fog was
  // smoothstep-mixing exactly such a written distance toward fogColor with
  // range — the decay that killed the occluder pre-pass.
  let depthPreMesh: THREE.Mesh | undefined;
  let depthPreMaterial: MeshBasicNodeMaterial | undefined;
  let depthSegAtlasNode: ReturnType<typeof texture3D> | undefined;
  let depthSegMetaNode: ReturnType<typeof texture> | undefined;
  if (opts.depthPre) {
    depthSegAtlasNode = texture3D(segFallback.atlas);
    depthSegMetaNode = texture(segFallback.meta);
    const depthPreT = depthPreMarch({
      worldPos: positionWorld,
      camPos: cameraPosition,
      data: texture(dataTex),
      volumeTex: texture3D(volumeTex),
      volumeMin: u.volumeMin,
      volumeInvExtent: u.volumeInvExtent,
      volumeWarp: u.volumeWarp,
      volumeClip: u.volumeClip,
      segVolumeAtlas: depthSegAtlasNode,
      segVolumeMeta: depthSegMetaNode,
      marchCfg: u.marchCfg,
      woundCfg: u.woundCfg,
      woundCfg2: u.woundCfg2,
      depthPreCfg: opts.depthPre.uniforms.cfg,
      // Bound BY NAME (see the KEYS BIND BY NAME note in createMarchMaterial)
      // — a missing key binds float(0) with only a console error.
      perfCfg: u.perfCfg,
      inst: records.node as never,
      instCfg,
      aaCfg: u.aaCfg,
    }) as unknown as { div: (d: unknown) => unknown };
    depthPreMaterial = new MeshBasicNodeMaterial();
    depthPreMaterial.side = THREE.BackSide;
    // Dilated for the miss cull (depthPreMarginAt; the proxy mesh is unscaled and
    // unrotated, so a local outward push is a world one). Margin 0 with the cull off.
    {
      const cfgN = opts.depthPre.uniforms.cfg as unknown as { z: unknown };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const worldV = (modelWorldMatrix as any).mul(vec4(positionLocal, 1.0)).xyz;
      const mBody = depthPreMarginAt(cfgN, worldV).mul(cfgN.z);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      depthPreMaterial.positionNode = (positionLocal as any).add((positionLocal as any).sign().mul(mBody));
    }
    depthPreMaterial.fog = false;
    depthPreMaterial.outputNode = vec4(depthPreT as never, 0, 0, 1);
    depthPreMaterial.depthNode = depthPreDepthNode(depthPreT) as never;
    depthPreMaterial.depthWrite = true;
    depthPreMaterial.depthTest = true;
    depthPreMesh = new THREE.Mesh(mesh.geometry, depthPreMaterial);
    depthPreMesh.frustumCulled = false;
    depthPreMesh.position.copy(mesh.position);
  }

  // Run 5: the output-res refine twin — same proxy box, the refineBody entry, its own
  // layer (sdf-layer REFINE_LAYER). No cone/occluder/shell/prev/depthPre sources: the
  // fetch identities keep SETUP's gates open and the refine reads its start from the
  // march texels instead. Chunks get no twin (same reasoning as depthPre). Bound only
  // when the layer was created with refine.
  let refineMesh: THREE.Mesh | undefined;
  let refineTail: RefineTail = 'slim';
  let refineTailSync: () => void = () => {};
  // Run 5b: rebuilt on setRefineTail — the mesh and geometry are kept, only the
  // material (and with it the uniform set the tail binds) is replaced.
  const buildRefineMaterial = (tail: RefineTail) => {
    const refineOpt = opts.refine!;
    const tailU = refineTailUniforms(u, tail);
    refineTailSync = tailU.sync;
    const uu = tailU.uniforms;
    return createMarchMaterial(
      dataTex, volumeTex, uu,
      refineBody,
      undefined, undefined, tileNodes, undefined, undefined, opts.levelShadow,
      undefined, undefined, 'lit', undefined,
      opts.probeDyn?.node,
      undefined,
      {
        marchTex: texture(refineOpt.texture),
        // The SAME ray the material integrates — createMarchMaterial's own rayDir is
        // internal, so recompute it identically here rather than approximating.
        cosRay: mul(cameraViewMatrix,
          vec4(normalize(sub(positionWorld, cameraPosition)), 0.0)).z.negate(),
        nearFar: refineOpt.uniforms.nearFar,
        refineCfg: refineOpt.uniforms.cfg,
        // Run 5b body-ownership early-out: the march's normal attachment, whose alpha is the
        // per-body key. A tap on another body's texel contributes no weight, so `wsum < 0.5`
        // discards this pixel before the first mapBody.
        normalTex: texture(refineOpt.normalTexture),
      },
      // ONE level-shadow node across both materials. The per-frame rebind in the game
      // page assigns to the view's published node only; a twin with its own node would
      // stay on the 1x1 fallback, LEVEL_SHADOW would return 0 for every pixel and the
      // refine would render ambient-only (Gate-1 colour mismatch, 2026-09-13).
      (material as unknown as MaterialWithLevelShadowTex)
        .levelShadowTex as unknown as ReturnType<typeof texture>,
      // ...and the SAME segment-volume pair, so setSkeletonVolume's rebind of the main
      // material's nodes reaches the twin without a third explicit assignment.
      (material as unknown as MaterialWithSegmentVolume)
        .segVolumeAtlas as unknown as ReturnType<typeof texture3D>,
      (material as unknown as MaterialWithSegmentVolume)
        .segVolumeMeta as unknown as ReturnType<typeof texture>,
      // Crowd stage a: the refine twin marches the SAME record band.
      { inst: records.node, instCfg },
      // It shares MARCH_BODY_LIGHT, so it reads the SAME light list as the main material.
      opts.lightList?.node,
    );
  };
  if (opts.refine) {
    refineMesh = new THREE.Mesh(mesh.geometry, buildRefineMaterial(refineTail));
    refineMesh.frustumCulled = false;
    refineMesh.position.copy(mesh.position);
  }

  /** Crowd stage a: copy every per-instance uniform into the record slot the
   *  kernel reads. The uniform nodes stay authoritative for the per-TYPE
   *  block; this is the bridge for the per-INSTANCE half. */
  function syncRecord() {
    splitDrawn = recordSplit();
    if (splitDrawn) warnNearReach(u);
    writeViewRecord(records, slot, u, mesh.position, undefined, splitDrawn);
    if (ownRecords) ownRecords.flush();
  }

  const mainSegmentVolume = material as unknown as MaterialWithSegmentVolume;
  /** The last root position setRootShift saw, and the cloth sway spring's velocity (CLOTH SWAY). */
  let driftPrev: [number, number, number] | null = null;
  const swayVel: [number, number] = [0, 0];
  return {
    object: mesh,
    coneObject: coneMesh,
    depthPreObject: depthPreMesh,
    refineObject: refineMesh,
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
    tiles: viewTiles,
    levelShadowTex: (material as unknown as MaterialWithLevelShadowTex).levelShadowTex,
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
    setSkeletonVolume(atlas, meta) {
      mainSegmentVolume.segVolumeAtlas.value = atlas;
      mainSegmentVolume.segVolumeMeta.value = meta;
      (coneSegAtlas as unknown as { value: THREE.Texture }).value = atlas;
      (coneSegMeta as unknown as { value: THREE.Texture }).value = meta;
      if (depthSegAtlasNode) (depthSegAtlasNode as unknown as { value: THREE.Texture }).value = atlas;
      if (depthSegMetaNode) (depthSegMetaNode as unknown as { value: THREE.Texture }).value = meta;
    },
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
      const f = fit(next, p.maxBlendK);
      mesh.position.copy(f.centre);
      // Per-axis, since the box is an AABB: severing a leg shortens it without
      // narrowing it, and a uniform scale would either clip or over-cover.
      mesh.scale.set(
        f.size.x / first.size.x, f.size.y / first.size.y, f.size.z / first.size.z);
      u.bodyHalf.value.set(f.size.x / 2, f.size.y / 2, f.size.z / 2);
      coneMesh.position.copy(mesh.position);
      coneMesh.scale.copy(mesh.scale);
      if (depthPreMesh) {
        depthPreMesh.position.copy(mesh.position);
        depthPreMesh.scale.copy(mesh.scale);
      }
      if (refineMesh) {
        refineMesh.position.copy(mesh.position);
        refineMesh.scale.copy(mesh.scale);
      }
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
      refineTailSync();
      syncRecord();
    },
    get refineTail() { return refineTail; },
    setRefineTail(tail: RefineTail) {
      if (tail === refineTail) return;
      refineTail = tail;
      if (!refineMesh) return;
      const old = refineMesh.material as THREE.Material;
      refineMesh.material = buildRefineMaterial(tail) as unknown as THREE.Material;
      old.dispose();
      refineTailSync();
    },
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
      mesh.geometry.dispose();
      material.dispose();
      coneMaterial.dispose();
      if (depthPreMaterial) depthPreMaterial.dispose();
      if (refineMesh) (refineMesh.material as THREE.Material).dispose();
      if (ownAtlas) ownAtlas.texture.dispose();
      if (ownsVolume) volumeTex.dispose();
      // viewTiles' underlying binding is owned by its creator, not the view.
    },
  };
}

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
  quat: import('../gib-chunks').Chunk['quat'];
  look: import('./baked-chunks').ChunkBakeData['look'];
  surface: NonNullable<import('./baked-chunks').ChunkBakeData['surface']>;
  gore: number;
  /** Present only on a head chunk that wears the face projection; the bake
   *  uses it to keep the gore off the face. */
  face?: import('../chunk-bake-field').BakeFaceFrame;
}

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
/** A marched gib chunk view's fresnel strength (surfCfg.z): none (owner, 2026-09-27: "remove the
 *  fresnel effect that creates the pale outline around them as it shimmers and looks
 *  distracting"). Bodies, crowds and bones keep theirs. */
export const CHUNK_FRESNEL = 0;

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
