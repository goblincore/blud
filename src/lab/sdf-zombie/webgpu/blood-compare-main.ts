// src/lab/sdf-zombie/webgpu/blood-compare-main.ts
//
// Entry point for the blood-surface comparison page: one BloodSim rendered under several reconstruction variants and a splash shape.
//
// THE HONEST SYNCHRONIZED COMPARISON PAGE (blood-surface comparison task,
// 2026-09-13).
//
// One canvas, one BloodSim, one blood state per frame. Variants are re-renders
// of the SAME simulation frame under different renderer settings, so a
// difference on screen cannot come from the two sides having simulated
// different droplets:
//
//   original              the shipped floored-nearest goo surface
//   original-connections  shipped surface + derived strands (sheets opt-in)
//   smooth                continuous reconstruction + AA silhouette coverage
//   smooth-connections    both candidates together
//
// TWO ORTHOGONAL AXES (2026-09-13, reference-directed slug splash):
//
//   shape    'current' = the shipped droplet sim, rendered through a
//                       reconstruction variant below (the accepted Smooth path
//                       and the original both live here).
//            'splash'  = the NEW procedural impact crown (impact-splash.ts):
//                       curved fan/sheet lobes, ragged material-space holes,
//                       detached droplets. It is a different SHAPE, not a
//                       filter, and it renders alone so the two can never be
//                       confused. It opens FROZEN at a representative crown
//                       moment, loops when played, and has its own reset.
//   filter   Original / Smooth / connections — applies to shape 'current'
//            only; switching shape does not change the camera, seed or time
//            controls, so the comparison is not confounded by framing.
//
// Single view shows one variant full-frame. WIPE view renders two variants
// into two full-size offscreen targets and wipes B over A with a scissor at a
// chosen fraction — both sides keep full output resolution and equal aspect
// pixel sizes (an earlier scissored side-by-side squashed each 800x600 frame
// into half the canvas). The sim never advances between the two.
//
// It reuses the PRODUCTION functions — createGooLayer, createBloodSim, burst,
// spawnWoundDroplets, spawnImpactGout, stepBlood, connectionBlobsForSim,
// createBloodView — and applies the GAME defaults via goo-presets (which a
// source test keeps in sync with game-main). The blood VIEW is the game's own
// configuration: mist sprites and floor splats visible, beads/ribbons hidden
// while the goo carries the body. Only the scene is a fixture (grey-box floor,
// body proxy, obstacle), because booting the real dungeon here would add a
// second scene to keep in sync for no comparison value.
//
// RESOLUTION IS SPLIT, not conflated: the output canvas is a fixed 800x600,
// but the goo density grid is sized from a SEPARATE source grid (default
// 400x300, the game's march size) at the game's 0.5 density scale, so the
// reconstructed grid matches the game rather than the canvas.
//
// STARTS PAUSED: the animation loop is stopped after one present, and no GPU
// work happens again until Play or Step. WebGPU compile, visual parity and
// performance are NOT verified by this page's existence — it has to be looked
// at by a human on a GPU that is not busy training.

import { impactSplashPresets } from './impact-splash-profiles';
import * as THREE from 'three/webgpu';
import { uniform, texture, vec4, mul, oneMinus, add, uv, vec2 } from 'three/tsl';
import { createLabRenderer, type LabRendererHandle } from './lab-renderer';
import {
  createGooLayer, GOO_TUNING, type GooLayer, type GooDensityBlob, type GooReconstruction,
} from './goo-layer';
import { applyGameGooDefaults, GAME_GOO_DEFAULTS } from './goo-presets';
import {
  createBloodSim, burst, spawnWoundDroplets, spawnImpactGout, stepBlood, emitTrails,
  type BloodSim, type DensityPack,
} from '../blood-sim';
import { connectionBlobsForSim } from './blood-connections';
import { createBloodView, type BloodView } from './blood-view-gpu';
import { getCurlVolumeData } from './curl-volume-node';
import type { CurlFlow } from '../curl-sample';
import {
  createImpactSplashLayer, IMPACT_SPLASH_TUNING,
  type ImpactSplashEvent, type ImpactSplashLayer, type ImpactSplashSpriteMode,
} from './impact-splash';
import {
  SHUTTER_PRESETS, DEFAULT_REFERENCE_FPS, exposureMs, shutterPreset,
  resolveExposureSeconds, clampSampleCount,
  type ShutterPresetId, type ShutterMode,
} from './shutter-timing';
import {
  recordTimeline, type ShutterTimeline,
} from './shutter-timeline';
import {
  SHUTTER_REFERENCES, DEFAULT_SHUTTER_SAMPLES, DEFAULT_MAX_STREAK_PX,
  planShutterSamples, splitSimForShutter, movingSimAt, referenceBudget,
  type ShutterReferenceId,
} from './shutter-reference';
import {
  createShutterResolve, planSweepStamps, rasterizeSweepSeed, seedDimsForOutput,
  SHUTTER_CANDIDATE_TAPS, DEFAULT_DEPTH_BIAS_M, EMPTY_SEED_STATS,
  type ShutterResolveHandle, type ShutterProjection, type SweepSeedStats, type SeedOwnership,
} from './shutter-blur';
import {
  installPassTiming, beginPassFrame, setPassLabel, attributePassSamples,
  type PassTiming,
} from './gpu-pass-timing';
import {
  BLOOD_MIX_LIMITS, BLOOD_MIX_NAMES, bloodMixHasSpray, bloodMixNameOf, bloodMixRecipe, bloodMixSplashLayers,
  parseBloodMix, resolveBloodMix, type BloodMix, type BloodMixInput, type BloodMixName, type BloodMixSheets, type BloodMixSpray,
} from '../blood-mix';
import type { Vec3 } from '../types';

// -------------------------------------------------------------------------
// Variants
// -------------------------------------------------------------------------

export type VariantId = 'original' | 'original-connections' | 'smooth' | 'smooth-connections';

export interface Variant {
  id: VariantId;
  label: string;
  reconstruction: GooReconstruction;
  connections: boolean;
}

export const VARIANTS: Variant[] = [
  { id: 'original', label: 'Original', reconstruction: 'original', connections: false },
  { id: 'original-connections', label: 'Original + connections', reconstruction: 'original', connections: true },
  { id: 'smooth', label: 'Smooth', reconstruction: 'smooth', connections: false },
  { id: 'smooth-connections', label: 'Smooth + connections', reconstruction: 'smooth', connections: true },
];

function variantById(id: VariantId): Variant {
  return VARIANTS.find(v => v.id === id) ?? VARIANTS[0]!;
}

// -------------------------------------------------------------------------
// SHAPE AXIS (Current slug vs Impact splash) — deliberately SEPARATE from the
// reconstruction/filter variants above. The two are orthogonal questions:
//   shape 'current'  = the shipped droplet sim, rendered through one of the
//                      Original/Smooth/etc. reconstruction variants.
//   shape 'splash'   = the procedural crown module, which is a different
//                      SHAPE (crown/fan/sheets), not a different filter.
// Both use the SAME camera, seed and elapsed-time controls, so a reviewer can
// flip shape without the comparison being confounded by a moved camera.
// -------------------------------------------------------------------------

export type ShapeId = 'current' | 'splash';

export const SHAPES: { id: ShapeId; label: string }[] = [
  { id: 'current', label: 'Current slug (sim + reconstruction)' },
  { id: 'splash', label: 'Impact splash (layered sprites)' },
];

/** The splash event's origin: the SAME front-of-proxy wound the current slug
 *  burst uses ([0, 1.35, 0.55]), so the two shapes are the same event seen
 *  two ways. `+Z` is OUTWARD (toward the default camera), which is the wound
 *  normal pointing off the front of the body proxy — not world-up. */
export const SPLASH_ORIGIN: Vec3 = [0, 1.35, 0.55];
export const SPLASH_DIRECTION: Vec3 = [0, 0, 1];
/** The fixture's floor plane, which the baked sheets fall onto. */
export const SPLASH_FLOOR_Y = 0;
/** The representative crown moment the preview freezes on by default: the
 *  crown has expanded and begun to tear, before dissolve eats the sheets. */
export const SPLASH_CROWN_SEC = 0.30;

// -------------------------------------------------------------------------
// Sizes and the per-variant render order (both exported for CPU tests)
// -------------------------------------------------------------------------

/** The fixed output canvas. The goo surface composites here at full res. */
export const COMPARE_OUTPUT = { width: 800, height: 600 } as const;

export interface SourcePreset { id: string; label: string; width: number; height: number }

/**
 * The MARCH/SOURCE grid the goo density target is derived from. The game
 * marches at 400x300 and the density scale is 0.5, i.e. a 200x150 density
 * field; sizing this from the 800x600 canvas instead doubles the field and
 * makes every silhouette twice as fine as the game's. Exposed as a control so
 * the mismatch is visible rather than hidden.
 */
export const COMPARE_SOURCE_PRESETS: SourcePreset[] = [
  { id: '400x300', label: '400x300 (game march)', width: 400, height: 300 },
  { id: '200x150', label: '200x150 (half march)', width: 200, height: 150 },
  { id: '800x600', label: '800x600 (output size, NOT the game)', width: 800, height: 600 },
];

export interface VariantFrameDeps {
  gooLayer: GooLayer;
  sim: BloodSim;
  camera: THREE.PerspectiveCamera;
  /** Renders the fixture scene into `target` (null = canvas). Invoked from
   *  inside gooLayer.render()'s `between` hook, i.e. after density/blur and
   *  before the surface composite. */
  renderScene: (target: THREE.RenderTarget | null) => void;
}

/**
 * Apply one variant and render it. THE ORDER IS THE FIX for the empty-field
 * blocker: the variant's reconstruction and extra blobs are set FIRST, then
 * the camera's world matrices are refreshed, then the density instancer is
 * synced from the SAME sim + camera (no simulation step), and only then does
 * the goo layer render. Without the sync the instance matrices stay zeroed,
 * the density field is empty, and NO blood is drawn — for every variant.
 *
 * Exported so a mock test can pin the call order and object identity without
 * a GPU; the page calls this for every variant, single and wipe.
 */
export function renderVariantFrame(
  deps: VariantFrameDeps, v: Variant, extras: readonly GooDensityBlob[],
  target: THREE.RenderTarget | null,
): void {
  const { gooLayer, sim, camera, renderScene } = deps;
  gooLayer.setReconstruction(v.reconstruction);
  gooLayer.setExtraBlobs(extras);
  gooLayer.setOutputTarget(target);
  camera.updateMatrixWorld();
  gooLayer.sync(sim, camera);
  gooLayer.render(camera, () => { renderScene(target); });
}

type ScenarioId = 'burst' | 'jet' | 'overlap' | 'landing' | 'bleed' | 'trail' | 'crossing';
const SCENARIOS: { id: ScenarioId; label: string }[] = [
  { id: 'burst', label: 'burst (slug impact)' },
  { id: 'jet', label: 'jet (sustained wound)' },
  { id: 'overlap', label: 'overlap (two close gouts)' },
  { id: 'landing', label: 'landing (floor pools)' },
  // Shutter fixtures (task 1): the three motion classes the plan names.
  { id: 'bleed', label: 'bleed (slow wound dribble)' },
  { id: 'trail', label: 'trail (fast gib-like 6 m/s)' },
  { id: 'crossing', label: 'crossing (opposed streams)' },
];

/** Local seeded RNG — the sim's own draw source on this page, so a seed
 *  reproduces the whole scenario. Not a rendering function; kept explicit
 *  rather than importing a heavy module for four lines. */
function makeSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// -------------------------------------------------------------------------

async function bootstrap(): Promise<void> {
  const mount = document.getElementById('app');
  const errEl = document.getElementById('errors');
  const diagEl = document.getElementById('diag')!;
  const controlsEl = document.getElementById('controls')!;
  const pausedEl = document.getElementById('paused');
  const statusEl = document.getElementById('status');
  if (!mount || !controlsEl || !diagEl) throw new Error('comparison page DOM is incomplete');

  const fail = (err: unknown): void => {
    const msg = errorMessage(err);
    console.error('[blood-compare] bootstrap failed', err);
    if (errEl) errEl.textContent = `FAILED: ${msg}`;
  };

  let handle: LabRendererHandle;
  try {
    handle = await createLabRenderer(mount, {
      mode: 'fixed', width: COMPARE_OUTPUT.width, height: COMPARE_OUTPUT.height,
    });
  } catch (err) {
    fail(err);
    return;
  }
  if (handle.backend !== 'webgpu') {
    fail(new Error(`backend is '${handle.backend}' — this page is WebGPU-only (a fallback frame is not evidence)`));
    return;
  }

  const { renderer, scene, camera } = handle;
  // Per-pass GPU timestamps for the task-3 cost report. trackTimestamp is on
  // (lab-renderer) and the backend labels every render/compute pass; a no-op
  // on a backend without the feature (which the page already rejects).
  const passTiming: PassTiming = installPassTiming(renderer);
  scene.fog = null;
  const bgDark = new THREE.Color(0x1a1116);
  const bgNeutral = new THREE.Color(0x8a8a8a);
  let background = bgDark;
  renderer.setClearColor(background);

  // --- fixture scene -----------------------------------------------------
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(24, 24),
    new THREE.MeshStandardMaterial({ color: 0x37262c, roughness: 1, metalness: 0 }),
  );
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);

  const bodyProxy = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.32, 0.9, 6, 12),
    new THREE.MeshStandardMaterial({ color: 0x6a5a55, roughness: 0.9, metalness: 0 }),
  );
  bodyProxy.position.set(0, 1.35, 0);
  scene.add(bodyProxy);

  const obstacle = new THREE.Mesh(
    new THREE.BoxGeometry(0.9, 1.2, 0.5),
    new THREE.MeshStandardMaterial({ color: 0x4a4a52, roughness: 1, metalness: 0 }),
  );
  obstacle.position.set(0.75, 1.0, -0.35);
  scene.add(obstacle);

  // --- goo layer with the GAME defaults ----------------------------------
  // The rig is the page's own light, matching the handle's sun; the goo and
  // the fixture are lit by the same direction and key colour.
  const rig = {
    lightDir: uniform(new THREE.Vector3(4, 10, 6).normalize()),
    keyColor: uniform(new THREE.Color(0xffeccd)),
    lightCfg: uniform(new THREE.Vector2(1.1, 0.45)),
  };
  const gooLayer: GooLayer = createGooLayer(renderer, rig);
  applyGameGooDefaults(gooLayer);
  // Mode 'depth' is the game default (goo-presets) — depth-tested against the
  // fixture so the obstacle fixture actually occludes.

  // --- production blood view, GAME visibility ----------------------------
  // Identical options to game-main's createBloodView: depth-writing cutout
  // droplets, game droplet scale, volume-conserving filament stretch, mist
  // and ribbons enabled. Visibility is the game's too: the goo surface
  // replaces the hard-edged beads/ribbons, MIST STAYS (the sparse-case floor),
  // and floor splats stay (the goo does not draw decals). Blanking mist would
  // flatter the candidate by deleting real blood the game shows.
  const bloodView: BloodView = createBloodView({
    dropletDepthWrite: true,
    dropletViewScale: 0.5,
    stretch: { k: 0.5, max: 3.5, thin: true },
    mist: true,
    ribbons: true,
  });
  for (const o of bloodView.objects) scene.add(o);
  bloodView.setBeadsVisible(false);
  bloodView.setMistVisible(true);

  // --- impact splash layer (shape axis) ----------------------------------
  // Shares the goo rig's light uniform NODES, so the crown and the goo are lit
  // by one key. It lives in the fixture scene and is hidden in 'current' mode,
  // so the shipped slug render is untouched. The event is emitted on demand by
  // the shape control; the layer is CPU-only to build (no GPU work until the
  // page renders one frame).
  const splashLayer: ImpactSplashLayer = createImpactSplashLayer({ rig });
  scene.add(splashLayer.object);

  // --- render targets for the wipe view ----------------------------------
  const targetOpts = { depthBuffer: true, type: THREE.HalfFloatType } as const;
  let contentW = renderer.domElement.width;
  let contentH = renderer.domElement.height;
  const rtA = new THREE.RenderTarget(contentW, contentH, targetOpts);
  const rtB = new THREE.RenderTarget(contentW, contentH, targetOpts);
  // Same first-initialisation discipline the goo layer and sdf-layer use: a
  // lazily-created target texture sampled inside the encoder that first
  // samples it gets the whole submit rejected, so the targets are explicitly
  // rendered once (cleared) after every allocation.
  let rtTargetsNeedInit = true;

  const blitCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
  blitCam.position.z = 1;
  function makeBlit(tex: THREE.Texture): THREE.Mesh {
    const m = new THREE.MeshBasicNodeMaterial();
    const t = texture(tex);
    m.colorNode = vec4(t.r, t.g, t.b, 1.0) as never;
    m.depthTest = false;
    m.depthWrite = false;
    m.fog = false;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m);
    mesh.frustumCulled = false;
    return mesh;
  }
  const blitA = makeBlit(rtA.texture);
  const blitB = makeBlit(rtB.texture);
  const blitSceneA = new THREE.Scene(); blitSceneA.add(blitA);
  const blitSceneB = new THREE.Scene(); blitSceneB.add(blitB);

  // --- shutter sampled-reference targets (task 1) ------------------------
  // refScene: the sharp half — fixture + static pools/guts (no selected
  //   moving blood). refAccum: half-float accumulation of the selected moving
  //   blood, shaded SEPARATELY at each exposure sample as working-linear
  //   premultiplied colour+coverage (One/One into the target) and divided once
  //   by the sample count in the composite. refAccum carries the frozen scene
  //   DEPTH so the layer depth-tests against the fixture.
  const refAccum = new THREE.RenderTarget(contentW, contentH, targetOpts);
  const refScene = new THREE.RenderTarget(contentW, contentH, targetOpts);
  // SAMPLEABLE depth for the efficient candidate's per-pixel occlusion test: a
  // plain depth buffer is an attachment, not a texture (post-aa's precedent).
  // three's Textures.updateRenderTarget resizes it alongside the target.
  refScene.depthTexture = new THREE.DepthTexture(1, 1);
  let refTargetsNeedInit = true;
  // colourWrites off: the frozen fixture writes refAccum's depth only.
  const depthOnly = new THREE.MeshBasicMaterial({ colorWrite: false });
  const refScale = uniform(0);
  const compMat = new THREE.MeshBasicNodeMaterial();
  {
    // The goo surface composite (and the scene render it wraps) lands in an
    // offscreen target with the opposite vertical orientation to the canvas
    // blit path (measured: the wipe showed the sampled half vertically
    // mirrored against the sharp half). Sampling with Y inverted puts the
    // reference back in the scene's orientation; the blit then treats refScene
    // and refAccum exactly like rtA/rtB.
    const sampleUv = vec2(uv().x, oneMinus(uv().y));
    const sceneTex = texture(refScene.texture, sampleUv);
    const accumTex = texture(refAccum.texture, sampleUv);
    // out = scene*(1 - avgCoverage) + avgPremultipliedColour, all in the
    // scene's working-linear space. Dividing coverage by the SAME sample count
    // is what keeps the background contribution normalized: an uncovered pixel
    // (a = 0) keeps its full background, a fully covered one loses it once.
    const cov = mul(accumTex.a as never, refScale as never);
    compMat.colorNode = vec4(
      add(mul(sceneTex.rgb as never, oneMinus(cov) as never) as never,
        mul(accumTex.rgb as never, refScale as never) as never) as never,
      1.0,
    ) as never;
    compMat.depthTest = false;
    compMat.depthWrite = false;
    compMat.fog = false;
  }
  const compMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), compMat);
  compMesh.frustumCulled = false;
  const compScene = new THREE.Scene(); compScene.add(compMesh);

  // --- efficient shutter candidate state (task 2) ------------------------
  // LAZILY created: while the candidate is not selected (or exposure is off)
  // there is NO allocation and NO extra pass beyond task 1's established
  // overhead. A resize disposes and rebuilds on next use, so the targets are
  // never stale. Every buffer here is reused across frames; nothing allocates
  // per frame.
  let candLayer: THREE.RenderTarget | null = null;
  let candSeedTex: THREE.DataTexture | null = null;
  let candSeedData: Float32Array | null = null;
  let candOwnership: SeedOwnership | null = null;
  let candResolve: ShutterResolveHandle | null = null;
  let candSeedW = 0;
  let candSeedH = 0;
  let candSeedScale = 1;
  let candDepthBias = DEFAULT_DEPTH_BIAS_M;
  const candViewProj = new THREE.Matrix4();
  let lastCandidateStats: (SweepSeedStats & {
    width: number; height: number; taps: number; seedScale: number; depthBias: number;
    /** CPU time to plan + rasterize the seed this frame, milliseconds. */
    buildMs: number;
    passes: { sceneRenders: number; gooChains: number; fullscreen: number };
  }) | null = null;

  function disposeCandidate(): void {
    candLayer?.dispose(); candLayer = null;
    candSeedTex?.dispose(); candSeedTex = null;
    candSeedData = null; candOwnership = null;
    candResolve?.dispose(); candResolve = null;
    candSeedW = 0; candSeedH = 0;
  }

  // SOURCE grid (march grid), separate from the fixed output canvas.
  let sourceW = COMPARE_SOURCE_PRESETS[0]!.width;
  let sourceH = COMPARE_SOURCE_PRESETS[0]!.height;

  function applySizes(): void {
    contentW = renderer.domElement.width;
    contentH = renderer.domElement.height;
    rtA.setSize(contentW, contentH);
    rtB.setSize(contentW, contentH);
    rtTargetsNeedInit = true;
    refAccum.setSize(contentW, contentH);
    refScene.setSize(contentW, contentH);
    refTargetsNeedInit = true;
    // A resize invalidates the candidate's output-sized targets and seed
    // buffer; they rebuild on the next candidate frame (and only then).
    disposeCandidate();
    // Density target = sourceGrid * densityScale (game 0.5), NOT the output
    // size. The surface composite still runs at the output resolution.
    gooLayer.setSize(sourceW, sourceH);
  }
  applySizes();
  window.addEventListener('resize', applySizes);

  /** Explicit one-time clear of the wipe targets after (re)allocation. */
  function initRenderTargets(): void {
    if (!rtTargetsNeedInit) return;
    rtTargetsNeedInit = false;
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = true;
    renderer.setRenderTarget(rtA); renderer.clear(true, true, true);
    renderer.setRenderTarget(rtB); renderer.clear(true, true, true);
    renderer.setRenderTarget(null);
    renderer.autoClear = prevAutoClear;
  }

  /** Same first-clear discipline for the two shutter reference targets. */
  function initRefTargets(): void {
    if (!refTargetsNeedInit) return;
    refTargetsNeedInit = false;
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = true;
    renderer.setRenderTarget(refAccum); renderer.clear(true, true, true);
    renderer.setRenderTarget(refScene); renderer.clear(true, true, true);
    renderer.setRenderTarget(null);
    renderer.autoClear = prevAutoClear;
  }

  // --- simulation --------------------------------------------------------
  const sim: BloodSim = createBloodSim();
  // FLOW A/B SIM (blood-curl-spike). Curl changes the SIM, not just the
  // render, so baseline-vs-flow on the SAME frame needs two sims at the same
  // seed, scenario and event time, differing ONLY by the curl setting. This is
  // a literal (not createBloodSim) so the page keeps its ONE factory call site
  // — the same reason the shutter timeline uses a literal scratch sim.
  const flowSim: BloodSim = { droplets: [], splats: [], clocks: {} };
  let seed = 12345;
  let rng = makeSeededRng(seed);
  // The shape comparison prefers the one-shot slug burst: it is the same
  // event as the procedural crown (one wound, one origin), so both shapes can
  // be frozen at the SAME elapsed event time. A sustained 'jet' has no single
  // event time to match.
  let scenario: ScenarioId = 'burst';
  let frame = 0;
  let simTime = 0;
  let emitterAge = 0;
  let emitterAcc = 0;
  let emitterAccB = 0;
  let eventTimer = 0;
  let speed = 1;
  let playing = false;
  // SHARED ELAPSED EVENT TIME (seconds since the impact). BOTH shapes are
  // reconstructed from this one clock, so `current` at t and `splash` at t
  // are the same moment of the same event — never jet-frame-30 vs an
  // unrelated 0.3 s crown.
  let eventTime = SPLASH_CROWN_SEC;
  /** One-shot clock length for both shapes while playing. */
  const LOOP_SEC = IMPACT_SPLASH_TUNING.lifetimeSec;
  // STABLE EMITTER STREAMS: every emission site gets a real id, never a
  // proximity guess. Each burst/gout is its own stream; a sustained wound
  // keeps one stream for its whole life. The connection builder refuses
  // untagged droplets, so a bug here shows up as missing connections rather
  // than a false bridge between two wounds.
  let streamSeq = 1;
  let scenarioStream = 1;
  // Second stream for the opposed crossing fixture: ONE EMITTER IS NOT ONE
  // STREAM for two independent wounds.
  let scenarioStreamB = 2;

  // --- FLOW (curl) settings — blood-curl-spike -------------------------
  // The shared divergence-free field advects airborne droplets so a spray
  // moves as ONE volume instead of N specks. ALL of these default to the
  // shipped look: curlOn false, so stepBlood gets no flow and the sim is
  // byte-identical to today (blood-sim.test.ts pins it). The page is the only
  // place these are switched on; the game never passes them.
  let curlOn = false;
  // The values the capture sweep judged best (strength 3.5 / scale 2.0 / drift
  // 0.8): strong enough to reorganise a dense spray, not so strong it scatters.
  let curlStrength = 3.5;
  let curlScale = 2;
  let curlDrift = 0.8;
  // Soft-particle fade distance (metres) on the translucent blood elements.
  // 0 is inert, i.e. today's look.
  let softFadeM = 0;
  // The wipe can straddle a VARIANT (Original vs Smooth), the FLOW look
  // (baseline | curl+fade), the DENSITY look (baseline | packed) or the
  // PER-STREAM look (packed stream-blind | packed per-stream). The last three
  // are what let the owner judge those techniques on the SAME frame and filter.
  type WipeAxis = 'variant' | 'flow' | 'density' | 'perStream';
  let wipeAxis: WipeAxis = 'variant';

  // --- DENSITY (packing) settings — blood-density spike ------------------
  // Cohesion is a metaball-packing problem: the goo only fuses neighbours
  // whose density peaks overlap, so a spray reads as connected only when it is
  // emitted TIGHTER / DENSER / BIGGER, or the goo blobs are widened (sizeScale,
  // threshold, blur). These are the two halves of that family. EVERY value
  // defaults to the shipped game look — emission multipliers all 1, goo at
  // GAME_GOO_DEFAULTS (sizeScale 0.14, threshold 0.65, blur 0) — so a page
  // boot with no change renders exactly the current frame, and the game (which
  // never reads any of this) is byte-identical (blood-sim.test.ts pins the
  // neutral pack).
  interface DensityGooPack {
    sizeScale: number; threshold: number; blurPx: number;
    /** PER-STREAM FUSION (blood-per-stream spike): the layer flag plus its
     *  optional launch fuse ramp. Default OFF/0 = the shipped stream-blind
     *  field exactly. */
    perStream: boolean; streamRamp: number;
  }
  const SHIPPED_GOO: DensityGooPack = {
    sizeScale: GAME_GOO_DEFAULTS.sizeScale,
    threshold: GAME_GOO_DEFAULTS.threshold,
    blurPx: GAME_GOO_DEFAULTS.blurPx,
    perStream: false,
    streamRamp: 0,
  };
  const DENSITY_DEFAULTS = {
    coneScale: 1, countMul: 1, sizeMul: 1,
    gooSizeScale: SHIPPED_GOO.sizeScale,
    gooThreshold: SHIPPED_GOO.threshold,
    gooBlurPx: SHIPPED_GOO.blurPx,
    perStream: false,
    streamRamp: 0,
  };
  const density = { ...DENSITY_DEFAULTS };

  /** The emission half of the pack, for the sim rebuild. */
  function densityEmission(): DensityPack {
    return { coneScale: density.coneScale, countMul: density.countMul, sizeMul: density.sizeMul };
  }
  /** The goo half of the pack, for the layer's fusion knobs. */
  function densityGoo(): DensityGooPack {
    return {
      sizeScale: density.gooSizeScale, threshold: density.gooThreshold, blurPx: density.gooBlurPx,
      perStream: density.perStream, streamRamp: density.streamRamp,
    };
  }
  function applyGooDensity(p: DensityGooPack): void {
    gooLayer.setSizeScale(p.sizeScale);
    gooLayer.setThreshold(p.threshold);
    gooLayer.setBlurPx(p.blurPx);
    gooLayer.setPerStream(p.perStream);
    gooLayer.setStreamRamp(p.streamRamp);
  }
  /** True when packing is not the shipped look, so the second sim is needed. */
  function densityActive(): boolean {
    return density.coneScale !== 1 || density.countMul !== 1 || density.sizeMul !== 1
      || density.gooSizeScale !== SHIPPED_GOO.sizeScale
      || density.gooThreshold !== SHIPPED_GOO.threshold
      || density.gooBlurPx !== SHIPPED_GOO.blurPx
      || density.perStream !== SHIPPED_GOO.perStream
      || density.streamRamp !== SHIPPED_GOO.streamRamp;
  }

  /** The curl base for one rebuild, or null for the shipped no-flow sim. */
  function curlBase(enabled: boolean): Omit<CurlFlow, 'time'> | null {
    if (!enabled || curlStrength === 0) return null;
    // getCurlVolumeData() builds the shared 64^3 CPU volume once, on first use.
    return {
      data: getCurlVolumeData(), strength: curlStrength, scale: curlScale, drift: curlDrift,
    };
  }

  /** Is the flow-side sim needed for the current view? The shutter axis is a
   *  separate comparison and deliberately stays on the shipped baseline sim. */
  function flowSimNeeded(): boolean {
    if (shape !== 'current' || compareMode !== 'surface') return false;
    return curlOn || densityActive() || (wipe && (wipeAxis === 'flow' || wipeAxis === 'density' || wipeAxis === 'perStream'));
  }

  /** Does the second ("look") sim carry the DENSITY pack on this view? The
   *  FLOW axis isolates curl, so it deliberately keeps the shipped packing;
   *  the DENSITY axis and the single experiment view carry it. */
  function flowUseDensity(): boolean {
    return !(wipe && wipeAxis === 'flow');
  }

  /** The trail fixture's fast source crosses the frame in this long. */
  const TRAIL_CROSS_SEC = 0.6;
  const TRAIL_SPEED = 6;

  function clearSim(): void {
    sim.droplets.length = 0;
    sim.splats.length = 0;
    for (const key of Object.keys(sim.clocks)) delete sim.clocks[Number(key)];
  }

  /**
   * ONE scenario state shape, used by BOTH the live sim and the shutter
   * reference's scratch sim. The live path keeps its page-level variables and
   * marshals them through this object, so the recorded timeline is stepped by
   * the exact same code as the visible simulation and cannot drift from it.
   */
  interface ScenarioState {
    sim: BloodSim;
    rng: () => number;
    frame: number;
    emitterAge: number;
    emitterAcc: number;
    emitterAccB: number;
    eventTimer: number;
    streamA: number;
    streamB: number;
    /** Seconds this state's sim has been stepped (drives the curl drift). */
    simTime: number;
    /** Emission density pack for this state (blood-density spike). Absent =
     *  the shipped profile exactly; the baseline sim never carries one. */
    pack?: DensityPack;
  }

  function liveState(): ScenarioState {
    return {
      sim, rng, frame, emitterAge, emitterAcc, emitterAccB, eventTimer,
      streamA: scenarioStream, streamB: scenarioStreamB, simTime, pack: undefined,
    };
  }
  function storeState(st: ScenarioState): void {
    rng = st.rng; frame = st.frame; emitterAge = st.emitterAge;
    emitterAcc = st.emitterAcc; emitterAccB = st.emitterAccB; eventTimer = st.eventTimer;
    simTime = st.simTime;
  }
  function freshState(target: BloodSim, seedValue: number): ScenarioState {
    return {
      sim: target, rng: makeSeededRng(seedValue), frame: 0, emitterAge: 0,
      emitterAcc: 0, emitterAccB: 0, eventTimer: 0, streamA: 1, streamB: 2, simTime: 0,
      pack: undefined,
    };
  }

  function fireBurstInto(st: ScenarioState, stream: number): void {
    // Use the game wound-impact emitter, outside the proxy and aimed
    // outward. The generic gib burst is too sparse for this comparison.
    spawnImpactGout(st.sim, 'slug', [0, 1.35, 0.55], [0, 0, -1], st.rng, stream, st.pack);
  }

  function fireGoutInto(st: ScenarioState, x: number, y: number, z: number, stream: number): void {
    // dirN is the incoming shot direction; the gout sprays back along -dirN
    // (toward the camera at +z).
    spawnImpactGout(st.sim, 'slug', [x, y, z], [0, 0, -1], st.rng, stream, st.pack);
  }

  /** Prime one emission stream at t=0 for the current scenario. */
  function primeScenarioInto(st: ScenarioState): void {
    streamSeq = 1;
    st.streamA = streamSeq++;
    st.streamB = streamSeq++;
    scenarioStream = st.streamA;
    scenarioStreamB = st.streamB;
    if (scenario === 'burst') fireBurstInto(st, st.streamA);
    if (scenario === 'overlap') {
      fireGoutInto(st, -0.28, 1.25, 0.36, st.streamA);
      fireGoutInto(st, 0.28, 1.35, 0.36, st.streamB);
    }
  }

  /**
   * Advance the raw simulation by an ALREADY speed-scaled dt. Pure in
   * (seed, scenario, dt sequence), so replaying from 0 always reproduces the
   * same frame at the same event time — for the live sim AND for the scratch
   * sim the shutter timeline records.
   *
   * `flowBase` (optional) is the curl setting WITHOUT its time; the step's own
   * sim time is filled in so the shared field scrolls as the rebuild advances.
   * `null` is the shipped no-flow sim (bit-identical).
   */
  function advanceScenarioState(
    st: ScenarioState, sdt: number, flowBase: Omit<CurlFlow, 'time'> | null = null,
  ): void {
    // The state's own emission pack (blood-density spike). Undefined on the
    // baseline sim: every spawn below then calls the shipped profile with no
    // extra rng draw.
    const pack = st.pack;
    st.frame++;
    st.simTime += sdt;
    switch (scenario) {
      case 'burst':
        st.eventTimer += sdt;
        if (st.eventTimer >= 1.6) { st.eventTimer = 0; fireBurstInto(st, streamSeq++); }
        break;
      case 'jet':
        st.emitterAcc = spawnWoundDroplets(
          st.sim, 'slug', st.emitterAge, [0, 1.35, 0.36], [0, 0.5, 1], sdt, st.emitterAcc, st.rng, st.streamA, pack,
        );
        st.emitterAge += sdt;
        break;
      case 'overlap':
        st.eventTimer += sdt;
        if (st.eventTimer >= 1.2) {
          st.eventTimer = 0;
          fireGoutInto(st, -0.28, 1.25, 0.36, streamSeq++);
          fireGoutInto(st, 0.28, 1.35, 0.36, streamSeq++);
        }
        break;
      case 'landing':
        st.emitterAcc = spawnWoundDroplets(
          st.sim, 'pellet', st.emitterAge, [0, 0.6, 0.36], [0, 0.5, 1], sdt, st.emitterAcc, st.rng, st.streamA, pack,
        );
        st.emitterAge += sdt;
        break;
      case 'bleed':
        // Slow wound dribble: the pellet profile's low speed band arcs a
        // short cohesive stream rather than a spray.
        st.emitterAcc = spawnWoundDroplets(
          st.sim, 'pellet', st.emitterAge, [0, 1.15, 0.32], [0, 0.15, 1], sdt, st.emitterAcc, st.rng, st.streamA, pack,
        );
        st.emitterAge += sdt;
        break;
      case 'trail': {
        // Fast gib-like trail: a point crossing the frame at 6 m/s emits the
        // production 20 Hz trail droplets (emitTrails), so the exposure
        // streaks are the production trail's own motion.
        st.eventTimer += sdt;
        if (st.eventTimer >= TRAIL_CROSS_SEC) st.eventTimer -= TRAIL_CROSS_SEC;
        const px = -1.4 + st.eventTimer * TRAIL_SPEED;
        emitTrails(st.sim, [{
          id: 1, pos: [px, 1.35, 0.32], vel: [TRAIL_SPEED, 0, 0], stream: st.streamA,
        }], sdt, st.rng);
        break;
      }
      case 'crossing':
        // Opposed streams: two stump wounds face each other, so overlapping
        // density carries genuinely opposite motion — the case a single
        // averaged motion vector cancels.
        st.emitterAcc = spawnWoundDroplets(
          st.sim, 'stump', st.emitterAge, [-0.35, 1.35, 0.34], [1, 0, 0], sdt, st.emitterAcc, st.rng, st.streamA, pack,
        );
        st.emitterAccB = spawnWoundDroplets(
          st.sim, 'stump', st.emitterAge, [0.35, 1.35, 0.34], [-1, 0, 0], sdt, st.emitterAccB, st.rng, st.streamB, pack,
        );
        st.emitterAge += sdt;
        break;
    }
    stepBlood(st.sim, sdt, st.rng, flowBase ? { ...flowBase, time: st.simTime } : undefined);
  }

  /** Clear one sim object (baseline or flow) without touching the other. */
  function clearSimObject(target: BloodSim): void {
    target.droplets.length = 0;
    target.splats.length = 0;
    for (const key of Object.keys(target.clocks)) delete target.clocks[Number(key)];
  }

  /**
   * Deterministically rebuild ONE sim state to `seconds`: clear, reseed, prime
   * the scenario at t=0, then step at a fixed 1/60 s. Used for BOTH the
   * baseline sim (`flowBase` null) and the flow sim (curl on), so the two
   * sides of the flow wipe are the same event from the same seed at the same
   * time — the only difference is the curl setting.
   */
  function simulateStateInto(
    st: ScenarioState, seconds: number, flowBase: Omit<CurlFlow, 'time'> | null,
    pack?: DensityPack,
  ): void {
    clearSimObject(st.sim);
    st.rng = makeSeededRng(seed);
    st.frame = 0;
    st.simTime = 0;
    st.emitterAge = 0;
    st.emitterAcc = 0;
    st.emitterAccB = 0;
    st.eventTimer = 0;
    // The emission pack must be set BEFORE priming: the t=0 gout/impact is a
    // spawn too, and a missing pack would make the first pulse the shipped one
    // (a subtle mismatch with the rest of the dense arc).
    st.pack = pack;
    primeScenarioInto(st);
    const steps = Math.max(0, Math.round(seconds * 60));
    for (let i = 0; i < steps; i++) advanceScenarioState(st, 1 / 60, flowBase);
  }

  const flowState: ScenarioState = freshState(flowSim, seed);

  /** Rebuild the flow-side sim at the shared event time, if the view needs it.
   *  The DENSITY axis (and the single experiment view) carries the packing
   *  pack; the FLOW axis keeps the shipped packing so it isolates curl. Curl
   *  itself follows the curlOn toggle, so a density-only experiment (curl off)
   *  is genuinely curl-free on BOTH sides of the wipe. */
  function simulateFlowTo(seconds: number): void {
    if (!flowSimNeeded()) return;
    simulateStateInto(flowState, seconds, curlBase(curlOn), flowUseDensity() ? densityEmission() : undefined);
  }

  /**
   * Deterministically rebuild the Current slug state AT `seconds` since the
   * event began. The baseline half is the shipped sim (no flow); the flow half
   * (when the view needs it) is a SECOND sim from the same seed, scenario and
   * event time, so a baseline|flow wipe compares two looks of ONE event rather
   * than two different sprays.
   */
  function simulateCurrentTo(seconds: number): void {
    const st = liveState();
    simulateStateInto(st, seconds, curlBase(false));
    storeState(st);
    simulateFlowTo(seconds);
  }

  // --- deterministic shutter timeline (on-demand, bounded) ----------------
  // The reference validates the RECORDED simulation, so it cannot re-step the
  // live sim while it renders alternatives. It records this instead: a
  // timestamped, identity-preserving timeline from a SCRATCH sim stepped with
  // the same scenario code and the same 1/60 s integration the live sim uses.
  // The live sim, its RNG and the stream counters are never mutated.
  //
  // The scratch uses a literal sim (not the createBloodSim factory) so the
  // page keeps a single factory call site — the fixture's one-sim invariant.
  const TIMELINE_DT = 1 / 60;
  const timelineCache = new Map<string, ShutterTimeline>();
  let timelineBuilds = 0;

  function timelineForCurrentEvent(): ShutterTimeline {
    const key = `${scenario}|${seed}|${eventTime.toFixed(5)}`;
    const cached = timelineCache.get(key);
    if (cached) return cached;
    const scratch: BloodSim = { droplets: [], splats: [], clocks: {} };
    const st = freshState(scratch, seed);
    const savedSeq = streamSeq;
    const savedStream = scenarioStream;
    const savedStreamB = scenarioStreamB;
    let timeline: ShutterTimeline;
    try {
      primeScenarioInto(st);
      timeline = recordTimeline({
        dt: TIMELINE_DT,
        duration: Math.max(TIMELINE_DT, eventTime),
        sim: scratch,
        step: (dt) => advanceScenarioState(st, dt),
      });
    } finally {
      streamSeq = savedSeq;
      scenarioStream = savedStream;
      scenarioStreamB = savedStreamB;
    }
    timelineBuilds++;
    // Bounded cache: one event state at a time is all the reference needs.
    timelineCache.clear();
    timelineCache.set(key, timeline);
    return timeline;
  }

  // --- render ------------------------------------------------------------
  let variant: VariantId = 'original';
  let wipe = false;
  let wipeA: VariantId = 'original';
  let wipeB: VariantId = 'smooth';
  let wipePos = 0.5;
  let enableStrands = true;
  // Sheets are EXPERIMENTAL and off by default; the toggle is attribution.
  let enableSheets = false;
  // Per-layer attribution toggles. Beads/ribbons stay hidden exactly as the
  // game hides them while goo is on; goo and mist are independently visible.
  let gooVisible = true;
  let mistVisible = true;

  function extrasFor(simForSide: BloodSim, connections: boolean): readonly GooDensityBlob[] {
    return connections
      ? connectionBlobsForSim(simForSide.droplets, { enableStrands, enableSheets })
      : [];
  }

  function applyLayerToggles(): void {
    gooLayer.setPassGate({ density: gooVisible, blur: gooVisible, surface: gooVisible });
    bloodView.setMistVisible(mistVisible);
  }
  applyLayerToggles();

  // --- shape axis + splash preview state ---------------------------------
  // 'current' keeps the shipped sim path exactly as before. 'splash' renders
  // only the procedural crown in the fixture scene (the sim is cleared so no
  // stale beads/splats leak into the comparison). Camera, seed and the SHARED
  // event-time control are common, so the two shapes are never framed or
  // timed differently. The page DEFAULTS to the new Impact splash frozen at
  // its representative crown moment (the review default); Current is one
  // select away.
  let shape: ShapeId = 'splash';
  let splashPreset: keyof typeof impactSplashPresets = 'spurt';
  let splashFrozen = true;
  let splashEvent: ImpactSplashEvent | null = null;
  // The splash shape's big elements: the procedural sprite cards, or baked blood sheets.
  let splashSprites: ImpactSplashSpriteMode = 'procedural';
  // benchSplash's baseline: the splash layer hidden for the length of one run (draw() reads it).
  let benchHideSplash = false;
  function setSplashSprites(mode: ImpactSplashSpriteMode): void {
    splashSprites = mode === 'sheets' ? 'sheets' : 'procedural';
    // a mix always plays the baked sheets; the choice made here comes back when the mix is switched off
    splashLayer.setSpriteMode(mix ? 'sheets' : splashSprites);
    if (splashSpritesSelect) splashSpritesSelect.value = splashSprites;
    watchSheetLoad();
  }
  // The atlases load in the background and the layer has no load event, so a PAUSED page would keep showing
  // the frame drawn before they arrived. One redraw the first time they are seen loaded fixes that; the
  // watch below polls for it, and anything that reads readiness calls noteSheetsLoaded itself.
  let sheetsShown = false;
  let sheetWatch: ReturnType<typeof setInterval> | null = null;
  function noteSheetsLoaded(): boolean {
    if (splashLayer.sheetsReady && !sheetsShown) {
      sheetsShown = true;
      if (!playing) handle.drawOnce();
    }
    return splashLayer.sheetsReady;
  }
  function watchSheetLoad(): void {
    if (sheetWatch !== null || sheetsShown || splashLayer.spriteMode !== 'sheets') return;
    sheetWatch = setInterval(() => {
      if (!noteSheetsLoaded() && !splashLayer.sheetsFailed) return;
      clearInterval(sheetWatch!); sheetWatch = null;
    }, 100);
  }

  // --- MIX: several blood looks layered on the one hit (blood-mix.ts) -----
  // A mode of the 'splash' shape, not a third shape: null is off, and the splash shape is then exactly what
  // it was. With a recipe, the one hit drives every enabled layer from the same origin, direction, seed and
  // event time: the baked burst, the small droplets, the mist cloud and the burst's floor marks through the
  // splash layer (an event carrying the recipe's `layers`, the layer in sheets mode), and the particle spray
  // through the page's sim, drawn by the blood view and the goo surface as the Current shape draws it.
  let mix: BloodMix | null = null;
  /** The mix recipes always start from the slug's splash profile, so a recipe means the same picture whatever
   *  the panel's impact preset is; the recipe's own sheet size scales the baked card from there. */
  const MIX_SPLASH_PROFILE = impactSplashPresets.spurt;
  /** What the mix draws: the sim's droplets, and its splats together with the baked burst's marks. A second
   *  list on purpose, rebuilt every draw, so neither kind of mark wipes the other and the sim's own list is
   *  only ever written by the sim. (A literal, like the other scratch sims: one createBloodSim call site.) */
  const mixDrawSim: BloodSim = { droplets: sim.droplets, splats: [], clocks: sim.clocks };
  const MIX_MAX_SPLATS = 256; // the blood view's splat instances

  /**
   * The mix's particle spray at `seconds` after the hit. The sim is stepped, not closed-form, so every change
   * of the event time rebuilds it from the hit, as the Current shape does: clear, reseed, fire the one gout,
   * then whole 1/60 s steps and ONE last partial step to the exact time (so a quarter-speed scrub moves the
   * spray every frame instead of every fourth). Same seed and time in, same droplets and splats out.
   */
  function simulateMixTo(seconds: number): void {
    clearSim();
    if (!mix || !bloodMixHasSpray(mix) || mix.spray.kind === 'off') return;
    const r = makeSeededRng(seed);
    // dirN is the incoming shot: the gout sprays back along it, i.e. out along the splash direction
    spawnImpactGout(sim, mix.spray.kind, SPLASH_ORIGIN, [-SPLASH_DIRECTION[0], -SPLASH_DIRECTION[1], -SPLASH_DIRECTION[2]], r, 1, { countMul: mix.spray.amount });
    const t = Math.max(0, seconds);
    const whole = Math.floor(t * 60 + 1e-9);
    for (let i = 0; i < whole; i++) stepBlood(sim, 1 / 60, r);
    const rest = t - whole / 60;
    if (rest > 1e-6) stepBlood(sim, rest, r);
  }

  /** The sim of the splash shape at rest: empty, or the mix's spray at the shared event time. */
  function restSplashSim(): void {
    if (mix) simulateMixTo(eventTime); else clearSim();
  }

  /** Switch the mix on (a recipe) or off (null) and rebuild the hit. */
  function applyMix(next: BloodMix | null): void {
    mix = next;
    splashLayer.setSpriteMode(mix ? 'sheets' : splashSprites);
    watchSheetLoad();
    if (shape === 'splash') { clearSim(); syncSplashTo(eventTime); }
    refreshMixControls();
  }

  /** (Re)build the splash event and pose it at the shared event time. */
  function syncSplashTo(seconds: number): void {
    splashLayer.clear();
    // floorY: the fixture's floor plane. Only the baked sheets read it (they fall onto it and land).
    splashEvent = mix
      ? splashLayer.emit(SPLASH_ORIGIN, SPLASH_DIRECTION, seed, { profile: MIX_SPLASH_PROFILE, floorY: SPLASH_FLOOR_Y, layers: bloodMixSplashLayers(mix) })
      : splashLayer.emit(SPLASH_ORIGIN, SPLASH_DIRECTION, seed, { profile: impactSplashPresets[splashPreset], floorY: SPLASH_FLOOR_Y });
    // Freeze on the representative crown moment by default; when the reviewer
    // unfreezes, the shared event clock loops the bounded lifetime.
    splashEvent.time = Math.max(0, Math.min(splashEvent.lifetime, seconds));
    if (mix) simulateMixTo(seconds);
  }

  function resetSplash(): void {
    syncSplashTo(eventTime);
  }

  /** One shared clock step for both shapes (see the render callback). */
  function advanceEvent(dt: number): void {
    const sdt = Math.min(dt, 1 / 30) * speed;
    eventTime += sdt;
    if (eventTime >= LOOP_SEC) eventTime = eventTime % LOOP_SEC;
    if (shape === 'splash') {
      if (splashEvent) splashEvent.time = Math.min(splashEvent.lifetime, eventTime);
      if (mix) simulateMixTo(eventTime);
    } else {
      // Re-simulate from 0 to the exact event time: no drift, no stale state.
      simulateCurrentTo(eventTime);
    }
  }

  function setShape(next: ShapeId): void {
    shape = next;
    if (shapeSelect) shapeSelect.value = shape;
    if (shape === 'splash') {
      // The splash is its own event, not a re-render of the sim: clear the
      // sim so the current slug's droplets, mist and floor splats cannot be
      // mistaken for the crown in the same frame.
      clearSim();
      syncSplashTo(eventTime);
    } else {
      // SHAPE COMPARISON PREFERS THE BURST: it is the one-shot event the
      // crown models, so both shapes can sit at the same elapsed time.
      if (scenario !== 'burst') {
        scenario = 'burst';
        if (scenarioSelect) scenarioSelect.value = 'burst';
      }
      simulateCurrentTo(eventTime);
    }
    if (filterSelect) {
      // `as ShapeId` defeats the literal narrowing of the initializer: shape
      // is reassigned through this closure, which TS's control-flow analysis
      // does not track across the boot-time `setShape('splash')` call.
      const current = (shape as ShapeId) === 'current';
      filterSelect.disabled = !current;
      filterSelect.title = current
        ? 'reconstruction filter for the Current slug'
        : 'inactive: the Impact splash is a procedural shape, not a filter';
    }
  }

  /**
   * Render ONE side of the comparison from an explicit sim + fade distance.
   * The sim is a parameter (not the page-level `sim`) because the flow A/B
   * wipe renders the baseline sim and the curl sim at the same event time:
   * blood splats/mist and the goo density must both come from the side's own
   * droplets, and the soft fade is a render-only setting the same way.
   */
  function renderVariant(
    v: Variant, target: THREE.RenderTarget | null, simForSide: BloodSim, fadeM: number,
    gooPack?: DensityGooPack,
  ): void {
    // Packing is a GLOBAL goo setting (sizeScale / threshold / blur are
    // uniforms), but the two wipe sides render in sequence into separate
    // targets, so each side can carry its own fusion knobs — that is what
    // makes a same-frame baseline|dense wipe honest.
    if (gooPack) applyGooDensity(gooPack);
    // One goo chain + the fixture scene it wraps; both labels are snapshotted
    // by gpu-pass-timing at encode time for the task-3 pass table.
    setPassLabel('sharp:goo');
    bloodView.setSoftFade(fadeM);
    bloodView.sync(simForSide, camera);
    renderVariantFrame({
      gooLayer,
      sim: simForSide,
      camera,
      renderScene: (t) => {
        setPassLabel('sharp:scene');
        renderer.setRenderTarget(t);
        renderer.render(scene, camera);
        setPassLabel('sharp:goo');
      },
    }, v, extrasFor(simForSide, v.connections), target);
  }

  // -----------------------------------------------------------------------
  // SHUTTER MODE (selective shutter blur, task 1)
  //
  // A second comparison axis on the SAME page and the SAME sim: 'surface'
  // keeps the existing shape/filter comparison; 'shutter' compares the sharp
  // instantaneous frame with either the sampled exposure oracle or the
  // task-2 bounded velocity-streak candidate. Selection is never aliased:
  // draw() dispatches on the reference id.
  // -----------------------------------------------------------------------
  type CompareMode = 'surface' | 'shutter';
  let compareMode: CompareMode = 'surface';
  let shutterRef: ShutterReferenceId = 'sampled';
  let shutterPresetId: ShutterPresetId = '1-60';
  let shutterSampleCount = DEFAULT_SHUTTER_SAMPLES;
  let shutterMaxStreakPx = DEFAULT_MAX_STREAK_PX;
  let exposureMode: ShutterMode = 'seconds';
  let shutterAngleDeg = 180;
  let shutterReferenceFps = DEFAULT_REFERENCE_FPS;
  let lastRefStats: {
    samples: number; particles: number; streakPx: number; ms: number; builds: number;
    timelineParticles: number;
    livePos: number[] | null; samplePos: number[] | null;
    firstSampleT: number; lastSampleT: number;
  } = {
    samples: 0, particles: 0, streakPx: 0, ms: 0, builds: 0, timelineParticles: 0,
    livePos: null, samplePos: null, firstSampleT: 0, lastSampleT: 0,
  };

  function currentExposureSeconds(): number {
    return resolveExposureSeconds({
      mode: exposureMode,
      seconds: shutterPreset(shutterPresetId).seconds,
      angleDeg: shutterAngleDeg,
      referenceFps: shutterReferenceFps,
    });
  }

  /** The sharp side of the shutter comparison: the accepted smooth surface. */
  function renderSharpReference(target: THREE.RenderTarget | null): void {
    // The shutter axis is deliberately the shipped baseline sim (no flow); the
    // flow experiment lives on the surface/shape axis.
    renderVariant(variantById('smooth'), target, sim, 0);
  }

  /**
   * The slow quality oracle. For each sample time it reconstructs the
   * SELECTED moving blood from the recorded timeline, shades it through the
   * production smooth goo surface, depth-tests it against the frozen fixture
   * and SUMS working-linear premultiplied colour+coverage; one composite then
   * divides by the sample count. Density is never combined across samples.
   *
   * On-demand and bounded: the timeline is one 1/60 s record per event state,
   * cached until the event time or seed changes.
   */
  function renderSampledReference(target: THREE.RenderTarget | null): void {
    const exposure = currentExposureSeconds();
    const plan = planShutterSamples(eventTime, exposure, shutterSampleCount);
    initRefTargets();
    const { staticSim } = splitSimForShutter(sim);

    // 1. SHARP half: fixture + static pools/guts, no selected moving blood.
    //    bloodView was already synced to the LIVE sim in draw(), so mist and
    //    ribbons stay sharp and unblurred (the plan's "unselected effects").
    gooLayer.setReconstruction('smooth');
    gooLayer.setExtraBlobs([]);
    gooLayer.setOutputTarget(refScene);
    camera.updateMatrixWorld();
    gooLayer.sync(staticSim, camera);
    setPassLabel('oracle:static-goo');
    gooLayer.render(camera, () => {
      setPassLabel('oracle:static-scene');
      renderer.setRenderTarget(refScene);
      renderer.render(scene, camera);
      setPassLabel('oracle:static-goo');
    });

    // 2. ACCUMULATE the selected moving blood, one shaded sample at a time.
    const timeline = timelineForCurrentEvent();
    const movingScratch: BloodSim = { droplets: [], splats: [], clocks: {} };
    const clearColor = new THREE.Color();
    const prevClear = renderer.getClearColor(clearColor).getHex();
    const prevClearAlpha = renderer.getClearAlpha();
    renderer.setRenderTarget(refAccum);
    renderer.setClearColor(0x000000, 0);
    renderer.autoClear = true;
    renderer.clear(true, true, true);
    // Frozen fixture depth into refAccum with colour writes off. The layer
    // depth-tests against this and never writes depth.
    setPassLabel('oracle:depth');
    scene.overrideMaterial = depthOnly;
    renderer.render(scene, camera);
    scene.overrideMaterial = null;
    setPassLabel('oracle:sample');
    for (const t of plan.sampleTimes) {
      movingSimAt(timeline, t, movingScratch);
      gooLayer.sync(movingScratch, camera);
      gooLayer.renderLayer(camera, refAccum);
    }
    renderer.setClearColor(prevClear, prevClearAlpha);
    renderer.autoClear = true;

    // 3. COMPOSITE scene*(1-a/N) + rgb/N in working-linear space.
    refScale.value = plan.sampleCount > 0 ? 1 / plan.sampleCount : 0;
    const outW = target ? target.width : renderer.domElement.width;
    const outH = target ? target.height : renderer.domElement.height;
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(target);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, outW, outH);
    setPassLabel('oracle:composite');
    renderer.render(compScene, blitCam);
    renderer.autoClear = prevAutoClear;

    const budget = referenceBudget(plan, movingScratch.droplets.length, 600);
    const liveFirst = sim.droplets[0];
    const sampleFirst = movingScratch.droplets[0];
    lastRefStats = {
      samples: plan.sampleCount,
      particles: movingScratch.droplets.length,
      streakPx: budget.streakPx,
      ms: exposureMs(exposure),
      builds: timelineBuilds,
      timelineParticles: timeline.particleCount,
      livePos: liveFirst ? [...liveFirst.pos] : null,
      samplePos: sampleFirst ? [...sampleFirst.pos] : null,
      firstSampleT: plan.sampleTimes[0] ?? 0,
      lastSampleT: plan.sampleTimes[plan.sampleTimes.length - 1] ?? 0,
    };
  }

  // -----------------------------------------------------------------------
  // EFFICIENT SHUTTER CANDIDATE (selective shutter blur, task 2)
  //
  // One bounded resolve instead of the oracle's N full goo chains:
  //   1 clean sharp half (fixture + static pools, no selected blood)
  //   2 selected blood shaded ONCE into a premultiplied layer, depth-tested
  //     against the frozen scene depth
  //   3 a CPU motion-seed field of each droplet's swept segment
  //   4 a single fullscreen resolve that reaches outside the live silhouette
  //
  // Real passes per frame: 1 clean scene render, 2 goo chains (sharp half +
  // selected layer), 1 fullscreen resolve. The sampled oracle is 1 + N goo
  // chains; this is the point.
  // -----------------------------------------------------------------------

  /** Seed dimensions: the goo density grid scaled, both ends clamped. */
  function candidateSeedDims(): { width: number; height: number } {
    const d = gooLayer.densityDiagnostics;
    return seedDimsForOutput(d.densityWidth, d.densityHeight, candSeedScale);
  }

  /** Build (or rebuild after a resize) the candidate buffers on first use. */
  function ensureCandidate(): void {
    const dims = candidateSeedDims();
    if (
      candResolve && candLayer && candSeedTex
      && candSeedW === dims.width && candSeedH === dims.height
      && candLayer.width === contentW && candLayer.height === contentH
    ) return;
    disposeCandidate();
    candLayer = new THREE.RenderTarget(contentW, contentH, { depthBuffer: true, type: THREE.HalfFloatType });
    candSeedW = dims.width; candSeedH = dims.height;
    const texels = candSeedW * candSeedH;
    candSeedData = new Float32Array(texels * 4);
    candOwnership = {
      stream: new Int32Array(texels),
      vx: new Float32Array(texels),
      vy: new Float32Array(texels),
    };
    candSeedTex = new THREE.DataTexture(
      candSeedData, candSeedW, candSeedH, THREE.RGBAFormat, THREE.FloatType,
    );
    candSeedTex.minFilter = THREE.NearestFilter;
    candSeedTex.magFilter = THREE.NearestFilter;
    candSeedTex.needsUpdate = true;
    candResolve = createShutterResolve(
      {
        layerTex: candLayer.texture,
        sceneTex: refScene.texture,
        depthTex: refScene.depthTexture!,
        seedTex: candSeedTex,
      },
      { near: camera.near, far: camera.far, depthBias: candDepthBias },
    );
    // Warm the resolve pipeline off the capture frame; await-and-forget, the
    // first candidate frame still works if this loses the race.
    void renderer.compileAsync(candResolve.scene, blitCam).catch(() => {});
  }

  /** The current camera's projections for the object-only sweep. */
  function shutterProjection(): ShutterProjection {
    candViewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    return {
      viewProj: candViewProj.elements,
      viewMatrix: camera.matrixWorldInverse.elements,
      width: contentW,
      height: contentH,
      near: camera.near,
      far: camera.far,
      tanHalfFovY: Math.tan((camera.fov * Math.PI) / 360),
    };
  }

  /**
   * The efficient candidate. Shadows the sampled oracle's shape (clean half +
   * selected half + one composite) so the two are directly comparable, then
   * replaces the N shaded samples with one motion-seeded resolve.
   */
  function renderCandidateReference(target: THREE.RenderTarget | null): void {
    const exposure = currentExposureSeconds();
    // 0. EMPTY WORK. With no selected moving blood the two-chain candidate
    //    (static half + empty layer + resolve) draws the same pixels as the
    //    fused sharp frame while paying for the extra chain and the resolve —
    //    measured at ~+0.33 ms of GPU in TASK-3's empty bench. The empty
    //    candidate frame is byte-identical to the fused sharp frame (parity
    //    capture r20), so route it there and skip the work entirely.
    const { staticSim, moving } = splitSimForShutter(sim);
    if (moving.droplets.length === 0) {
      renderSharpReference(target);
      const dims = candidateSeedDims();
      lastCandidateStats = {
        ...EMPTY_SEED_STATS,
        width: dims.width, height: dims.height,
        taps: SHUTTER_CANDIDATE_TAPS, seedScale: candSeedScale, depthBias: candDepthBias,
        buildMs: 0,
        passes: { sceneRenders: 1, gooChains: 1, fullscreen: 0 },
      };
      lastRefStats = {
        samples: 0, particles: 0, streakPx: 0, ms: exposureMs(exposure), builds: timelineBuilds,
        timelineParticles: 0, livePos: null, samplePos: null,
        firstSampleT: eventTime - exposure, lastSampleT: eventTime,
      };
      return;
    }
    ensureCandidate();
    const resolve = candResolve!;
    const seedTex = candSeedTex!;
    const seedData = candSeedData!;
    const ownership = candOwnership!;

    // 1. SHARP HALF: fixture + static pools/guts, no selected moving blood.
    gooLayer.setReconstruction('smooth');
    gooLayer.setExtraBlobs([]);
    gooLayer.setOutputTarget(refScene);
    camera.updateMatrixWorld();
    gooLayer.sync(staticSim, camera);
    setPassLabel('cand:static-goo');
    gooLayer.render(camera, () => {
      setPassLabel('cand:static-scene');
      renderer.setRenderTarget(refScene);
      renderer.render(scene, camera);
      setPassLabel('cand:static-goo');
    });

    // 2. SELECTED BLOOD, once, premultiplied. NO depth pre-pass: the resolve
    //    owns per-pixel occlusion (owner depth vs the frozen scene depth at
    //    the destination), so a droplet behind the body/wall is dropped by
    //    the same test that drops its streak. Pre-culling here as well would
    //    make the resolve's occlusion untestable and would double the scene
    //    renders for no gain.
    const clearScratch = new THREE.Color();
    const prevClear = renderer.getClearColor(clearScratch).getHex();
    const prevAlpha = renderer.getClearAlpha();
    renderer.setRenderTarget(candLayer!);
    renderer.setClearColor(0x000000, 0);
    renderer.autoClear = true;
    renderer.clear(true, true, true);
    renderer.setClearColor(prevClear, prevAlpha);
    gooLayer.sync(moving, camera);
    setPassLabel('cand:selected-goo');
    gooLayer.renderLayer(camera, candLayer!);

    // 3. CPU MOTION SEED: object-only projected sweeps, current camera at both
    //    endpoints. Empty frames skip the resolve's work entirely.
    const buildStart = performance.now();
    const stamps = planSweepStamps(moving.droplets, shutterProjection(), exposure, {
      maxStreakPx: shutterMaxStreakPx,
      sizeScale: gooLayer.sizeScale,
      quadScale: GOO_TUNING.quadScale,
      mistMaxSize: GOO_TUNING.mistMaxSize,
    });
    const stats = stamps.length > 0
      ? rasterizeSweepSeed(stamps, contentW, contentH, candSeedW, candSeedH, seedData, ownership)
      : { ...EMPTY_SEED_STATS };
    // An empty frame must CLEAR the seed, not re-upload last frame's sweep:
    // stale motion would draw a ghost trail with no owner.
    if (stamps.length === 0) seedData.fill(0);
    seedTex.needsUpdate = true;
    const buildMs = performance.now() - buildStart;

    // 4. ONE bounded fullscreen resolve.
    resolve.setNearFar(camera.near, camera.far);
    resolve.setDepthBias(candDepthBias);
    resolve.setExposure(exposure);
    resolve.setSeedDims(candSeedW, candSeedH);
    setPassLabel('cand:resolve');
    resolve.render(renderer, target);

    lastCandidateStats = {
      ...stats,
      width: candSeedW,
      height: candSeedH,
      taps: SHUTTER_CANDIDATE_TAPS,
      seedScale: candSeedScale,
      depthBias: candDepthBias,
      buildMs,
      // Exact per-frame pass count: one clean fixture render (which also
      // carries the sharp half's depth) and two goo chains (static half +
      // selected layer), then the resolve.
      passes: { sceneRenders: 1, gooChains: 2, fullscreen: 1 },
    };

    const liveFirst = moving.droplets[0];
    lastRefStats = {
      samples: 1,
      particles: moving.droplets.length,
      streakPx: stats.maxStreakPx,
      ms: exposureMs(exposure),
      builds: timelineBuilds,
      timelineParticles: moving.droplets.length,
      livePos: liveFirst ? [...liveFirst.pos] : null,
      samplePos: liveFirst ? [
        liveFirst.pos[0] - liveFirst.vel[0] * exposure,
        liveFirst.pos[1] - liveFirst.vel[1] * exposure,
        liveFirst.pos[2] - liveFirst.vel[2] * exposure,
      ] : null,
      firstSampleT: eventTime - exposure,
      lastSampleT: eventTime,
    };
  }

  /** B wipes over A from the left at `wipePos`. Both are FULL-SIZE frames. */
  function blitWipe(): void {
    const w = renderer.domElement.width;
    const h = renderer.domElement.height;
    const cut = Math.max(1, Math.min(w - 1, Math.round(w * wipePos)));
    renderer.autoClear = false;
    renderer.setRenderTarget(null);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, w, h);
    renderer.setClearColor(background);
    renderer.clear(true, true, true);
    renderer.setScissorTest(true);
    renderer.setScissor(0, 0, w, h);
    setPassLabel('blit');
    renderer.render(blitSceneA, blitCam);
    renderer.setScissor(0, 0, cut, h);
    renderer.render(blitSceneB, blitCam);
    renderer.setScissorTest(false);
    renderer.autoClear = true;
  }

  function draw(): void {
    // The blood view is variant-independent, but NOT flow-independent: the
    // flow A/B wipe renders two sims (baseline and curl) at the same event
    // time, so each side is synced by renderVariant with its own sim. The
    // shutter branch keeps the single baseline sync here (its references read
    // the live sim's mist/ribbons directly).
    camera.updateMatrixWorld();
    if (compareMode === 'shutter') {
      bloodView.setSoftFade(0);
      bloodView.sync(sim, camera);
      splashLayer.setVisible(false);
      renderer.setClearColor(background);
      // ZERO EXPOSURE IS THE SHARP FRAME, EXACTLY, for every reference. The
      // sampled oracle splits moving blood from static pools to average
      // per-sample coverage; the candidate composites a motion-seeded layer.
      // At zero samples/exposure both would differ from the fused sharp frame,
      // so the off case is routed to the fused sharp render instead.
      const exposureActive = currentExposureSeconds() > 0;
      const sampled = shutterRef === 'sampled' && exposureActive;
      const candidate = shutterRef === 'efficient' && exposureActive;
      const renderReference = (t: THREE.RenderTarget | null): void => {
        if (sampled) renderSampledReference(t);
        else if (candidate) renderCandidateReference(t);
        else renderSharpReference(t);
      };
      if (!wipe) {
        renderReference(null);
      } else {
        // Reference vs Sharp, both full-size: A (right) sharp, B (left) reference.
        initRenderTargets();
        renderSharpReference(rtA);
        renderReference(rtB);
        blitWipe();
      }
      updateDiag();
      return;
    }
    splashLayer.setVisible(shape === 'splash' && !benchHideSplash);
    if (shape === 'splash' && mix) {
      // MIX: the splash layer's parts and the sim's spray in one frame. The floor shows the sim's own splats
      // AND the baked burst's marks: both go into the draw list, the sim's first, and over the view's cap the
      // sim's oldest go (which is what the sim itself drops).
      const marks = splashLayer.sheetLandings();
      const own = sim.splats.slice(Math.max(0, sim.splats.length + marks.length - MIX_MAX_SPLATS));
      mixDrawSim.splats.length = 0;
      for (const sp of own) mixDrawSim.splats.push(sp);
      for (const l of marks) mixDrawSim.splats.push({ pos: [l.pos[0], l.pos[1], l.pos[2]], size: l.size, yaw: l.yaw });
      splashLayer.setSoftFade(softFadeM);
      splashLayer.sync(camera);
      renderer.setClearColor(background);
      if (bloodMixHasSpray(mix)) {
        // the spray is drawn as the game draws it: the goo surface over the fixture scene (which holds the
        // splash layer), with the shipped fusion
        renderVariant(variantById(variant), null, mixDrawSim, softFadeM, SHIPPED_GOO);
      } else {
        bloodView.setSoftFade(softFadeM);
        bloodView.sync(mixDrawSim, camera);
        renderer.setRenderTarget(null);
        renderer.render(scene, camera);
      }
      updateDiag();
      return;
    }
    if (shape === 'splash') {
      // The sim is empty here, so the mist fade does nothing, but the
      // splash layer's own cards/membranes/mist carry the fade.
      // The baked sheets' landings are drawn as the blood view's floor splats, rebuilt from the event's
      // time on every draw: scrubbing back removes them, and they stay while the event sits at its end.
      // Procedural sprites have no landings, so the sim stays empty there as before.
      sim.splats.length = 0;
      for (const l of splashLayer.sheetLandings()) sim.splats.push({ pos: [l.pos[0], l.pos[1], l.pos[2]], size: l.size, yaw: l.yaw });
      bloodView.setSoftFade(softFadeM);
      bloodView.sync(sim, camera);
      splashLayer.setSoftFade(softFadeM);
      splashLayer.sync(camera);
      renderer.setClearColor(background);
      renderer.setRenderTarget(null);
      renderer.render(scene, camera);
      updateDiag();
      return;
    }
    renderer.setClearColor(background);
    // Single view: the look (curl and/or packed sim + fade) or the shipped
    // baseline; the fade applies whenever its distance is non-zero, so
    // curl-only, density-only and fade-only are all reachable.
    const lookActive = curlOn || densityActive();
    if (!wipe) {
      renderVariant(variantById(variant), null, lookActive ? flowSim : sim, softFadeM, densityGoo());
    } else if (wipeAxis === 'flow') {
      // Same filter variant on both sides; the ONLY difference is the flow
      // look. A (right) = flow, B (left) = baseline. The FLOW axis isolates
      // curl, so both sides keep the SHIPPED goo packing.
      applyGooDensity(SHIPPED_GOO);
      initRenderTargets();
      renderVariant(variantById(variant), rtA, flowSim, softFadeM);
      renderVariant(variantById(variant), rtB, sim, 0);
      blitWipe();
    } else if (wipeAxis === 'density') {
      // Same filter variant on both sides; the ONLY difference is the PACKING
      // look (emission + goo). A (right) = dense, B (left) = shipped.
      initRenderTargets();
      renderVariant(variantById(variant), rtA, flowSim, softFadeM, densityGoo());
      renderVariant(variantById(variant), rtB, sim, 0, SHIPPED_GOO);
      blitWipe();
    } else if (wipeAxis === 'perStream') {
      // PER-STREAM A/B (blood-per-stream spike): both sides carry the SAME
      // dense emission + goo and the SAME sim; the ONLY difference is whether
      // fusion is decided per stream. A (right) = per-stream, B (left) =
      // stream-blind dense. A single frame, a single wipe.
      initRenderTargets();
      renderVariant(variantById(variant), rtA, flowSim, softFadeM, { ...densityGoo(), perStream: true });
      renderVariant(variantById(variant), rtB, flowSim, 0, { ...densityGoo(), perStream: false });
      blitWipe();
    } else {
      // Variant A/B at the CURRENT look, so the two axes compose.
      const side = lookActive ? flowSim : sim;
      initRenderTargets();
      renderVariant(variantById(wipeA), rtA, side, softFadeM, densityGoo());
      renderVariant(variantById(wipeB), rtB, side, softFadeM, densityGoo());
      blitWipe();
    }
    updateDiag();
  }

  // --- camera orbit ------------------------------------------------------
  // Close framing on the shared wound origin (SPLASH_ORIGIN is also the
  // current slug burst's origin), so both shapes fill the frame the same way.
  const orbit = { yaw: 0, pitch: 0.14, distance: 1.35, tx: 0, ty: 1.30, tz: 0.42 };
  function applyCamera(): void {
    const cp = Math.cos(orbit.pitch);
    camera.position.set(
      orbit.tx + Math.sin(orbit.yaw) * cp * orbit.distance,
      orbit.ty + Math.sin(orbit.pitch) * orbit.distance,
      orbit.tz + Math.cos(orbit.yaw) * cp * orbit.distance,
    );
    camera.lookAt(orbit.tx, orbit.ty, orbit.tz);
    camera.updateMatrixWorld();
  }
  function attachOrbit(canvas: HTMLCanvasElement): void {
    let dragging = false; let lastX = 0; let lastY = 0;
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('pointerdown', e => {
      dragging = true; lastX = e.clientX; lastY = e.clientY;
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointerup', e => {
      dragging = false;
      canvas.releasePointerCapture(e.pointerId);
      if (!playing) handle.drawOnce();
    });
    canvas.addEventListener('pointermove', e => {
      if (!dragging) return;
      const dx = e.clientX - lastX; const dy = e.clientY - lastY;
      lastX = e.clientX; lastY = e.clientY;
      orbit.yaw -= dx * 0.008;
      orbit.pitch = Math.max(-0.4, Math.min(1.2, orbit.pitch + dy * 0.006));
      applyCamera();
      if (!playing) handle.drawOnce();
    });
    canvas.addEventListener('wheel', (e) => {
      orbit.distance = Math.max(1.2, Math.min(9, orbit.distance + Math.sign(e.deltaY) * 0.25));
      applyCamera();
      if (!playing) handle.drawOnce();
    }, { passive: true });
  }

  // --- diagnostics + capture API ----------------------------------------
  function splashState(): Record<string, unknown> {
    const ev = splashEvent;
    const progress = ev && ev.lifetime > 0 ? Math.min(1, ev.time / ev.lifetime) : 0;
    return {
      shape,
      frozen: splashFrozen,
      eventTime,
      origin: SPLASH_ORIGIN,
      direction: SPLASH_DIRECTION,
      time: ev ? ev.time : 0,
      lifetime: ev ? ev.lifetime : IMPACT_SPLASH_TUNING.lifetimeSec,
      progress,
      crownMoment: SPLASH_CROWN_SEC,
      events: splashLayer.eventCount,
      vertices: splashLayer.vertexCount,
      droplets: splashLayer.dropletCount,
      sprites: splashSprites,
    };
  }

  /** The mix as it stands: the recipe, and what each layer is drawing at this event time. */
  function mixState(): Record<string, unknown> {
    return {
      active: mix !== null && shape === 'splash' && compareMode === 'surface',
      name: mix ? bloodMixNameOf(mix) : 'off',
      recipe: mix ? resolveBloodMix(mix, mix) : null,
      names: [...BLOOD_MIX_NAMES],
      eventTime,
      sheetsReady: splashLayer.sheetsReady,
      sprayDroplets: mix ? sim.droplets.length : 0,
      spraySplats: mix ? sim.splats.length : 0,
      sheetMarks: mix ? splashLayer.sheetLandings().length : 0,
      mistPuffs: splashLayer.mistPuffCount,
      splashDroplets: splashLayer.dropletCount,
    };
  }

  /**
   * The shutter axis's full state, including the candidate's bounded-work
   * diagnostics (seed texels, sweeps, collisions, streak bounds). A reviewer
   * can read this beside a capture and know exactly which reference produced
   * it.
   */
  function shutterState(): Record<string, unknown> {
    const exposure = currentExposureSeconds();
    const plan = planShutterSamples(eventTime, exposure, shutterSampleCount);
    return {
      mode: compareMode,
      reference: shutterRef,
      references: SHUTTER_REFERENCES.map(r => ({ id: r.id, implemented: r.implemented })),
      candidateAvailable: true,
      candidate: lastCandidateStats,
      preset: shutterPresetId,
      exposureSeconds: exposure,
      exposureMs: exposureMs(exposure),
      exposureMode,
      angleDeg: shutterAngleDeg,
      referenceFps: shutterReferenceFps,
      samples: plan.sampleCount,
      sampleTimes: plan.sampleTimes,
      interval: { from: plan.from, to: plan.to },
      maxStreakPx: shutterMaxStreakPx,
      last: lastRefStats,
    };
  }

  function candidateState(): Record<string, unknown> {
    return {
      seed, frame, scenario, playing, speed, splashPreset,
      shape, eventTime, splash: splashState(), mix: mixState(),
      compare: compareMode,
      shutter: shutterState(),
      variant, wipe, wipeA, wipeB, wipePos,
      filter: variant,
      filterApplies: shape === 'current',
      // FLOW AXIS (blood-curl-spike): the two techniques under test, plus the
      // wipe axis that straddles them. A capture records this beside the PNG
      // so a tuned look can be replayed exactly.
      flow: {
        curlOn, strength: curlStrength, scale: curlScale, drift: curlDrift,
        softFade: softFadeM, wipeAxis,
        curlApplies: shape === 'current' && compareMode === 'surface',
        baselineDroplets: sim.droplets.length,
        flowDroplets: flowSim.droplets.length,
      },
      // DENSITY AXIS (blood-density spike): the packing look under test, the
      // shipped values it must default to, and whether it is active. A capture
      // records this beside the PNG so a tuned packing can be replayed exactly.
      packing: {
        coneScale: density.coneScale, countMul: density.countMul, sizeMul: density.sizeMul,
        gooSizeScale: density.gooSizeScale, gooThreshold: density.gooThreshold, gooBlurPx: density.gooBlurPx,
        perStream: density.perStream, streamRamp: density.streamRamp,
        streamDebug: gooLayer.streamDebug,
        shipped: { ...DENSITY_DEFAULTS },
        active: densityActive(),
        baselineDroplets: sim.droplets.length,
        packingDroplets: flowSim.droplets.length,
      },
      strands: enableStrands, sheets: enableSheets,
      goo: gooVisible, mist: mistVisible,
      reconstruction: gooLayer.reconstruction,
      connections: variantById(variant).connections,
      extraBlobs: gooLayer.extraBlobCount,
      droplets: sim.droplets.length,
      splats: sim.splats.length,
      density: gooLayer.densityDiagnostics,
      source: { width: sourceW, height: sourceH },
      output: { width: renderer.domElement.width, height: renderer.domElement.height },
      camera: { yaw: orbit.yaw, pitch: orbit.pitch, distance: orbit.distance },
      backend: handle.backend,
    };
  }

  /** One diagnostics line for the efficient candidate's bounded work. */
  function candidateDiag(): string {
    const c = lastCandidateStats;
    if (!c) return 'efficient candidate: idle (draw once with exposure > 0 to populate stats)';
    return `candidate: ${c.stamps} sweeps / ${c.texels} seed texels @ ${c.width}x${c.height} (scale ${c.seedScale.toFixed(2)})`
      + `  taps ${c.taps}  conflict ${c.conflicts} (opposed ${c.oppositeConflicts}, nearer ${c.nearerWins})`
      + `  streak max ${c.maxStreakPx.toFixed(1)} avg ${c.avgStreakPx.toFixed(1)} px  bias ${c.depthBias.toFixed(3)} m  build ${c.buildMs.toFixed(2)} ms`
      + `  passes scene ${c.passes.sceneRenders} goo ${c.passes.gooChains} resolve ${c.passes.fullscreen}`;
  }

  function updateDiag(): void {
    const d = gooLayer.densityDiagnostics;
    const v = variantById(variant);
    const filterState = shape === 'current'
      ? `filter ${v.id} (recon=${v.reconstruction} conns=${v.connections ? 'on' : 'off'}) ACTIVE`
      : `filter ${v.id} INACTIVE (applies to Current only)`;
    if (compareMode === 'shutter') {
      const exposure = currentExposureSeconds();
      const plan = planShutterSamples(eventTime, exposure, shutterSampleCount);
      const shutterLines = [
        `SHUTTER mode ${compareMode}  reference ${shutterRef}  scenario ${scenario}  seed ${seed}`,
        `event t ${eventTime.toFixed(3)}s  exposure ${exposureMs(exposure).toFixed(2)} ms  preset ${shutterPresetId} (${exposureMode}${exposureMode === 'angle' ? `: ${shutterAngleDeg}deg / ${shutterReferenceFps} fps explicit` : ''})`,
        `trailing box [${plan.from.toFixed(3)}, ${plan.to.toFixed(3)}] s  samples ${plan.sampleCount}  weight 1/${plan.sampleCount || 1}`,
        shutterRef === 'efficient'
          ? candidateDiag()
          : shutterRef === 'sampled'
            ? `sampled oracle: ${lastRefStats.particles} particles/sample x ${lastRefStats.samples} samples = ${lastRefStats.particles * lastRefStats.samples} shaded particle draws`
            : 'sharp: instantaneous frame — exposure is IGNORED on this side',
        `streak @600 px/s = ${(plan.exposureSeconds * 600).toFixed(2)} px (cap ${shutterMaxStreakPx} px)  timeline particles ${lastRefStats.timelineParticles} (builds ${lastRefStats.builds})`,
        `sim droplets ${sim.droplets.length}  splats ${sim.splats.length}  goo ${gooVisible ? 'on' : 'off'}  mist ${mistVisible ? 'on' : 'off'}`,
        `source ${sourceW}x${sourceH}  output ${contentW}x${contentH}  backend ${handle.backend}`,
      ];
      diagEl.textContent = shutterLines.join('\n');
      if (pausedEl) pausedEl.style.display = playing ? 'none' : '';
      if (statusEl) {
        statusEl.textContent = `SHUTTER ${shutterRef}  exposure ${exposureMs(exposure).toFixed(2)} ms  samples ${plan.sampleCount}  event t ${eventTime.toFixed(2)}s  ${playing ? 'playing' : 'paused'}`;
      }
      return;
    }
    const lines = shape === 'splash'
      ? [
        `seed ${seed}  shape ${shape}  scenario ${scenario} (unused by splash)`,
        splashLegend(),
        ...(mix ? [`MIX ${bloodMixNameOf(mix)}: sheets ${mix.sheets.kind} x${mix.sheets.size.toFixed(2)}  spray ${mix.spray.kind} x${mix.spray.amount.toFixed(2)}  mist ${mix.mist.toFixed(2)}  droplets ${mix.droplets ? 'on' : 'off'}  marks ${mix.marks ? 'on' : 'off'}  (sim droplets ${sim.droplets.length}, splats ${sim.splats.length})`] : []),
        `EVENT TIME t ${eventTime.toFixed(2)}s shared by both shapes; Current is re-simulated to this exact t`,
        `splash origin [${SPLASH_ORIGIN.join(', ')}]  dir [${SPLASH_DIRECTION.join(', ')}] (outward, not world-up)`,
        `splash frozen ${splashFrozen ? 'YES at crown' : 'no (looping)'}  reset to ${SPLASH_CROWN_SEC.toFixed(2)}s`,
        `crown verts ${splashLayer.vertexCount}  droplets ${splashLayer.dropletCount}  events ${splashLayer.eventCount}`,
        `soft fade ${softFadeM.toFixed(2)} m on splash cards/membranes/mist (0 = shipped cutout)`,
        filterState,
        `output ${contentW}x${contentH}  camera yaw ${orbit.yaw.toFixed(2)} pitch ${orbit.pitch.toFixed(2)} dist ${orbit.distance.toFixed(2)}`,
        `backend ${handle.backend}`,
      ]
      : [
        `seed ${seed}  frame ${frame}  scenario ${scenario}  event t ${eventTime.toFixed(2)}s`,
        `shape ${shape} (current slug)  playing ${playing}  speed ${speed.toFixed(2)}`,
        wipe
          ? (wipeAxis === 'variant'
            ? `wipe at ${wipePos.toFixed(2)} (variant axis): left=B(${wipeB}) right=A(${wipeA})`
            : `wipe at ${wipePos.toFixed(2)} (${wipeAxis} axis): left=B(baseline) right=A(${wipeAxis})`)
          : filterState,
        `flow curl ${curlOn ? 'ON' : 'off'} strength ${curlStrength} scale ${curlScale} drift ${curlDrift}  soft fade ${softFadeM.toFixed(2)} m`,
        `packing ${densityActive() ? 'ON' : 'off (shipped)'}  spread×${density.coneScale} count×${density.countMul} size×${density.sizeMul}  goo radius ${density.gooSizeScale} threshold ${density.gooThreshold} blur ${density.gooBlurPx}px  per-stream ${density.perStream ? `ON (ramp ${density.streamRamp}s)` : 'off'}`,
        `sim droplets base ${sim.droplets.length} / look ${flowSim.droplets.length}  splats base ${sim.splats.length} / look ${flowSim.splats.length}`,
        `strands ${enableStrands ? 'on' : 'off'}  sheets ${enableSheets ? 'on' : 'off'} (experimental)  extras ${gooLayer.extraBlobCount}`,
        `goo ${gooVisible ? 'on' : 'off'}  mist ${mistVisible ? 'on' : 'off'} (beads/ribbons hidden as in game)`,
        `source ${sourceW}x${sourceH}  output ${contentW}x${contentH}`,
        `density ${d.densityWidth}x${d.densityHeight}  densityScale ${d.densityScale.toFixed(2)} of source`,
        `density texels/source px ${d.texelsPerSourcePixelX.toFixed(2)},${d.texelsPerSourcePixelY.toFixed(2)}  /output px ${d.texelsPerOutputPixelX.toFixed(2)},${d.texelsPerOutputPixelY.toFixed(2)}`,
        `sim droplets ${sim.droplets.length}  splats ${sim.splats.length}  backend ${handle.backend}`,
      ];
    diagEl.textContent = lines.join('\n');
    if (pausedEl) pausedEl.style.display = playing ? 'none' : '';
    if (statusEl) {
      const ev = splashEvent;
      statusEl.textContent = shape === 'splash'
        ? `IMPACT SPLASH  t ${(ev ? ev.time : 0).toFixed(2)}/${(ev ? ev.lifetime : IMPACT_SPLASH_TUNING.lifetimeSec).toFixed(2)}s  ${splashFrozen ? 'FROZEN (crown)' : 'looping'}  filter ${variant} (inactive)`
        : `CURRENT SLUG  event t ${eventTime.toFixed(2)}s  scenario ${scenario}  filter ${variant}  ${playing ? 'playing' : 'paused'}`;
    }
  }

  /** One concise status legend shared by the diag panel and the on-canvas
   *  indicator: phase name + the elapsed/lifetime window it belongs to. */
  function splashLegend(): string {
    const ev = splashEvent;
    const t = ev ? ev.time : 0;
    const phase = t < IMPACT_SPLASH_TUNING.expandSec ? 'EXPAND (crown rising)'
      : t < IMPACT_SPLASH_TUNING.tearEndSec ? 'TEAR/DROP (fingers + droplets)'
        : 'DISSOLVE (sheets break up)';
    return `t ${t.toFixed(2)}/${(ev ? ev.lifetime : IMPACT_SPLASH_TUNING.lifetimeSec).toFixed(2)}s  phase ${phase}`;
  }


  // --- controls ----------------------------------------------------------
  function row(label: string, el: HTMLElement): HTMLDivElement {
    const div = document.createElement('div');
    div.className = 'row';
    const lab = document.createElement('label');
    lab.textContent = label;
    div.appendChild(lab); div.appendChild(el);
    controlsEl.appendChild(div);
    return div;
  }
  function select<T extends string>(values: { id: T; label: string }[], value: T, onChange: (v: T) => void): HTMLSelectElement {
    const s = document.createElement('select');
    for (const v of values) {
      const o = document.createElement('option');
      o.value = v.id; o.textContent = v.label;
      s.appendChild(o);
    }
    s.value = value;
    s.addEventListener('change', () => onChange(s.value as T));
    return s;
  }
  function checkbox(label: string, value: boolean, onChange: (v: boolean) => void): HTMLLabelElement {
    const l = document.createElement('label');
    l.style.flex = '0 0 auto'; l.style.color = '#e8e8e8';
    const c = document.createElement('input');
    c.type = 'checkbox'; c.checked = value;
    c.addEventListener('change', () => onChange(c.checked));
    l.appendChild(c); l.appendChild(document.createTextNode(' ' + label));
    return l;
  }
  /** A titled divider for a control group (the Flow section). */
  function section(title: string): void {
    const d = document.createElement('div');
    d.textContent = title;
    d.style.color = '#c46a72';
    d.style.letterSpacing = '1px';
    d.style.margin = '8px 0 2px';
    d.style.paddingTop = '6px';
    d.style.borderTop = '1px solid #2c2c34';
    controlsEl.appendChild(d);
  }

  // The mix rows' refresh, set where the rows are built (refreshMixControls is called before that, at boot).
  let mixControls: (() => void) | null = null;
  function refreshMixControls(): void { mixControls?.(); }
  let wipeASelect: HTMLSelectElement | null = null;
  let wipeBSelect: HTMLSelectElement | null = null;
  let filterSelect: HTMLSelectElement | null = null;
  let scenarioSelect: HTMLSelectElement | null = null;
  let splashSpritesSelect: HTMLSelectElement | null = null;
  let shapeSelect: HTMLSelectElement | null = null;
  let modeSelect: HTMLSelectElement | null = null;

  // --- comparison MODE: surface/shape (existing) vs shutter (task 1) ------
  let shutterRefSelect: HTMLSelectElement | null = null;
  let shutterMsLabel: HTMLDivElement | null = null;
  let angleRow: HTMLDivElement | null = null;
  let fpsRow: HTMLDivElement | null = null;

  function refreshShutterLabels(): void {
    if (shutterMsLabel) {
      const exposure = currentExposureSeconds();
      const plan = planShutterSamples(eventTime, exposure, shutterSampleCount);
      const candidateNote = shutterRef === 'efficient'
        ? `  ·  candidate seed ${candSeedW || '·'}x${candSeedH || '·'} · ${SHUTTER_CANDIDATE_TAPS} taps · bias ${candDepthBias.toFixed(3)} m`
        : '';
      shutterMsLabel.textContent = `effective exposure ${exposureMs(exposure).toFixed(2)} ms  ·  ${plan.sampleCount} sample${plan.sampleCount === 1 ? '' : 's'}${exposureMode === 'angle' ? `  ·  ${shutterAngleDeg}deg @ ${shutterReferenceFps} fps (explicit)` : ''}${candidateNote}`;
    }
    if (angleRow) angleRow.style.display = exposureMode === 'angle' ? '' : 'none';
    if (fpsRow) fpsRow.style.display = exposureMode === 'angle' ? '' : 'none';
  }

  /** Switch the comparison axis (state, labels and the panel's select; the caller redraws). */
  function setCompareMode(m: CompareMode): void {
    compareMode = m === 'shutter' ? 'shutter' : 'surface';
    // The shutter reference resolves the CURRENT sim; the splash is a
    // separate shape, so entering shutter mode selects Current.
    if (compareMode === 'shutter' && shape === 'splash') setShape('current');
    if (modeSelect) modeSelect.value = compareMode;
    refreshShutterLabels();
    updateDiag();
  }
  modeSelect = select(
    [{ id: 'surface', label: 'Surface / shape (existing)' }, { id: 'shutter', label: 'Shutter (exposure)' }],
    compareMode,
    (m) => { setCompareMode(m as CompareMode); if (!playing) handle.drawOnce(); },
  );
  row('mode', modeSelect);

  // SHUTTER AXIS — independent of surface/shape/filter. Sharp, the sampled
  // oracle and the efficient candidate are all selectable; selection is never
  // aliased (draw() dispatches on the id).
  const refSelect = select(
    SHUTTER_REFERENCES.map(r => ({ id: r.id, label: r.label })),
    shutterRef,
    (v) => {
      shutterRef = v as ShutterReferenceId;
      // Allocation/prewarm only when the candidate can actually run: with
      // exposure OFF the frame routes to the fused sharp path and must stay
      // allocation-free.
      if (shutterRef === 'efficient' && currentExposureSeconds() > 0) ensureCandidate();
      refreshShutterLabels(); updateDiag();
      if (!playing) handle.drawOnce();
    },
  );
  refSelect.title = 'Sharp vs the slow sampled oracle vs the efficient velocity-streak candidate';
  shutterRefSelect = refSelect;
  row('reference', refSelect);

  row('exposure', select(
    SHUTTER_PRESETS.map(p => ({
      id: p.id,
      label: p.seconds > 0 ? `${p.label} = ${exposureMs(p.seconds).toFixed(2)} ms` : p.label,
    })),
    shutterPresetId,
    (v) => {
      shutterPresetId = v as ShutterPresetId;
      refreshShutterLabels(); updateDiag();
      if (!playing) handle.drawOnce();
    },
  ));

  row('exposure mode', select(
    [{ id: 'seconds', label: 'seconds (preset)' }, { id: 'angle', label: 'angle / explicit ref fps' }],
    exposureMode,
    (m) => {
      exposureMode = m as ShutterMode;
      refreshShutterLabels(); updateDiag();
      if (!playing) handle.drawOnce();
    },
  ));

  const angleInput = document.createElement('input');
  angleInput.type = 'range'; angleInput.min = '0'; angleInput.max = '360'; angleInput.step = '1';
  angleInput.value = String(shutterAngleDeg);
  angleInput.addEventListener('input', () => {
    shutterAngleDeg = Number(angleInput.value);
    refreshShutterLabels(); updateDiag();
    if (!playing) handle.drawOnce();
  });
  angleRow = row('shutter angle', angleInput);

  const refFpsInput = document.createElement('input');
  refFpsInput.type = 'number'; refFpsInput.value = String(shutterReferenceFps); refFpsInput.style.width = '70px';
  refFpsInput.addEventListener('change', () => {
    const n = Number(refFpsInput.value);
    if (Number.isFinite(n) && n > 0) shutterReferenceFps = n;
    refreshShutterLabels(); updateDiag();
    if (!playing) handle.drawOnce();
  });
  fpsRow = row('reference fps', refFpsInput);

  const samplesInput = document.createElement('input');
  samplesInput.type = 'range'; samplesInput.min = '1'; samplesInput.max = '64'; samplesInput.step = '1';
  samplesInput.value = String(shutterSampleCount);
  samplesInput.addEventListener('input', () => {
    shutterSampleCount = clampSampleCount(Number(samplesInput.value));
    samplesInput.value = String(shutterSampleCount);
    refreshShutterLabels(); updateDiag();
    if (!playing) handle.drawOnce();
  });
  row('samples (oracle)', samplesInput);

  const maxStreakInput = document.createElement('input');
  maxStreakInput.type = 'range'; maxStreakInput.min = '4'; maxStreakInput.max = '200'; maxStreakInput.step = '4';
  maxStreakInput.value = String(shutterMaxStreakPx);
  maxStreakInput.addEventListener('input', () => {
    shutterMaxStreakPx = Number(maxStreakInput.value); updateDiag();
    if (!playing) handle.drawOnce();
  });
  row('max streak px', maxStreakInput);

  // Candidate-only controls. They are inert for Sharp/Sampled (the oracle
  // ignores the seed) and never touch the surface/shape defaults.
  const seedScaleInput = document.createElement('input');
  seedScaleInput.type = 'range'; seedScaleInput.min = '0.25'; seedScaleInput.max = '2'; seedScaleInput.step = '0.25';
  seedScaleInput.value = String(candSeedScale);
  seedScaleInput.addEventListener('input', () => {
    candSeedScale = Number(seedScaleInput.value);
    // ensureCandidate() rebuilds when the resolved dimensions change.
    refreshShutterLabels(); updateDiag();
    if (!playing) handle.drawOnce();
  });
  row('seed scale (candidate)', seedScaleInput);

  const depthBiasInput = document.createElement('input');
  depthBiasInput.type = 'range'; depthBiasInput.min = '0'; depthBiasInput.max = '0.2'; depthBiasInput.step = '0.005';
  depthBiasInput.value = String(candDepthBias);
  depthBiasInput.addEventListener('input', () => {
    candDepthBias = Number(depthBiasInput.value);
    refreshShutterLabels(); updateDiag();
    if (!playing) handle.drawOnce();
  });
  row('occlusion bias m', depthBiasInput);

  shutterMsLabel = document.createElement('div');
  shutterMsLabel.id = 'hint';
  controlsEl.appendChild(shutterMsLabel);
  refreshShutterLabels();

  // SHAPE first: Current slug vs the procedural Impact splash. This is a shape
  // choice, not a filter choice, and it is independent of the reconstruction
  // variants below it.
  shapeSelect = select(SHAPES, shape, (s) => {
    setShape(s); if (!playing) handle.drawOnce();
  });
  row('shape', shapeSelect);
  // The splash shape's big elements: the procedural sprite cards, or baked blood sheets
  // (spec 2026-12-07-blood-sheet-flipbooks). Applies to shape 'splash' only.
  splashSpritesSelect = select(
    [{ id: 'procedural' as const, label: 'Procedural sprites' }, { id: 'sheets' as const, label: 'Baked sheets (flipbook)' }],
    splashSprites,
    (s) => { setSplashSprites(s); if (!playing) handle.drawOnce(); },
  );
  row('sprites', splashSpritesSelect);
  // MIX (blood-mix.ts): layer the looks on the one hit. 'off' is the splash shape as it always was; a named
  // recipe is a starting combination for a situation; the rows under it edit the recipe layer by layer.
  type MixChoice = BloodMixName | 'off' | 'custom';
  const mixSelect = select<MixChoice>(
    [{ id: 'off', label: 'Off (one look at a time)' },
      ...BLOOD_MIX_NAMES.map(n => ({ id: n as MixChoice, label: `Recipe: ${n}` })),
      { id: 'custom', label: 'Custom (edited)' }],
    'off',
    (v) => {
      if (v === 'custom') { refreshMixControls(); return; }
      if (v !== 'off' && shape !== 'splash') setShape('splash');
      applyMix(v === 'off' ? null : bloodMixRecipe(v));
      if (!playing) handle.drawOnce();
    },
  );
  row('mix (splash shape)', mixSelect);
  /** Edit the live recipe from a panel control. Starts from 'sheets-only' if the mix was off. */
  function editMix(patch: BloodMixInput): void {
    if (shape !== 'splash') setShape('splash');
    applyMix(resolveBloodMix(patch, mix ?? bloodMixRecipe('sheets-only')));
    if (!playing) handle.drawOnce();
  }
  const mixRange = (limits: readonly [number, number], onInput: (v: number) => void): HTMLInputElement => {
    const el = document.createElement('input');
    el.type = 'range'; el.min = String(limits[0]); el.max = String(limits[1]); el.step = '0.05';
    el.style.width = '90px';
    el.addEventListener('input', () => onInput(Number(el.value)));
    return el;
  };
  const pair = (...els: HTMLElement[]): HTMLDivElement => {
    const d = document.createElement('div');
    d.style.display = 'flex'; d.style.gap = '6px'; d.style.alignItems = 'center';
    for (const el of els) d.appendChild(el);
    return d;
  };
  const mixSheetsSelect = select<BloodMixSheets>(
    [{ id: 'off', label: 'No baked burst' }, { id: 'single', label: 'One card' }, { id: 'heavy', label: 'Doubled (heavy)' }],
    'single', (v) => editMix({ sheets: { kind: v } }));
  const mixSheetSize = mixRange(BLOOD_MIX_LIMITS.sheetSize, (v) => editMix({ sheets: { size: v } }));
  mixSheetSize.title = 'baked burst size multiplier';
  row('mix: baked burst', pair(mixSheetsSelect, mixSheetSize));
  const mixSpraySelect = select<BloodMixSpray>(
    [{ id: 'off', label: 'No spray' }, { id: 'pellet', label: 'Pellet gout' }, { id: 'slug', label: 'Slug gout' }, { id: 'stump', label: 'Stump gout' }],
    'off', (v) => editMix({ spray: { kind: v } }));
  const mixSprayAmount = mixRange(BLOOD_MIX_LIMITS.sprayAmount, (v) => editMix({ spray: { amount: v } }));
  mixSprayAmount.title = 'particle spray droplet-count multiplier';
  row('mix: particle spray', pair(mixSpraySelect, mixSprayAmount));
  const mixMist = mixRange(BLOOD_MIX_LIMITS.mist, (v) => editMix({ mist: v }));
  mixMist.title = 'mist cloud strength (0 = none)';
  const mixMistLabel = document.createElement('span');
  row('mix: mist', pair(mixMist, mixMistLabel));
  const mixDroplets = checkbox('small droplets', true, (v) => editMix({ droplets: v }));
  const mixMarks = checkbox('burst floor marks', true, (v) => editMix({ marks: v }));
  row('mix: layers', pair(mixDroplets, mixMarks));
  mixControls = () => {
    const shown = mix ?? bloodMixRecipe('sheets-only');
    mixSelect.value = mix ? bloodMixNameOf(mix) : 'off';
    mixSheetsSelect.value = shown.sheets.kind; mixSheetSize.value = String(shown.sheets.size);
    mixSpraySelect.value = shown.spray.kind; mixSprayAmount.value = String(shown.spray.amount);
    mixMist.value = String(shown.mist);
    mixMistLabel.textContent = mix
      ? `mist ${shown.mist.toFixed(2)}  burst x${shown.sheets.size.toFixed(2)}  spray x${shown.spray.amount.toFixed(2)}`
      : '(mix off)';
    mixDroplets.querySelector('input')!.checked = shown.droplets;
    mixMarks.querySelector('input')!.checked = shown.marks;
  };
  refreshMixControls();
  // The reconstruction/filter variants apply to the Current slug render only.
  // The label and the disabled state make that explicit rather than leaving a
  // control that silently does nothing in splash mode.
  filterSelect = select(VARIANTS.map(v => ({ id: v.id, label: v.label })), variant, (v) => {
    variant = v; if (!playing) handle.drawOnce();
  });
  filterSelect.disabled = (shape as ShapeId) !== 'current';
  row('filter (Current only)', filterSelect);

  // Shared EVENT-TIME controls: a freeze toggle, an elapsed-time scrubber that
  // drives BOTH shapes, and a reset to the representative crown moment.
  const splashFreezeToggle = checkbox('freeze at crown', splashFrozen, (on) => {
    splashFrozen = on;
    if (shape === 'splash') { resetSplash(); if (!playing) handle.drawOnce(); }
  });
  row('splash freeze', splashFreezeToggle);
  const eventTimeInput = document.createElement('input');
  eventTimeInput.type = 'range'; eventTimeInput.min = '0'; eventTimeInput.max = String(IMPACT_SPLASH_TUNING.lifetimeSec); eventTimeInput.step = '0.01';
  eventTimeInput.value = String(eventTime);
  eventTimeInput.addEventListener('input', () => {
    eventTime = Number(eventTimeInput.value);
    if (shape === 'splash') {
      splashFrozen = true; splashFreezeToggle.querySelector('input')!.checked = true;
      if (splashEvent) splashEvent.time = eventTime;
      if (mix) simulateMixTo(eventTime);
    } else {
      simulateCurrentTo(eventTime);
    }
    if (!playing) handle.drawOnce();
  });
  row('event t (both shapes)', eventTimeInput);
  const splashResetBtn = document.createElement('button');
  splashResetBtn.textContent = 'Reset to crown t';
  splashResetBtn.addEventListener('click', () => {
    eventTime = SPLASH_CROWN_SEC;
    eventTimeInput.value = String(eventTime);
    if (shape === 'splash') {
      splashFrozen = true; splashFreezeToggle.querySelector('input')!.checked = true;
      resetSplash();
    } else {
      simulateCurrentTo(eventTime);
    }
    if (!playing) handle.drawOnce();
  });
  row('', splashResetBtn);

  const wipeToggle = checkbox('wipe A/B', wipe, (on) => {
    wipe = on;
    if (wipeASelect) wipeASelect.style.display = on ? '' : 'none';
    if (wipeBSelect) wipeBSelect.style.display = on ? '' : 'none';
    if (!playing) handle.drawOnce();
  });
  row('view', wipeToggle);
  wipeASelect = select(VARIANTS.map(v => ({ id: v.id, label: v.label })), wipeA, (v) => {
    wipeA = v; if (!playing) handle.drawOnce();
  });
  wipeASelect.style.display = wipe ? '' : 'none';
  row('wipe A (right)', wipeASelect);
  wipeBSelect = select(VARIANTS.map(v => ({ id: v.id, label: v.label })), wipeB, (v) => {
    wipeB = v; if (!playing) handle.drawOnce();
  });
  wipeBSelect.style.display = wipe ? '' : 'none';
  row('wipe B (left)', wipeBSelect);

  const wipePosInput = document.createElement('input');
  wipePosInput.type = 'range'; wipePosInput.min = '0.05'; wipePosInput.max = '0.95'; wipePosInput.step = '0.01';
  wipePosInput.value = String(wipePos);
  wipePosInput.addEventListener('input', () => { wipePos = Number(wipePosInput.value); if (!playing) handle.drawOnce(); });
  row('wipe pos', wipePosInput);

  // Wipe axis: the variant pair above, baseline | flow, or baseline | dense.
  // The flow/density axes keep the SAME filter variant on both sides so the
  // only difference on screen is the technique under test — how the owner
  // judges it.
  row('wipe axis', select(
    [
      { id: 'variant', label: 'variant A/B' },
      { id: 'flow', label: 'flow A/B (baseline | flow)' },
      { id: 'density', label: 'density A/B (baseline | dense)' },
      { id: 'perStream', label: 'per-stream A/B (dense | dense per-stream)' },
    ],
    wipeAxis,
    (v) => {
      wipeAxis = v as WipeAxis;
      // Entering a look axis needs the second sim built at this event time
      // (with or without the packing pack, see flowUseDensity); leaving it is
      // a plain redraw.
      if (wipeAxis === 'flow' || wipeAxis === 'density' || wipeAxis === 'perStream') simulateFlowTo(eventTime);
      updateDiag();
      if (!playing) handle.drawOnce();
    },
  ));

  // --- FLOW section (blood-curl-spike) -----------------------------------
  // Two independent techniques, both judged against the shipped look:
  //   curl   advects airborne droplets through the shared divergence-free
  //          volume so a spray moves as one fluid (sim-side).
  //   fade   soft-particle depth fade on the translucent elements so a card
  //          meeting a body/floor ends in a gradient (render-side).
  // Set strength 0 for fade-only, or fade 0 for curl-only.
  section('FLOW — curl advection + soft fade');
  row('curl', checkbox('curl on (sim advection)', curlOn, (v) => {
    curlOn = v;
    // Sim-side: rebuild the flow side at the shared event time.
    if (!playing) simulateFlowTo(eventTime);
    updateDiag();
    if (!playing) handle.drawOnce();
  }));
  const curlStrengthInput = document.createElement('input');
  curlStrengthInput.type = 'range'; curlStrengthInput.min = '0'; curlStrengthInput.max = '12'; curlStrengthInput.step = '0.25';
  curlStrengthInput.value = String(curlStrength);
  curlStrengthInput.addEventListener('input', () => {
    curlStrength = Number(curlStrengthInput.value);
    if (shape === 'current') simulateFlowTo(eventTime);
    updateDiag(); if (!playing) handle.drawOnce();
  });
  row('strength m/s²', curlStrengthInput);
  const curlScaleInput = document.createElement('input');
  curlScaleInput.type = 'range'; curlScaleInput.min = '0.5'; curlScaleInput.max = '12'; curlScaleInput.step = '0.1';
  curlScaleInput.value = String(curlScale);
  curlScaleInput.addEventListener('input', () => {
    curlScale = Number(curlScaleInput.value);
    if (shape === 'current') simulateFlowTo(eventTime);
    updateDiag(); if (!playing) handle.drawOnce();
  });
  row('scale m/cell', curlScaleInput);
  const curlDriftInput = document.createElement('input');
  curlDriftInput.type = 'range'; curlDriftInput.min = '0'; curlDriftInput.max = '4'; curlDriftInput.step = '0.05';
  curlDriftInput.value = String(curlDrift);
  curlDriftInput.addEventListener('input', () => {
    curlDrift = Number(curlDriftInput.value);
    if (shape === 'current') simulateFlowTo(eventTime);
    updateDiag(); if (!playing) handle.drawOnce();
  });
  row('drift /s', curlDriftInput);
  const softFadeInput = document.createElement('input');
  softFadeInput.type = 'range'; softFadeInput.min = '0'; softFadeInput.max = '1.5'; softFadeInput.step = '0.05';
  softFadeInput.value = String(softFadeM);
  softFadeInput.addEventListener('input', () => {
    softFadeM = Number(softFadeInput.value);
    updateDiag(); if (!playing) handle.drawOnce();
  });
  row('soft fade m', softFadeInput);

  // --- DENSITY section (blood-density spike) -----------------------------
  // Cohesion is metaball PACKING, not motion: the goo fuses neighbours whose
  // density peaks overlap, so the spray has to be emitted tighter/denser/
  // bigger, or the goo blobs widened. Six knobs, two halves:
  //   emission  spread (cone ×), count ×, size ×  — feeds the sim
  //   goo       radius (sizeScale), threshold, blur px — feeds the fusion
  // Every one defaults to the shipped game look, so the page boots identical
  // and the game (which never reads them) is untouched.
  section('DENSITY — packing: emission + goo fusion');
  /** One handler for every density knob: sim rebuild + goo apply + redraw. */
  function densityChanged(): void {
    applyGooDensity(densityGoo());
    if (shape === 'current' && compareMode === 'surface') simulateFlowTo(eventTime);
    updateDiag();
    if (!playing) handle.drawOnce();
  }
  const densitySlider = (
    label: string, key: 'coneScale' | 'countMul' | 'sizeMul', min: number, max: number, step: number,
  ): void => {
    const el = document.createElement('input');
    el.type = 'range'; el.min = String(min); el.max = String(max); el.step = String(step);
    el.value = String(density[key]);
    el.addEventListener('input', () => { density[key] = Number(el.value); densityChanged(); });
    row(label, el);
  };
  densitySlider('spread ×', 'coneScale', 0.2, 1.5, 0.05);
  densitySlider('count ×', 'countMul', 0.5, 4, 0.25);
  densitySlider('size ×', 'sizeMul', 0.5, 3, 0.05);
  const gooSlider = (
    label: string, key: 'gooSizeScale' | 'gooThreshold' | 'gooBlurPx', min: number, max: number, step: number,
  ): void => {
    const el = document.createElement('input');
    el.type = 'range'; el.min = String(min); el.max = String(max); el.step = String(step);
    el.value = String(density[key]);
    el.addEventListener('input', () => { density[key] = Number(el.value); densityChanged(); });
    row(label, el);
  };
  gooSlider('goo radius', 'gooSizeScale', 0.05, 0.6, 0.01);
  gooSlider('goo threshold', 'gooThreshold', 0.05, 1.5, 0.05);
  gooSlider('goo blur px', 'gooBlurPx', 0, 8, 0.5);
  // PER-STREAM FUSION toggle (blood-per-stream spike). OFF = the shipped
  // stream-blind field exactly; ON = each spray's droplets fuse only with
  // their own source. The optional ramp tames the saturated launch pulse by
  // down-weighting a stream's first `ramp` seconds in the per-stream channel.
  const perStreamToggle = checkbox('per-stream fusion', density.perStream, (v) => {
    density.perStream = v;
    densityChanged();
  });
  row('', perStreamToggle);
  const streamRampInput = document.createElement('input');
  streamRampInput.type = 'range'; streamRampInput.min = '0'; streamRampInput.max = '0.6'; streamRampInput.step = '0.05';
  streamRampInput.value = String(density.streamRamp);
  streamRampInput.addEventListener('input', () => {
    density.streamRamp = Number(streamRampInput.value);
    densityChanged();
  });
  row('stream fuse ramp s', streamRampInput);
  const densityResetBtn = document.createElement('button');
  densityResetBtn.textContent = 'Reset packing';
  densityResetBtn.addEventListener('click', () => {
    Object.assign(density, DENSITY_DEFAULTS);
    densityChanged();
  });
  row('', densityResetBtn);

  scenarioSelect = select(SCENARIOS, scenario, (s) => {
    scenario = s;
    // Keep the event-time contract: the Current side is rebuilt at the shared
    // time, and in splash mode the sim stays empty.
    if (shape === 'current') simulateCurrentTo(eventTime); else restSplashSim();
    if (!playing) handle.drawOnce();
  });
  row('scenario', scenarioSelect);

  const seedInput = document.createElement('input');
  seedInput.type = 'number'; seedInput.value = String(seed); seedInput.style.width = '90px';
  seedInput.addEventListener('change', () => {
    const n = Number(seedInput.value);
    if (Number.isFinite(n)) {
      seed = Math.floor(n);
      if (shape === 'splash') resetSplash(); else simulateCurrentTo(eventTime);
      if (!playing) handle.drawOnce();
    }
  });
  row('seed', seedInput);
  row('impact preset', select([{id:'spurt',label:'Wound spurt'},{id:'explosion',label:'Blood explosion (saved)'}], splashPreset, (v) => {
    splashPreset=v;
    resetSplash();
    if (!playing) handle.drawOnce();
  }));
  const variationBtn=document.createElement('button');
  variationBtn.textContent='New variation';
  variationBtn.addEventListener('click', () => {
    seed=crypto.getRandomValues(new Uint32Array(1))[0]! & 0x7fffffff;
    seedInput.value=String(seed);
    if (shape === 'splash') resetSplash(); else simulateCurrentTo(eventTime);
    if (!playing) handle.drawOnce();
  });
  row('',variationBtn);

  const replayBtn = document.createElement('button');
  replayBtn.textContent = 'Replay';
  replayBtn.addEventListener('click', () => {
    if (shape === 'splash') resetSplash(); else simulateCurrentTo(eventTime);
    if (!playing) handle.drawOnce();
  });
  row('', replayBtn);

  const playBtn = document.createElement('button');
  const pauseBtn = document.createElement('button');
  const stepBtn = document.createElement('button');
  playBtn.textContent = 'Play'; pauseBtn.textContent = 'Pause'; stepBtn.textContent = 'Step';
  playBtn.addEventListener('click', () => {
    playing = true; handle.setLoopRunning(true);
    if (shape === 'splash') { splashFrozen = false; splashFreezeToggle.querySelector('input')!.checked = false; }
    updateDiag();
  });
  pauseBtn.addEventListener('click', () => {
    playing = false; handle.setLoopRunning(false); handle.drawOnce(); updateDiag();
  });
  stepBtn.addEventListener('click', () => {
    playing = false; handle.setLoopRunning(false); handle.step(1 / 60); updateDiag();
  });
  const transport = document.createElement('div');
  transport.style.display = 'flex'; transport.style.gap = '4px';
  transport.appendChild(playBtn); transport.appendChild(pauseBtn); transport.appendChild(stepBtn);
  row('', transport);

  const speedInput = document.createElement('input');
  speedInput.type = 'range'; speedInput.min = '0.1'; speedInput.max = '2'; speedInput.step = '0.05';
  speedInput.value = String(speed);
  speedInput.addEventListener('input', () => { speed = Number(speedInput.value); if (!playing) handle.drawOnce(); });
  row('speed', speedInput);

  const strandsToggle = checkbox('strands', enableStrands, (v) => { enableStrands = v; if (!playing) handle.drawOnce(); });
  row('connections', strandsToggle);
  const sheetsToggle = checkbox('sheets (exp.)', enableSheets, (v) => { enableSheets = v; if (!playing) handle.drawOnce(); });
  row('', sheetsToggle);

  const gooToggle = checkbox('goo', gooVisible, (v) => { gooVisible = v; applyLayerToggles(); if (!playing) handle.drawOnce(); });
  row('layers', gooToggle);
  const mistToggle = checkbox('mist', mistVisible, (v) => { mistVisible = v; applyLayerToggles(); if (!playing) handle.drawOnce(); });
  row('', mistToggle);

  const obstacleToggle = checkbox('obstacle', obstacle.visible, (v) => {
    obstacle.visible = v; if (!playing) handle.drawOnce();
  });
  row('occlusion', obstacleToggle);

  const bgToggle = checkbox('neutral bg', false, (v) => {
    background = v ? bgNeutral : bgDark;
    scene.background = background;
    if (!playing) handle.drawOnce();
  });
  row('background', bgToggle);

  const sourceSelect = select(
    COMPARE_SOURCE_PRESETS.map(p => ({ id: p.id, label: p.label })),
    COMPARE_SOURCE_PRESETS[0]!.id,
    (id) => {
      const p = COMPARE_SOURCE_PRESETS.find(q => q.id === id) ?? COMPARE_SOURCE_PRESETS[0]!;
      sourceW = p.width; sourceH = p.height;
      gooLayer.setSize(sourceW, sourceH);
      if (!playing) handle.drawOnce();
    },
  );
  row('source grid', sourceSelect);

  const densityInput = document.createElement('input');
  densityInput.type = 'range'; densityInput.min = '0.25'; densityInput.max = '1'; densityInput.step = '0.05';
  densityInput.value = String(gooLayer.densityScale);
  densityInput.addEventListener('input', () => {
    gooLayer.setDensityScale(Number(densityInput.value));
    if (!playing) handle.drawOnce();
  });
  row('grid density', densityInput);

  const hint = document.createElement('div');
  hint.id = 'hint';
  hint.textContent = [
    'drag orbit · wheel zoom',
    'mode: Surface/shape (existing) vs Shutter (exposure) — independent axes',
    'shape: Current slug (sim + filter) vs Impact splash (layered sprites)',
    'mix: layers the baked burst, the particle spray, a mist cloud, the small droplets and the floor marks on ONE hit (splash shape); recipes are starting points, the mix rows edit them',
    'splash opens FROZEN at the crown moment; Play loops it, Reset splash re-freezes',
    'filter (Original/Smooth) is independent of shape and applies to Current only',
    'SHUTTER: reference Sharp vs Sampled vs the efficient candidate; presets 1/240…1/30 show ms;',
    'angle needs an EXPLICIT reference fps (never the measured frame rate);',
    'the sampled oracle rebuilds on demand while paused; the efficient candidate is one bounded resolve.',
    'candidate controls: seed scale and occlusion bias m; max streak px caps the drawn sweep.',
    'FLOW (blood-curl-spike): curl advects airborne droplets through one shared divergence-free field;',
    'soft fade grades the mist/splash cards where they meet a body or the floor. Both default OFF (= shipped look).',
    'wipe axis=flow straddles baseline | flow on the SAME frame: strength 0 = fade-only, soft fade 0 = curl-only.',
    'DENSITY (blood-density spike): cohesion is metaball PACKING, not motion. spread/count/size × pack the emission;',
    'goo radius/threshold/blur widen fusion. All default to the shipped game look. wipe axis=density straddles',
    'baseline | dense on the SAME frame (emission + goo on the dense side only); setDensity({...}) drives it.',
    'PER-STREAM FUSION (blood-per-stream spike): droplets fuse only with their own source, so two sprays cannot',
    'invent a shared shape. wipe axis=perStream straddles dense stream-blind | dense per-stream on one frame;',
    'setDensity({perStream, streamRamp}) and state().packing record it. Default OFF = the shipped field exactly.',
    'capture: pick mode/shape (+filter/wipe), Play/Pause or freeze, screenshot the canvas;',
    '__bloodCompare.state() records seed/scenario/exposure + flow + packing + source/output/density.',
  ].join('\n');
  controlsEl.appendChild(hint);

  // --- task-3 bench (GPU pass timing + fenced frame cost) ----------------
  // Drives the FROZEN frame by hand with the rAF loop off, so every draw in a
  // batch is the same seed/time/particle count and off-vs-candidate is a
  // like-for-like delta. Per-pass labels come from gpu-pass-timing; the fence
  // is three's timestamp resolve, which is a completion fence (the lab-renderer
  // note: trust the fence, not the per-pass number).
  function benchPercentile(sorted: readonly number[], p: number): number {
    if (sorted.length === 0) return 0;
    const i = Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))));
    return sorted[i]!;
  }
  function benchSummary(xs: readonly number[]): { p50: number; p95: number; mean: number; min: number; max: number } {
    if (xs.length === 0) return { p50: 0, p95: 0, mean: 0, min: 0, max: 0 };
    const s = [...xs].sort((a, b) => a - b);
    const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
    return { p50: benchPercentile(s, 0.5), p95: benchPercentile(s, 0.95), mean, min: s[0]!, max: s[s.length - 1]! };
  }

  interface ShutterBenchOptions {
    reference?: ShutterReferenceId;
    scenario?: ScenarioId;
    seed?: number;
    eventTime?: number;
    preset?: ShutterPresetId;
    samples?: number;
    maxStreakPx?: number;
    seedScale?: number;
    depthBias?: number;
    camera?: { yaw?: number; pitch?: number; distance?: number };
    source?: { width: number; height: number };
    goo?: boolean;
    mist?: boolean;
    frames?: number;
    warmup?: number;
  }

  async function benchShutter(o: ShutterBenchOptions = {}): Promise<Record<string, unknown>> {
    // 'current' shape first: setShape forces scenario=burst, so the requested
    // scenario must be applied AFTER it.
    if (shape !== 'current') setShape('current');
    if (o.reference) shutterRef = o.reference;
    if (o.preset) shutterPresetId = o.preset;
    if (o.samples !== undefined) shutterSampleCount = clampSampleCount(o.samples);
    if (o.maxStreakPx !== undefined && Number.isFinite(o.maxStreakPx)) shutterMaxStreakPx = o.maxStreakPx;
    if (o.seedScale !== undefined && Number.isFinite(o.seedScale)) {
      candSeedScale = Math.max(0.25, Math.min(2, o.seedScale));
      seedScaleInput.value = String(candSeedScale);
    }
    if (o.depthBias !== undefined && Number.isFinite(o.depthBias)) {
      candDepthBias = Math.max(0, Math.min(50, o.depthBias));
    }
    if (o.scenario) { scenario = o.scenario; if (scenarioSelect) scenarioSelect.value = o.scenario; }
    if (o.seed !== undefined && Number.isFinite(o.seed)) { seed = Math.floor(o.seed); seedInput.value = String(seed); }
    if (o.source) {
      sourceW = Math.max(16, Math.round(o.source.width));
      sourceH = Math.max(16, Math.round(o.source.height));
      gooLayer.setSize(sourceW, sourceH);
    }
    if (o.camera) {
      if (o.camera.yaw !== undefined && Number.isFinite(o.camera.yaw)) orbit.yaw = o.camera.yaw;
      if (o.camera.pitch !== undefined && Number.isFinite(o.camera.pitch)) orbit.pitch = Math.max(-0.4, Math.min(1.2, o.camera.pitch));
      if (o.camera.distance !== undefined && Number.isFinite(o.camera.distance)) orbit.distance = Math.max(1.2, Math.min(9, o.camera.distance));
      applyCamera();
    }
    if (o.goo !== undefined) gooVisible = o.goo;
    if (o.mist !== undefined) mistVisible = o.mist;
    if (o.goo !== undefined || o.mist !== undefined) applyLayerToggles();
    eventTime = Math.max(0, Math.min(IMPACT_SPLASH_TUNING.lifetimeSec, o.eventTime ?? eventTime));
    eventTimeInput.value = String(eventTime);
    simulateCurrentTo(eventTime);
    playing = false;
    handle.setLoopRunning(false);

    const exposure = currentExposureSeconds();
    const candidate = shutterRef === 'efficient' && exposure > 0;
    const coldStart = !candResolve;
    if (candidate) ensureCandidate();
    // Drain anything recorded before the batch so the label census is exact.
    await passTiming.collect();
    passTiming.countsSinceLast();

    const warmup = Math.max(0, Math.floor(o.warmup ?? 6));
    const warmupFenced: number[] = [];
    let coldFencedMs: number | null = null;
    for (let i = 0; i < warmup; i++) {
      beginPassFrame();
      const t0 = performance.now();
      handle.drawOnce();
      await handle.resolveGpu();
      const ms = performance.now() - t0;
      warmupFenced.push(ms);
      if (i === 0 && coldStart) coldFencedMs = ms;
    }
    // Drain the warm-up passes so no sampled frame leaks into the timed batch.
    await passTiming.collect();
    passTiming.countsSinceLast();

    const frames = Math.max(1, Math.floor(o.frames ?? 30));
    const fenced: number[] = [];
    const drawCpu: number[] = [];
    const prep: number[] = [];
    const spans: number[] = [];
    const byLabel = new Map<string, number[]>();
    for (let i = 0; i < frames; i++) {
      beginPassFrame();
      const t0 = performance.now();
      handle.drawOnce();
      drawCpu.push(performance.now() - t0);
      const samples = await passTiming.collect();
      fenced.push(performance.now() - t0);
      const attr = attributePassSamples(samples);
      for (const [, labels] of attr.exclusive) {
        for (const [label, ms] of labels) {
          let arr = byLabel.get(label);
          if (!arr) { arr = []; byLabel.set(label, arr); }
          arr.push(ms);
        }
      }
      let span = 0;
      for (const [, s] of attr.span) span += s;
      spans.push(span);
      if (lastCandidateStats) prep.push(lastCandidateStats.buildMs);
    }
    const counts = new Map(passTiming.countsSinceLast().map(c => [c.label, c.passes / frames] as const));
    const labels = [...byLabel.entries()].map(([label, xs]) => {
      const s = benchSummary(xs);
      return { label, passesPerFrame: counts.get(label) ?? 0, p50: s.p50, p95: s.p95, exclusiveMean: s.mean };
    }).sort((a, b) => b.exclusiveMean - a.exclusiveMean);

    let candidateBytes = 0;
    if (candSeedData) candidateBytes += candSeedData.byteLength;
    if (candOwnership) {
      candidateBytes += candOwnership.stream.byteLength + candOwnership.vx.byteLength + candOwnership.vy.byteLength;
    }
    if (candLayer) candidateBytes += candLayer.width * candLayer.height * 8; // RGBA16F
    const perfMemory = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;

    return {
      reference: shutterRef,
      scenario,
      seed,
      eventTime,
      exposureMs: exposureMs(exposure),
      source: { width: sourceW, height: sourceH },
      output: { width: contentW, height: contentH },
      density: { ...gooLayer.densityDiagnostics },
      droplets: sim.droplets.length,
      splats: sim.splats.length,
      frames,
      warmupFrames: warmup,
      candidateAvailable: candResolve !== null,
      passTimingInstalled: passTiming.installed,
      coldFencedMs,
      warmupFencedMs: warmupFenced,
      fenced: benchSummary(fenced),
      drawCpu: benchSummary(drawCpu),
      gpuSpan: benchSummary(spans),
      cpuPrep: prep.length > 0 ? { ...benchSummary(prep), last: prep[prep.length - 1]! } : null,
      labels,
      candidate: lastCandidateStats,
      memory: {
        jsHeapBytes: perfMemory?.usedJSHeapSize ?? 0,
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures,
        candidateBytes,
      },
      gpu: { lost: handle.gpuDiagnostics.lost !== null, uncaptured: handle.gpuDiagnostics.uncapturedCount },
    };
  }

  /** Resolves once the baked sheets' atlases are loaded. Rejects at once if the load failed, or after
   *  `timeoutMs` if it has not finished. Only meaningful after a switch to 'sheets' (which starts the load). */
  async function whenSheetsLoaded(timeoutMs: number): Promise<void> {
    const t0 = performance.now();
    for (;;) {
      if (splashLayer.sheetsFailed) throw new Error('blood sheets: the atlases failed to load (see the console error)');
      if (noteSheetsLoaded()) return;
      if (performance.now() - t0 > timeoutMs) throw new Error(`blood sheets: the atlases did not load within ${timeoutMs} ms`);
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  /** Frame time of the splash shape with `events` live events, for the given sprite mode. The events
   *  share the wound origin and fan their directions, so cards overlap as a firefight's would.
   *
   *  Two clocks per frame. `medianMs`/`p90Ms` are the fenced wall time (draw to timestamp resolve), which in
   *  headless Chrome is mostly the resolve's own latency and does not move with the cards. `gpu` is the scene
   *  pass's GPU timestamp pair (schedule to completion), which does; it is null without the timestamp feature.
   *  `layer: false` hides the whole splash layer for the run: the baseline to subtract.
   *
   *  It times the SURFACE comparison's splash shape, paused, so it forces those for the run, and it puts the
   *  lab back as it found it (comparison mode, shape, scenario, sprite mode, transport, the panel's selects)
   *  whether it resolves or rejects. With sprites 'sheets' it waits for the atlases first (`loadTimeoutMs`,
   *  default 5000) and rejects if they failed or never arrived, rather than time zero cards. */
  async function benchSplash(o: { sprites?: ImpactSplashSpriteMode; events?: number; frames?: number; eventTime?: number; loadTimeoutMs?: number; layer?: boolean } = {}): Promise<Record<string, unknown>> {
    const before = { compareMode, shape, scenario, sprites: splashSprites, playing, mix };
    try {
      playing = false;
      handle.setLoopRunning(false);
      // the bench times the splash shape's own events, never a mix
      if (mix) applyMix(null);
      // Shutter mode draws the Current sim's exposure references and hides the splash layer entirely.
      if (compareMode !== 'surface') setCompareMode('surface');
      if (shape !== 'splash') setShape('splash');
      if (o.sprites) setSplashSprites(o.sprites);
      const sprites = splashSprites;
      if (sprites === 'sheets') await whenSheetsLoaded(Math.max(0, o.loadTimeoutMs ?? 5000));
      const n = Math.max(1, Math.min(8, Math.floor(o.events ?? 8)));
      const t = Math.max(0, o.eventTime ?? SPLASH_CROWN_SEC);
      // draw() re-syncs the layer from its own event list and never re-emits, so these stay posed at `t`.
      splashLayer.clear();
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const ev = splashLayer.emit(SPLASH_ORIGIN, [Math.cos(a) * 0.5, Math.sin(a) * 0.5, 1], seed + i * 101, { profile: impactSplashPresets[splashPreset] });
        ev.time = Math.min(ev.lifetime, t);
      }
      benchHideSplash = o.layer === false;
      const gpuMs: number[] = [];
      const timed = async (count: number, keep: boolean): Promise<number[]> => {
        const out: number[] = [];
        for (let i = 0; i < count; i++) {
          beginPassFrame();
          const t0 = performance.now();
          handle.drawOnce();
          // collect() is the fence (the same timestamp resolve) and hands back the frame's pass samples
          const samples = await passTiming.collect();
          out.push(performance.now() - t0);
          if (keep && samples.length > 0) gpuMs.push(samples.reduce((a, smp) => a + smp.ms, 0));
        }
        return out;
      };
      await passTiming.collect();
      await timed(8, false);
      const ms = (await timed(Math.max(1, Math.floor(o.frames ?? 60)), true)).sort((x, y) => x - y);
      const median = ms[Math.floor(ms.length / 2)]!;
      gpuMs.sort((x, y) => x - y);
      const q = (p: number): number => +gpuMs[Math.min(gpuMs.length - 1, Math.floor(gpuMs.length * p))]!.toFixed(4);
      const gpu = gpuMs.length > 0 ? { frames: gpuMs.length, medianMs: q(0.5), p25Ms: q(0.25), p75Ms: q(0.75), minMs: q(0) } : null;
      // the sheet mesh keeps its last count while hidden, so only sheets mode has sheet cards to report
      const sheetCards = sprites === 'sheets'
        ? (splashLayer.object.getObjectByName('blood-sheets') as unknown as { count: number } | undefined)?.count ?? 0
        : 0;
      return { sprites, layer: !benchHideSplash, events: n, sheetCards, frames: ms.length, medianMs: +median.toFixed(3), p90Ms: +ms[Math.floor(ms.length * 0.9)]!.toFixed(3), gpu };
    } finally {
      benchHideSplash = false;
      // Back to the one lab event, then every piece of state the run touched, in dependency order: the
      // sprite mode, the shape (which re-simulates Current and forces the burst scenario), the scenario it
      // forced, the comparison mode (shutter needs the Current shape, which `before` then had), the transport.
      resetSplash();
      setSplashSprites(before.sprites);
      if (before.mix) applyMix(before.mix);
      if (shape !== before.shape) setShape(before.shape);
      if (scenario !== before.scenario) {
        scenario = before.scenario;
        if (scenarioSelect) scenarioSelect.value = scenario;
        if (shape === 'current') simulateCurrentTo(eventTime); else restSplashSim();
      }
      if (compareMode !== before.compareMode) setCompareMode(before.compareMode);
      playing = before.playing;
      handle.setLoopRunning(playing);
      updateDiag();
      if (!playing) handle.drawOnce();
    }
  }

  // --- global API --------------------------------------------------------
  const api = {
    state: candidateState,
    play: () => {
      playing = true; handle.setLoopRunning(true);
      if (shape === 'splash') { splashFrozen = false; splashFreezeToggle.querySelector('input')!.checked = false; }
    },
    pause: () => { playing = false; handle.setLoopRunning(false); handle.drawOnce(); },
    step: () => { playing = false; handle.setLoopRunning(false); handle.step(1 / 60); },
    replay: (nextSeed?: number) => {
      if (nextSeed !== undefined && Number.isFinite(nextSeed)) { seed = Math.floor(nextSeed); seedInput.value = String(seed); }
      if (shape === 'splash') resetSplash(); else simulateCurrentTo(eventTime);
      if (!playing) handle.drawOnce();
    },
    setShape: (s: ShapeId) => { setShape(s); if (!playing) handle.drawOnce(); },
    /** The splash shape's sprite mode: 'procedural' cards or baked 'sheets'. The atlases load on the first
     *  switch to 'sheets'; poll `splashSheetsReady()` (and `splashSheetsFailed()`) before capturing. */
    setSplashSprites: (m: ImpactSplashSpriteMode) => { setSplashSprites(m); if (!playing) handle.drawOnce(); },
    /** True once the baked sheets' atlases are loaded (false before the first switch to 'sheets'). It says
     *  nothing about whether a card is on screen: that also needs the splash shape, the surface comparison
     *  mode and an event inside the flipbook's run. A paused page is redrawn once when the atlases arrive. */
    splashSheetsReady: () => noteSheetsLoaded(),
    /** True once the atlas load has failed (404, bad sidecar; the error is in the console). Not retried. */
    splashSheetsFailed: () => splashLayer.sheetsFailed,
    benchSplash,
    setSplashTime: (t: number) => {
      if (!Number.isFinite(t)) return;
      eventTime = Math.max(0, Math.min(IMPACT_SPLASH_TUNING.lifetimeSec, t));
      eventTimeInput.value = String(eventTime);
      if (shape === 'splash') {
        if (!splashEvent) resetSplash();
        else { splashEvent.time = eventTime; if (mix) simulateMixTo(eventTime); }
        splashFrozen = true;
        splashFreezeToggle.querySelector('input')!.checked = true;
      } else {
        simulateCurrentTo(eventTime);
      }
      if (!playing) handle.drawOnce();
    },
    setSplashFrozen: (on: boolean) => {
      splashFrozen = on;
      splashFreezeToggle.querySelector('input')!.checked = on;
      if (shape === 'splash' && !playing) handle.drawOnce();
    },
    resetSplash: () => {
      eventTime = SPLASH_CROWN_SEC;
      eventTimeInput.value = String(eventTime);
      resetSplash(); if (!playing) handle.drawOnce();
    },
    splashState,
    /**
     * MIX: layer several blood looks on the one hit (blood-mix.ts). Give a recipe's name ('pellet', 'slug',
     * 'stump', 'sheets-only'), a recipe object (any subset of the fields; `base` names the recipe the rest
     * comes from, default 'sheets-only'), either of those as JSON text, or 'off' / null to go back to one look
     * at a time. Switches to the surface comparison's splash shape, which the mix is a mode of. The baked
     * atlases load on the first use: poll `splashSheetsReady()` before capturing. Returns `mixState()`.
     * Throws on a name or JSON it cannot read (the mix is then unchanged).
     */
    setMix: (m: BloodMixName | BloodMixInput | string | null) => {
      const next = m === null || m === 'off' ? null : parseBloodMix(m);
      if (next) {
        if (compareMode !== 'surface') setCompareMode('surface');
        if (shape !== 'splash') setShape('splash');
      }
      applyMix(next);
      updateDiag();
      if (!playing) handle.drawOnce();
      return mixState();
    },
    mixState,
    setVariant: (v: VariantId) => { variant = v; if (!playing) handle.drawOnce(); },
    setWipe: (on: boolean, a?: VariantId, b?: VariantId, pos?: number) => {
      wipe = on; if (a) wipeA = a; if (b) wipeB = b;
      if (pos !== undefined && Number.isFinite(pos)) wipePos = Math.max(0.05, Math.min(0.95, pos));
      if (!playing) handle.drawOnce();
    },
    /**
     * FLOW AXIS (blood-curl-spike). Set any subset of the curl/fade look and
     * the wipe axis. Sim-side values rebuild the flow sim at the shared event
     * time (deterministic from the seed), so a capture can set the look, seek
     * to an event time and screenshot a reproducible frame. Returns the
     * clamped values that landed, for logging beside a capture.
     */
    setFlow: (o: {
      curlOn?: boolean; strength?: number; scale?: number; drift?: number;
      softFade?: number; wipeAxis?: WipeAxis;
    }) => {
      if (o.curlOn !== undefined) curlOn = o.curlOn;
      if (o.strength !== undefined && Number.isFinite(o.strength)) curlStrength = Math.max(0, Math.min(12, o.strength));
      if (o.scale !== undefined && Number.isFinite(o.scale)) curlScale = Math.max(0.5, Math.min(12, o.scale));
      if (o.drift !== undefined && Number.isFinite(o.drift)) curlDrift = Math.max(0, Math.min(4, o.drift));
      if (o.softFade !== undefined && Number.isFinite(o.softFade)) softFadeM = Math.max(0, Math.min(1.5, o.softFade));
      if (o.wipeAxis !== undefined) wipeAxis = o.wipeAxis;
      if (shape === 'current' && compareMode === 'surface') simulateFlowTo(eventTime);
      updateDiag();
      if (!playing) handle.drawOnce();
      return {
        curlOn, strength: curlStrength, scale: curlScale, drift: curlDrift,
        softFade: softFadeM, wipeAxis,
      };
    },
    /**
     * DENSITY AXIS (blood-density spike). Set any subset of the packing look:
     * the emission multipliers (spread / count / size) that make the spray
     * overlap, and the goo fusion knobs (radius / threshold / blur) that make
     * neighbours fuse more readily. Everything defaults to the shipped game
     * look, so an unset capture is the baseline frame. Sim-side values rebuild
     * the second sim at the shared event time (deterministic from the seed);
     * goo-side values are applied to the layer immediately. Returns the clamped
     * values that landed, for logging beside a capture.
     */
    setDensity: (o: {
      spread?: number; count?: number; size?: number;
      gooRadius?: number; gooThreshold?: number; gooBlur?: number;
      perStream?: boolean; streamRamp?: number;
    }) => {
      if (o.spread !== undefined && Number.isFinite(o.spread)) density.coneScale = Math.max(0.2, Math.min(1.5, o.spread));
      if (o.count !== undefined && Number.isFinite(o.count)) density.countMul = Math.max(0.5, Math.min(4, o.count));
      if (o.size !== undefined && Number.isFinite(o.size)) density.sizeMul = Math.max(0.5, Math.min(3, o.size));
      if (o.gooRadius !== undefined && Number.isFinite(o.gooRadius)) density.gooSizeScale = Math.max(0.05, Math.min(0.6, o.gooRadius));
      if (o.gooThreshold !== undefined && Number.isFinite(o.gooThreshold)) density.gooThreshold = Math.max(0.05, Math.min(1.5, o.gooThreshold));
      if (o.gooBlur !== undefined && Number.isFinite(o.gooBlur)) density.gooBlurPx = Math.max(0, Math.min(8, o.gooBlur));
      if (o.perStream !== undefined) density.perStream = !!o.perStream;
      if (o.streamRamp !== undefined && Number.isFinite(o.streamRamp)) density.streamRamp = Math.max(0, Math.min(4, o.streamRamp));
      densityChanged();
      return {
        spread: density.coneScale, count: density.countMul, size: density.sizeMul,
        gooRadius: density.gooSizeScale, gooThreshold: density.gooThreshold, gooBlur: density.gooBlurPx,
        perStream: density.perStream, streamRamp: density.streamRamp,
        active: densityActive(),
      };
    },
    setScenario: (s: ScenarioId) => {
      scenario = s;
      if (scenarioSelect) scenarioSelect.value = s;
      if (shape === 'current') simulateCurrentTo(eventTime); else restSplashSim();
      if (!playing) handle.drawOnce();
    },
    setDensityScale: (v: number) => { gooLayer.setDensityScale(v); if (!playing) handle.drawOnce(); },
    /** LAB DIAGNOSTIC: show the raw per-stream channels (R/G/B) on the canvas. */
    setStreamDebug: (on: boolean) => { gooLayer.setStreamDebug(on); if (!playing) handle.drawOnce(); },
    setSource: (w: number, h: number) => {
      sourceW = Math.max(16, Math.round(w)); sourceH = Math.max(16, Math.round(h));
      gooLayer.setSize(sourceW, sourceH);
      if (!playing) handle.drawOnce();
    },
    setLayers: (o: { goo?: boolean; mist?: boolean }) => {
      if (o.goo !== undefined) gooVisible = o.goo;
      if (o.mist !== undefined) mistVisible = o.mist;
      applyLayerToggles();
      if (!playing) handle.drawOnce();
    },
    /** Orbit the review camera (occlusion evidence needs the obstacle in front). */
    setCamera: (o: { yaw?: number; pitch?: number; distance?: number }) => {
      if (o.yaw !== undefined && Number.isFinite(o.yaw)) orbit.yaw = o.yaw;
      if (o.pitch !== undefined && Number.isFinite(o.pitch)) {
        orbit.pitch = Math.max(-0.4, Math.min(1.2, o.pitch));
      }
      if (o.distance !== undefined && Number.isFinite(o.distance)) {
        orbit.distance = Math.max(1.2, Math.min(9, o.distance));
      }
      applyCamera();
      if (!playing) handle.drawOnce();
    },
    /** Switch the comparison axis. 'shutter' resolves the Current sim. */
    setMode: (m: CompareMode) => {
      setCompareMode(m);
      if (!playing) handle.drawOnce();
    },
    /**
     * Set any subset of the shutter axis. All three references are selectable;
     * selecting 'efficient' builds (and prewarms) the candidate on demand, and
     * `draw()` still dispatches on the id rather than aliasing anything.
     */
    setShutter: (o: {
      reference?: ShutterReferenceId; preset?: ShutterPresetId;
      samples?: number; exposureMode?: ShutterMode;
      angleDeg?: number; referenceFps?: number; maxStreakPx?: number;
      seedScale?: number; depthBias?: number;
    }) => {
      if (o.reference) shutterRef = o.reference;
      if (o.preset) shutterPresetId = o.preset;
      if (o.samples !== undefined) shutterSampleCount = clampSampleCount(o.samples);
      if (o.exposureMode) exposureMode = o.exposureMode;
      if (o.angleDeg !== undefined && Number.isFinite(o.angleDeg)) shutterAngleDeg = o.angleDeg;
      if (o.referenceFps !== undefined && Number.isFinite(o.referenceFps) && o.referenceFps > 0) shutterReferenceFps = o.referenceFps;
      if (o.maxStreakPx !== undefined && Number.isFinite(o.maxStreakPx)) shutterMaxStreakPx = o.maxStreakPx;
      if (o.seedScale !== undefined && Number.isFinite(o.seedScale)) {
        candSeedScale = Math.max(0.25, Math.min(2, o.seedScale));
        seedScaleInput.value = String(candSeedScale);
      }
      if (o.depthBias !== undefined && Number.isFinite(o.depthBias)) {
        // The slider caps at 0.2 m; the API may go far beyond so a capture can
        // effectively disable the test for an occlusion A/B.
        candDepthBias = Math.max(0, Math.min(50, o.depthBias));
        depthBiasInput.value = String(Math.min(0.2, candDepthBias));
      }
      if (shutterRef === 'efficient' && currentExposureSeconds() > 0) ensureCandidate();
      if (shutterRefSelect) shutterRefSelect.value = shutterRef;
      refreshShutterLabels(); updateDiag();
      if (!playing) handle.drawOnce();
    },
    shutterState,
    benchShutter,
    passTimingInstalled: passTiming.installed,
    /** Present the frozen frame once without advancing the sim. */
    present: () => { handle.drawOnce(); },
    /**
     * Drive the SHARED clock by explicit fixed steps — the cadence test. The
     * step size is presentation cadence; the exposure is a fixed shutter
     * interval, so the two must not be conflated. Stops the rAF loop first.
     */
    driveSteps: (dtSec: number, count: number) => {
      if (!Number.isFinite(dtSec) || dtSec <= 0 || !Number.isFinite(count) || count <= 0) return;
      playing = false;
      handle.setLoopRunning(false);
      const n = Math.floor(count);
      for (let i = 0; i < n; i++) handle.step(dtSec);
    },
    captureInstructions: () => [
      '1. npm run dev and open /sdf-blood-compare.html (WebGPU required).',
      '2. Default is shape=Impact splash, FROZEN at the representative crown moment (event t).',
      '3. Switch shape=Current slug: the scenario is forced to burst and re-simulated to the SAME event t.',
      '4. filter applies to Current only and is disabled (labelled) in Impact splash; record state().',
      '5. Press Play/Pause (or leave frozen), then record __bloodCompare.state() beside the image.',
      '6. Screenshot the canvas; compare only shots at the same seed, event t, source grid and output size.',
      '7. SHUTTER: mode=Shutter, pick a scenario (bleed/trail/crossing/burst), reference=Sharp vs Sampled vs efficient,',
      '   exposure preset or angle with an explicit reference fps; the sampled oracle and the candidate rebuild on demand.',
      '8. The efficient candidate is a bounded velocity-streak resolve: watch seed texels/sweeps/conflicts in state().shutter.candidate.',
      '9. FLOW: shape=Current slug, then setFlow({curlOn, strength, scale, drift, softFade}) or the FLOW panel.',
      '   Set wipe=true, wipeAxis="flow" to straddle baseline (left) | flow (right) on the SAME frame and filter.',
      '   strength 0 isolates the soft fade; softFade 0 isolates the curl. state().flow records exactly what applied.',
      '10. DENSITY: setDensity({spread, count, size, gooRadius, gooThreshold, gooBlur}) or the DENSITY panel.',
      '    Set wipe=true, wipeAxis="density" to straddle baseline (left) | dense (right) on the SAME frame and filter.',
      '    The dense side carries BOTH the packed emission and the widened goo; curl composes on top when curlOn.',
      '    state().packing records the applied values and the shipped defaults they reset to.',
      'Visual acceptance is PENDING: not verified during the training window.',
    ],
  };
  (globalThis as unknown as { __bloodCompare?: typeof api }).__bloodCompare = api;

  // --- wiring ------------------------------------------------------------
  // ONE clock for both shapes. Playing steps the shared event time and either
  // poses the crown or re-simulates the Current slug to the exact same t, so
  // the two sides never drift apart.
  handle.setRenderCallback((dt) => { advanceEvent(dt); });
  handle.setDrawFn(() => { draw(); });
  attachOrbit(handle.canvas);
  applyCamera();
  scene.background = background;
  // Review default: the new Impact splash, frozen at the crown moment.
  setShape('splash');
  handle.setLoopRunning(false);
  handle.drawOnce();

  window.addEventListener('pagehide', () => {
    bloodView.dispose();
    gooLayer.dispose();
    if (sheetWatch !== null) { clearInterval(sheetWatch); sheetWatch = null; }
    splashLayer.dispose();
    rtA.dispose(); rtB.dispose();
    refAccum.dispose(); refScene.dispose();
    disposeCandidate();
    depthOnly.dispose();
    compMesh.geometry.dispose();
    (compMesh.material as THREE.Material).dispose();
    blitA.geometry.dispose(); blitB.geometry.dispose();
    (blitA.material as THREE.Material).dispose();
    (blitB.material as THREE.Material).dispose();
  }, { once: true });
}

bootstrap().catch((err) => {
  const errEl = document.getElementById('errors');
  if (errEl) errEl.textContent = `FAILED: ${errorMessage(err)}`;
  console.error('[blood-compare] unhandled', err);
});
