// src/lab/sdf-zombie/webgpu/sdf-layer/contract.ts
//
// Define SDF layer creation options, public controls and diagnostic outputs.

import type * as THREE from 'three/webgpu';
import type { ConeSource, DepthPreSource, OccluderSource, PrevSource, LastFrameSource, RefineSource } from '../zombie-gpu';
import type { CharacterSampling } from '../two-phase.wgsl';
import type { PrepareDetail } from '../selective-march';
import type { UpscaleConfig, UpscaleModel } from '../upscale/upscale-model';
import type { UpscaleInfo, UpscaleStage } from '../upscale/upscale-stage';

/** What gets interlaced — see `fieldStyle` in createSdfLayer. */
export type FieldStyle = 'off' | 'sdf' | 'bodies' | 'frame';

export interface SdfLayer {
  /** Draws the polygonal scene, then the SDF layer, then composites. */
  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera): void;
  /** Use resolved checker pixels directly during a soft center draw, if available. */
  withCheckerOutput(draw: () => void): void;
  /** Transparent effects drawn AFTER the flesh composite, depth-tested against it (steam,
   *  later haze), so they can hang in front of a body. No lights: it never renders a shadow map.
   *  Takes the main scene's fog each frame. */
  lateScene: THREE.Scene;
  /** Builds a prospective SDF object's pipeline in this layer's real float
   * render-target context, before the object enters the live scene. */
  precompile(
    object: THREE.Object3D,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
  ): Promise<void>;
  /**
   * `precompile` for a call made WHILE THE LIVE LOOP IS RUNNING (defer-compile
   * task, 2026-09-19). `precompile` mutates the SHARED renderer and camera:
   * `camera.layers.set(SDF_LAYER)` for the whole await, and the layer's private
   * target/MRT until its `finally`. A live frame in between reads that camera
   * mask (`sdf-layer.render` disables SDF_LAYER for the polygonal pass), so it
   * would draw an empty level, and it could observe the layer's target/MRT.
   *
   * This method compiles through a CLONE of the camera and restores the
   * renderer's target/MRT immediately after `compileAsync`'s synchronous
   * prologue — three captures the render context (target + MRT, which are part
   * of the pipeline cache key) before its first await, and the live camera is
   * never touched. The pipeline is byte-for-byte the one the live draw will
   * use: three's cache key is geometry+material+render-context, never camera.
   *
   * Returns false on a throw or when the bounded wait times out; the caller
   * degrades (the object's draw is skipped) rather than stalling.
   */
  precompileInBackground(
    object: THREE.Object3D,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    opts?: { timeoutMs?: number },
  ): Promise<boolean>;
  /**
   * Compiles EVERY pipeline this layer draws with, in the render-target context
   * it really draws them in, and returns how many compiles ran.
   *
   * The page's boot `renderer.compileAsync(scene, camera)` cannot reach any of
   * them: three's compileAsync walks `_projectObject`, which skips an object
   * whose `layers.test(camera.layers)` is false exactly like `render` does, so
   * the twins on CONE/OCCLUDER/SHELL/SHELL_EXIT/DEPTH_PREPASS/REFINE are never
   * visited; and the layer's fullscreen passes (blit, accumulation, detail,
   * refine-view, the composite quad) live in private scenes that are not in
   * the page's scene graph at all. Before this existed every one of those
   * pipelines was built synchronously on the first frame that needed it —
   * the multi-second freezes the owner felt seconds AFTER the loader cleared.
   *
   * The render context is part of a pipeline's cache key (attachment formats,
   * MRT), so each compile sets the same target and MRT the real pass sets.
   */
  precompilePasses(scene: THREE.Scene, camera: THREE.PerspectiveCamera, opts?: { passTimeoutMs?: number }): Promise<number>;
  /**
   * Redirects the two passes that normally go to the canvas (the polygonal
   * scene and the final composite) into this target instead; null restores
   * the canvas. post-aa uses this to capture the frame for its FXAA/smear
   * chain. The target MUST carry a depth buffer — the composite depth-tests
   * against what the polygonal pass left behind.
   */
  setOutputTarget(t: THREE.RenderTarget | null): void;
  /** EARLY-Z SEED (spec 2026-10-01 D6): adds the depth-only level-depth seed quad to
   *  `scene` once the post-aa capture depth exists. Never called with the flag off. */
  setEarlyzSeed(scene: THREE.Scene): void;
  /** Whether the seed drew on the last march, and why not when it did not. */
  earlyzSeedInfo(): { built: boolean; on: boolean; reason: string | null };
  /** The target the layer actually composites into, for evidence readback.
   *  Null when nothing is redirecting, in which case "the output" is the canvas.
   *  Added 2026-09-10 alongside the h/3 investigation: the march target and the
   *  composited output are DIFFERENT textures, and being able to read only the
   *  former is what let a missing-flesh bug hide behind a provably-correct
   *  march. */
  readonly outputTarget: THREE.RenderTarget | null;
  /** Full-resolution size of the output, in device pixels. */
  setSize(width: number, height: number): void;
  /** 1 = full resolution, 0.5 = quarter the pixels. */
  setScale(scale: number): void;
  /** Whether the render target comes back inverted relative to the canvas. */
  setFlipY(on: boolean): void;
  /** The pre-pass output, to hand to every view that should start from it. */
  readonly cone: ConeSource;
  /** The quarter-res depth prepass (close-up task 3): pass to every body
   *  view that should start from it. Its `enabled` uniform gates BOTH the
   *  coarse pass below and the march's fetch — one flag, both ends. */
  readonly depthPre: DepthPreSource;
  /** Turns the depth prepass and the march's consumption of it on or off,
 *  for measurement. Off is bit-identical to the pre-task-3 march. */
  setDepthPreEnabled(on: boolean): void;
  readonly depthPreEnabled: boolean;
  /** MISS CULL (2026-09-22): discard every pixel of a 4x4 block the prepass certified
   *  empty for all bodies covering it. Needs the prepass on. Off = bit-identical. */
  setDepthPreMissCull(on: boolean): void;
  readonly depthPreMissCull: boolean;
  /** The inner-hull pre-pass the march clamps its tMax by. See OCCLUDER_LAYER. */
  readonly occluder: OccluderSource;
  /** Outer-hull ENTRY distance (nearest front face) — 0 where no hull covers
   *  the pixel, which means no flesh can be there either. */
  readonly shellEntry: OccluderSource;
  /** Outer-hull EXIT distance (farthest back face). Needed to tell "no hull
   *  here" from "camera is INSIDE the hull", which the entry pass alone
   *  cannot: a camera inside a sphere sees no front face, and treating that
   *  as no-hull would discard flesh at point-blank range. */
  readonly shellExit: OccluderSource;
  setShellEnabled(on: boolean): void;
  readonly shellEnabled: boolean;
  /** The INNER-HULL half of pass 1c (and, in game-tick, its CPU rebuild). */
  setOccluderEnabled(on: boolean): void;
  readonly occluderEnabled: boolean;
  /** The KIT CLOTH half of pass 1c (KIT_OCCLUDER_LAYER). Either half on runs the
   *  pass and the march's occT bound; both off is bit-identical to no pre-pass. */
  setKitOccluderEnabled(on: boolean): void;
  readonly kitOccluderEnabled: boolean;
  /** C2 half-rate: march every OTHER frame, composite the held march in
   *  between (mode 0 = raw hold, 1 = per-pixel depth reproject). Default
   *  OFF; off is the ship behaviour and must stay bit-identical to it. */
  setHalfRate(on: boolean): void;
  /**
   * Whether the NEXT render() will be a hold frame. Read it BEFORE calling
   * render(): `frameIndex` and `forceFreshFrame` are both read at the top of
   * render and only mutated at the very end, so the answer is stable for the
   * whole frame up to that call.
   *
   * WHY THIS EXISTS. Half-rate holds the MARCHED flesh, but anything that
   * rides the same rig and draws as a POLYGON — the skeleton meshes, the kit
   * overlay, the held prop — renders at full rate. Before the 2026-09-08 mesh
   * migration that did not matter, because bones lived inside the marched
   * field and held with it. Now they do not, and a hold frame draws
   * up-to-date bones inside one-frame-stale skin: the skeleton visibly walks
   * out of its own body. Callers use this to hold their pose in step.
   */
  /** Interlaced scanline fields. Mutually exclusive with half-rate. */
  setFieldStyle(style: FieldStyle): void;
  readonly fieldStyle: FieldStyle;
  /** Back-compat boolean: true selects 'frame'. */
  setFieldMode(on: boolean): void;
  readonly fieldMode: boolean;
  /** 1 = hold the stale field (full comb); 0 = interpolate it away. */
  setFieldComb(v: number): void;
  readonly fieldComb: number;
  /**
   * THE INTERLACED FIELD DIVISOR (deeper interlace fields, 2026-09-10). 2 is the
   * shipped half-height field; 3 and 4 march a third or a quarter of the rows.
   *
   * The look gate on h/3 and h/4 is owner-approved on the understanding that the
   * comb period moves from 2 rows to 3-4 rows, so this is a LOOK lever that must
   * be judged on screen — the arithmetic here is not the decision.
   *
   * Clamped to [2, 8]. 1 is refused rather than treated as "no interlace": a
   * divisor of 1 would march every row while the composite still ran its FIELD
   * branch, which is a different thing from `setFieldStyle('off')` and not a
   * configuration anyone asked for. The shader clamps its own copy too, because
   * the inputs bind positionally and a bad binding must degrade rather than
   * divide by zero.
   *
   * `frame` (the whole-picture weave) is still TWO-FIELD ONLY — it hardcodes
   * `% 2` / `/ 2` in FIELD_INTERLEAVE_WGSL. Rather than leave that silent, the
   * setter REFUSES fields > 2 for that style and reports what it did.
   */
  setFieldCount(n: number): number;
  readonly fieldCount: number;
  /**
   * REWIND THE INTERLACE PHASE (bench determinism, 2026-09-14). `frameIndex`
   * picks which scanline band each render marches, so the march target is a
   * TWO-STATE function of an absolute render counter. A single end-of-run frame
   * hash is therefore only comparable at a FIXED phase; boot timing shifts the
   * counter and the hash flaps between the two parity states (measured: rep0
   * differed from rep1/rep2 only). The bench resets this at the start of every
   * run so the RUN's frame count — not the page's — decides the phase. Render
   * only: the sim never reads it.
   */
  resetFieldPhase(): void;
  readonly willHold: boolean;
  readonly halfRate: boolean;
  setHalfRateMode(n: number): void;
  readonly halfRateMode: number;
  /** Turns the cone pre-pass on or off, for measurement. */
  setConeEnabled(on: boolean): void;
  /** Lens and layer height, from which both levels' cone widths are derived
   *  — and the depth prepass's block footprint with them. */
  setConeGeometry(fovDeg: number, targetHeight: number): void;
  /** Second-level tile size in pixels, or 0 for a single level. */
  setConeFineTile(px: number): void;
  readonly coneFineTile: number;
  readonly coneEnabled: boolean;
  readonly scale: number;
  readonly flipY: boolean;
  /** Actual SDF target size, for the panel to display. */
  readonly targetSize: { width: number; height: number };
  /** The FULL-res content size the layer was last sized to. Crowd stage a uses
   *  it as the conservative worst case a CrowdType's tile binding is allocated
   *  for: the active march grid is targetSize / TILE_SIZE_PX, always ≤ this. */
  readonly maxWidth: number;
  readonly maxHeight: number;
  /** The float target the march writes into. Exposed for MEASUREMENT
   *  readback only (the occupancy probe); do not render through it. */
  readonly marchTarget: THREE.RenderTarget;
  /** Live pre-upscale character layer for matched checker captures. */
  readonly checkerPhase: readonly [number, number];
  readonly checkerTarget: THREE.RenderTarget | null;
  /** The occluder pre-pass target, for MEASUREMENT readback only. */
  readonly occluderTarget: THREE.RenderTarget;
  /** The quarter-res depth-prepass target, for MEASUREMENT readback only. */
  readonly depthPreTarget: THREE.RenderTarget;
  /** Outer-hull entry/exit targets, for MEASUREMENT readback only. */
  readonly shellEntryTarget: THREE.RenderTarget;
  readonly shellExitTarget: THREE.RenderTarget;
  /** Accumulated colour+depth so far this frame, for the front-to-back
   *  per-body passes (perf round 2 task 5). Bind into every march material
   *  that should be gated by nearer hits; `uniforms.enabled` is the gate —
   *  off is the single-pass ship behaviour and reads as "nothing recorded". */
  readonly prev: PrevSource;
  /** Temporal reprojection start source (plan 2026-09-10). */
  readonly lastFrame: LastFrameSource;
  /** On = each ray starts at last frame's reprojected hit minus the margin
   *  (m) and slope (fraction). Off is bit-identical (and skips the copy). */
  setTemporalStart(on: boolean, margin?: number, slope?: number): void;
  /** Reproject a held row's stale sample through the camera that wrote it
   *  (?heldreproj / setHeldReproject). OFF ships the pre-2026-09-10 held row. */
  setHeldReproject(on: boolean): boolean;
  readonly heldReproject: boolean;
  /** Temporal accumulation of the marched flesh (?accum). OFF ships the plain
   *  low-res march; this is what makes a half-scale march acceptable again.
   *  Turning it ON turns the field weave OFF — they are mutually exclusive, and
   *  accumulation replaces the weave rather than joining it. */
  setTemporalAccum(on: boolean, alpha?: number): boolean;
  /** Accumulation v2 knobs (MOTION-VECTORS-PLAN.md step 2): object motion (needs the boot's marchMotion),
   *  depth-validity tolerance in metres (0 = off), neighbourhood clamp. All three off = v1. */
  /** Checker reconstruction on (read-only; setTemporalAccumCfg resets the history). */
  readonly checkerAccum: boolean;
  /** Live T16 character sampling. The caller must apply the corresponding march scale before drawing. */
  setCharacterSampling(mode: CharacterSampling, prepare?: PrepareDetail): void;
  readonly fullGridChecker: boolean;
  setTemporalAccumCfg(cfg: { motion?: boolean; depthTolM?: number; clamp?: boolean; checker?: boolean; checkerDebug?: boolean; freshBlend?: number; splitM?: number; edge?: boolean; edgeLines?: boolean; edgeStillPx?: number; edgeTemporal?: number; edgeClampPx?: number }): { motion: boolean; depthTolM: number; clamp: boolean; motionAvailable: boolean; checker: boolean; checkerDebug: boolean; freshBlend: number; splitM: number; edge: boolean; edgeLines: boolean; edgeStillPx: number; edgeTemporal: number; edgeClampPx: number };
  /** NEURAL UPSCALE STAGE (spec docs/superpowers/specs/2026-09-11-neural-upscale-espcn-design.md).
   *  march -> upscale -> composite. `null` turns it off. On: forces field style
   *  'off' and refuses temporal accumulation (stacking is P5); the composite reads
   *  the stage's output-resolution flesh. The caller sets the march scale.
   *  `model` = trained weights (parseUpscaleModelJson), matching config's model and
   *  inputs; absent = seeded random weights. A mismatch throws and keeps the old stage. */
  setUpscale(config: UpscaleConfig | null, model?: UpscaleModel, options?: { emptyTileCulling?: boolean }): UpscaleInfo;
  readonly upscaleInfo: UpscaleInfo;
  /** The live stage, for measurement readbacks only; null when off. */
  readonly upscaleStage: UpscaleStage | null;
  /** The march's second attachment (view-space normal, rgba32f) when the layer was created with
   *  `marchNormals`; null otherwise. */
  readonly marchNormalTexture: THREE.Texture | null;
  /** Run 4: the march's third attachment (rest-space noise anchor.xyz, w = detail gate), normals boots only. */
  readonly marchAnchorTexture: THREE.Texture | null;
  /** Flame tongues (flame-tongues task 2): the march's fourth attachment, the per-pixel burn
   *  mask (rgb = burn, char, fire); null unless created with `marchBurn`. */
  readonly marchBurnTexture: THREE.Texture | null;
  /** Run 4: the output-res skin-detail noise (xyz, w = gate), rgba32f; null unless normals are on. */
  readonly detailTarget: THREE.RenderTarget | null;
  /** Run 4: the same-body anchor jump limit (metres) for the detail pass's gradient extrapolation. */
  setDetailJumpMax(metres: number): void;
  /** Which flesh texture the composite reads: the raw march, the accumulated history, the upscale output,
   *  or the Run-5 refine debug view. */
  readonly compositeSource: 'march' | 'accum' | 'upscale' | 'refine-view';
  /** Run 5: the refine twins' bindings (march target + refine uniforms); null unless created with `refine`. */
  readonly refineSource: RefineSource | null;
  /** Run 5: [0] re-lit rgb + clip depth (accepted iff w < 1), [1] world normal; output-res; null unless `refine`. */
  readonly refineTarget: THREE.RenderTarget | null;
  /** Run 5: run the refine pass (cfg.x). Throws if the layer was not created with `refine`. */
  setRefine(on: boolean): void;
  readonly refine: boolean;
  /** Run 5: the refine entry's tuning (cfg.y/z/w). Units:
   *  - `reject` in MARCH texels — the pixel is discarded when |sdf| exceeds it times the march
   *    texel's world footprint (2·t·aaCfg.x). Clamped to >= 0; default 1.
   *  - `normalEps` in OUTPUT-pixel footprints — the normal stencil is it times t·aaCfg.x.
   *    Clamped to >= 0; default 0.25.
   *  - `steps` — Newton steps, rounded and clamped to the integer range 0..8; default 2. */
  setRefineCfg(cfg: { reject?: number; normalEps?: number; steps?: number }): void;
  readonly refineCfg: { reject: number; normalEps: number; steps: number };
  /** Run 5: the Gate-1 picture in place of the composite source. */
  setRefineView(on: boolean): void;
  readonly refineView: boolean;
  /** CAPTURE JITTER (neural upscale P3, spec 2026-09-11-neural-upscale-p3-training-design.md §1):
   *  a fixed sub-pixel view offset in output px, applied around the march only. `null` turns it
   *  off. Refused (returns false) while temporal accumulation or any field style is on — both drive
   *  their own view offset — and dropped if either turns on later. */
  setMarchJitter(offset: readonly [number, number] | null): boolean;
  readonly marchJitter: readonly [number, number] | null;
  resetTemporalAccum(): void;
  readonly temporalAccum: {
    on: boolean; alpha: number; epoch: number; frames: number; convergedFrames: number;
  };
  readonly temporalStart: { on: boolean; margin: number; slope: number; maxStart: number };
  /** Registers the bodies (one pass each, front to back) and the gib chunks
   *  (one shared final pass, gated by every body). Call every frame before
   *  render(); with the gate off these lists are simply not walked.
   *
   *  CROWD STAGE A: under `?crowd=1` one entry here is a CrowdType's SINGLE
   *  instanced mesh drawing N instances. sortFrontToBack and
   *  temporalMarginForMotion then treat it as ONE body at its mesh position,
   *  so the temporal-start margin is measured from mesh translation rather
   *  than each instance's own — conservative (never too small), and the extra
   *  work is a few pixels of an over-wide start, never a visible seam. */
  setBodies(bodies: THREE.Object3D[], chunks: THREE.Object3D[]): void;
  /** The accumulated-depth gate. OFF = one march pass, bit-identical to the
   *  pre-task-5 frame. ON = one pass per body, nearest first, each gated and
   *  bounded by the depth every nearer pass recorded. */
  setDepthGate(on: boolean): void;
  readonly depthGate: boolean;
  /**
   * ATTRIBUTION SEAM (pass timing, 2026-09-07). With the depth gate off the
   * bodies and the gib chunks march in ONE pass. 'split' draws the chunks in
   * a second pass into the same target (autoClear off, same depth test —
   * the hardware resolves the overlap exactly as one pass would) so the
   * pass timer can label them apart ('sdf:march' vs 'sdf:march-chunks').
   * 'skip' omits the chunk pass entirely: a WRONG frame on purpose, the
   * diagnostic ceiling for what chunk work costs. 'merged' is the ship path.
   */
  setChunkPass(mode: 'merged' | 'split' | 'skip'): void;
  readonly chunkPass: 'merged' | 'split' | 'skip';
  /** One-pixel footprint radius per unit distance (tan(fovY/2) / passHeight),
   *  for the march's AA epsilon. Follows the adaptive resolution ladder. */
  readonly pixelConeK: number;
  dispose(): void;
}

export interface SdfLayerOptions {
  /** Allocate a second march attachment carrying the VIEW-space shading normal and render the
   *  march with a renderer-level MRT into it (neural upscale rgbn/rgbdn inputs). Dev-only: the
   *  shipped boot keeps the single-attachment target and its exact frame. */
  marchNormals?: boolean;
  /** Run 5: allocate the output-res refine targets and run the per-body refine pass; implies `marchNormals`. */
  refine?: boolean;
  /** Flame tongues (flame-tongues task 2): allocate a FOURTH march attachment carrying the
   *  per-pixel burn mask (rgb = burn, char, fire) and expose it as `marchBurnTexture` for the
   *  post-aa tongue pass. Dev-only like `marchNormals`; off leaves the target and its frame
   *  byte-identical to the shipped boot. Independent of `marchNormals` (the lab runs it alone). */
  marchBurn?: boolean;
  /** Motion vectors step 2 (MOTION-VECTORS-PLAN.md): allocate the object-motion MRT attachment
   *  ('marchMotion', the LAST attachment) that temporal accumulation v2 reprojects with. Boot-time,
   *  because the attachment count is fixed when the march target is created. */
  marchMotion?: boolean;
}
