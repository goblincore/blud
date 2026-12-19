// src/lab/sdf-zombie/webgpu/zombie-gpu/body-contract.ts
//
// Define the actor GPU view and its bindings for the lab, the game and crowd rendering.

import type * as THREE from 'three/webgpu';
import type { MarchUniforms, RefineTail, BodyNormalMap, ViewTileBinding } from './uniforms';
import type { BuildResult } from '../../build-body';
import type { Vec3 } from '../../types';
import type { WoundGridStats } from '../../wound-grid';
import type { FleshMaterial, LightPreset } from '../../material';
import type { SplitWarp } from '../../head-split';
import type { CrowdRecords } from '../crowd-records';
import type { uniform } from 'three/tsl';
import type { PrimSink } from '../crowd-atlas';
import type {
  ConeSource, OccluderSource, ShellSource, PrevSource, LastFrameSource, DepthPreSource, RefineSource,
} from './depth-sources';
import type { ComputeTileBinding } from '../tile-bin-compute';
import type { ShadowReceiver } from '../deferred-surface';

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
  getTileGroups(): import('../tile-cull').TileGroupInput[];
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
