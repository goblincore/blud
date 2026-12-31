// Wraps a shipped body/chunk view so it can be drawn EITHER through its own
// proxy-box march (unchanged) OR through a per-frame surface-nets hull whose
// fragments run the same march shader as a short band walk (spec §3, §5).
// Same interface as the inner view where the actor needs it, plus the
// renderer toggle and the three knobs. Zero changes to march.wgsl.ts: the
// hull material is createMarchMaterial with the `rays` override.
import * as THREE from 'three/webgpu';
import { cameraPosition, float, length, mul, normalize, positionWorld, sub, uniform, add } from 'three/tsl';
import { createMarchMaterial, marchBody, type MarchUniforms } from './zombie-gpu';
import type { CrowdRecords } from './crowd-records';
import { createSurfaceNetsCompute, type SurfaceNetsCompute, type HullExtractStats } from './surface-nets-compute';

export type HullRenderer = 'march' | 'hull';
/** capMul: far bound = hull point + capMul*band along the ray. 2 (the spec) cuts
 *  GRAZING rays — a limb pointing at the camera needs band/sin(theta) of travel —
 *  and reads as a missing forearm (owner screenshot 2026-09-02). 6 is cheap: the
 *  walk still converges in a few steps, the cap only stops true misses. */
export interface HullKnobs { cell: number; band: number; steps: number; capMul: number }
/** steps 8, not the spec's 4: smooth-min blend zones under-report distance
 *  (gradient ~0.55) and the wound zone steps at 0.6*d by design, so a 4-step
 *  walk from +band leaves gaps at neck/shoulder/wrist and beside craters.
 *  8 closes them at 2 cm band; 12 is indistinguishable (2026-09-02 notes). */
// steps 16 (owner, own tab, 2026-09-02: "have to bump steps to 16 to make it
// clean such that I don't notice"); hits still break in 2-3 evals, so the budget
// is paid only by grazing and blend-zone pixels.
export const DEFAULT_HULL_KNOBS: HullKnobs = { cell: 0.02, band: 0.02, steps: 16, capMul: 6 };

/** The subset of ZombieGpuView / ChunkGpuView the wrapper relies on. */
export interface HullInnerView {
  object: THREE.Object3D;
  uniforms: MarchUniforms;
  dataTexture: THREE.Texture;
  volumeTexture: THREE.Texture;
  /** Crowd stage a: the inner view's record buffer + base-slot config. The
   *  hull marches the SAME body as the inner view, so it must read the inner
   *  view's record, not own a zero-filled fallback. */
  records: CrowdRecords;
  instCfg: ReturnType<typeof uniform>;
  dispose(): void;
  update?(...args: never[]): void;
  setWounds?(...args: never[]): void;
}

export interface HullRefineDeps {
  renderer: THREE.WebGPURenderer;
  makeCompute?: (inner: HullInnerView) => SurfaceNetsCompute;
  makeMaterial?: (inner: HullInnerView, hullMarchCfg: ReturnType<typeof uniform>, cap: ReturnType<typeof uniform>) => THREE.Material;
}

export interface HullRefineView<Inner extends HullInnerView = HullInnerView> {
  inner: Inner;
  hullObject: THREE.Mesh;
  hullMarchCfg: { value: THREE.Vector3 };
  readonly renderer: HullRenderer;
  setRenderer(r: HullRenderer): void;
  knobs(): HullKnobs;
  setKnobs(k: Partial<HullKnobs>): void;
  /** Delegates to inner.update, then (hull on, autoExtract on) extracts. */
  update(...args: Parameters<NonNullable<Inner['update']>>): void;
  /** Extract now from whatever the inner view has uploaded. Owners that
   *  upload MORE after update (the actor: wounds, head rotation — see
   *  game-actor.ts step order) set autoExtract=false and call this once
   *  per frame after their whole step, or the hull carries last frame's
   *  craters and disagrees with the field on every fast-moving part. */
  extract(): void;
  autoExtract: boolean;
  setWounds(...args: Parameters<NonNullable<Inner['setWounds']>>): void;
  lastExtract(): HullExtractStats | null;
  compute: SurfaceNetsCompute;
  dispose(): void;
}

function defaultMaterial(inner: HullInnerView, hullMarchCfg: ReturnType<typeof uniform>, cap: ReturnType<typeof uniform>) {
  const rayDir = normalize(sub(positionWorld, cameraPosition));
  const hullT = length(sub(positionWorld, cameraPosition));
  // tMaxBox = length(worldPos - camPos) inside marchBody, so a point pushed
  // 2*band down the ray bounds the walk to the band (spec §5).
  const farPoint = add(positionWorld, mul(rayDir, cap as never));
  return createMarchMaterial(
    inner.dataTexture, inner.volumeTexture, inner.uniforms, marchBody,
    undefined, undefined, undefined, undefined, undefined, undefined,
    { worldPos: farPoint, startT: hullT, marchCfg: hullMarchCfg, side: THREE.FrontSide },
    undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined,
    { inst: inner.records.node, instCfg: inner.instCfg },
  );
}

export function wrapHullRefine<Inner extends HullInnerView>(
  inner: Inner, deps: HullRefineDeps,
): HullRefineView<Inner> {
  const knobs: HullKnobs = { ...DEFAULT_HULL_KNOBS };
  const src = inner.uniforms.marchCfg.value;
  // y = step multiplier. PLAIN sphere tracing (1.0), NOT the inner view's
  // value: the lab default is 0.6, and a 4-step walk from +band at 0.6 stops
  // 0.4^4 * band = 1.28 mm short of a 1.2 mm hit epsilon — every hull
  // fragment missed and discarded (dispatch task 5, 2026-09-02). The game
  // page runs 1.0 for the same reason (GAME_OMEGA, perf r2 task 2).
  const hullMarchCfg = uniform(new THREE.Vector3(knobs.steps, 1.0, src.z));
  const uCap = uniform(knobs.band * knobs.capMul);
  const compute = (deps.makeCompute ?? ((i) => createSurfaceNetsCompute({
    data: i.dataTexture, volume: i.volumeTexture, uniforms: i.uniforms, records: i.records, instCfg: i.instCfg,
  })))(inner);
  const material = (deps.makeMaterial ?? defaultMaterial)(inner, hullMarchCfg, uCap);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', compute.soupAttribute);
  geometry.setIndirect(compute.indirect);
  const hull = new THREE.Mesh(geometry, material);
  hull.frustumCulled = false;
  hull.visible = false;
  hull.layers.mask = inner.object.layers.mask;

  let renderer: HullRenderer = 'march';
  let last: HullExtractStats | null = null;
  const centre = new THREE.Vector3();
  // Group distortion factor for the block-live test (spec §4). packBody
  // stores it per group; the zombie's max is 1.0 (isotropic capsules). A
  // page rendering another cast sets it through setKnobs({ distort }).
  let distort = 1.0;

  function extractNow() {
    centre.copy(inner.object.position);
    hull.position.copy(centre);
    last = compute.extract(deps.renderer, centre, inner.uniforms.bodyHalf.value, centre,
      knobs.cell, knobs.band, distort);
  }

  return {
    inner,
    hullObject: hull,
    hullMarchCfg,
    get renderer() { return renderer; },
    setRenderer(r) {
      renderer = r;
      inner.object.visible = r === 'march';
      hull.visible = r === 'hull';
    },
    knobs() { return { ...knobs }; },
    setKnobs(k) {
      Object.assign(knobs, k);
      hullMarchCfg.value.x = knobs.steps;
      uCap.value = knobs.band * knobs.capMul;
      if ('distort' in k) distort = (k as { distort: number }).distort;
    },
    autoExtract: true,
    update(...args) {
      inner.update?.(...(args as never[]));
      if (renderer === 'hull' && this.autoExtract) extractNow();
    },
    extract() { if (renderer === 'hull') extractNow(); },
    setWounds(...args) { inner.setWounds?.(...(args as never[])); },
    lastExtract() { return last; },
    compute,
    dispose() { compute.dispose(); geometry.dispose(); (material as THREE.Material).dispose(); inner.dispose(); },
  };
}
