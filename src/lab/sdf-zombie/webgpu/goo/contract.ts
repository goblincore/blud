// src/lab/sdf-zombie/webgpu/goo/contract.ts
//
// Define the light inputs, particle selection, render controls and diagnostics shared by the game and labs.

import type * as THREE from 'three/webgpu';
import type { uniform } from 'three/tsl';
import type { BloodSim, Droplet } from '../../blood-sim';

/** Uniform nodes the goo shares with the march, so one re-tune moves both. */
export interface GooLightRig {
  lightDir: ReturnType<typeof uniform>;
  keyColor: ReturnType<typeof uniform>;
  lightCfg: ReturnType<typeof uniform>;
}

// The factory starts on original reconstruction. The game selects smooth during setup.
export type GooReconstruction = 'original' | 'smooth';

/**
 * SELECTION SEAM (shutter game integration, 2026-09-17).
 *
 * A per-sync partition of the density input. `droplet(d)` decides which sim
 * droplets are posed; `splats`/`extras` gate the floor pools and the
 * connection blobs independently (they have no droplet of their own to test).
 * `null` (the shipped default) poses everything in one pass — bit-identical.
 *
 * The shutter layer syncs the goo layer TWICE per frame: once with the
 * sharp-remainder selection (pools, guts, leftover drops) and once with the
 * selected airborne partition, so airborne blood is shaded into its own
 * premultiplied layer exactly once and static blood stays sharp. This is the
 * same moving/static split the lab's quality oracle performs, but without
 * copying the sim into scratch arrays.
 */
export interface GooSelection {
  droplet(d: Droplet): boolean;
  splats: boolean;
  extras: boolean;
}

/**
 * One extra density quad — candidate-only geometry (blood connections) fed
 * into the SAME density pass as droplets and splats, so it is shaded by the
 * same wet surface pass rather than a second, flat material.
 *
 * `halfW`/`halfH` are world half-extents BEFORE the scene-camera billboard,
 * matching the droplets' `size * sizeScale * quadScale / 2` convention.
 * `roll` is the screen-space rotation applied after the billboard.
 */
export interface GooDensityBlob {
  x: number; y: number; z: number;
  halfW: number; halfH: number;
  roll: number;
  /** Density multiplier (splatDensityWeight's slot). Default 1. */
  weight?: number;
  /** Gut mask (organs r3). Default 0 (blood). */
  gut?: number;
}

/** Density-target resolution, reported independently of the output size so a
 *  comparison can name the actual reconstruction grid, the march/source grid
 *  and the composite destination separately. */
export interface GooDensityDiagnostics {
  densityWidth: number;
  densityHeight: number;
  /** The march/SDF grid handed to setSize() (game: 400x300). */
  sourceWidth: number;
  sourceHeight: number;
  /** The actual composite destination (game/canvas: 800x600). */
  outputWidth: number;
  outputHeight: number;
  densityScale: number;
  /** densityWidth / sourceWidth — density texels per SOURCE pixel. */
  texelsPerSourcePixelX: number;
  texelsPerSourcePixelY: number;
  /** densityWidth / outputWidth — density texels per OUTPUT pixel, the
   *  footprint the smooth coverage feather is scaled by. */
  texelsPerOutputPixelX: number;
  texelsPerOutputPixelY: number;
  /** True while 'smooth' is selected: the density-resolution perf seam is not
   *  combined with the candidate, so the composite always runs full-res. */
  smoothForcesFullResComposite: boolean;
}

export interface GooLayer {
  /**
   * The frame: density pass, then the separable blur (unless blurPx is 0),
   * then the caller's middle (the whole sdf/cone/occluder/composite flow —
   * see how lab-main installs this over sdfLayer.render), then the surface
   * pass composited onto the canvas.
   */
  render(camera: THREE.PerspectiveCamera, between: () => void): void;
  /**
   * REFERENCE-ONLY (selective shutter blur, task 1): run the density + blur
   * passes, then composite the reconstructed goo surface into `target` as
   * WORKING-LINEAR PREMULTIPLIED colour+coverage, summed with One/One
   * blending. No scene is drawn and `between` is never invoked. The caller
   * owns the target's DEPTH: pre-load the frozen scene depth with colour
   * writes off, because the layer depth-tests but never depth-writes.
   *
   * Used by blood-compare-main's sampled shutter reference to shade N
   * exposure samples SEPARATELY (never accumulating density across times) and
   * divide once. Returns false when the surface pass is gated off, matching
   * render()'s diagnostic-only gate.
   */
  renderLayer(camera: THREE.PerspectiveCamera, target: THREE.RenderTarget): boolean;
  /**
   * PIPELINE WARM-UP: compileAsync every goo scene graph once at boot so the
   * first gout does not compile pipelines mid-firefight. Await-and-forget.
   */
  precompile(camera: THREE.PerspectiveCamera): Promise<void>;
  /**
   * Redirects the surface composite (normally canvas-bound) into this
   * target; null restores the canvas. post-aa captures the frame this way.
   * The target MUST carry a depth buffer — the surface depth-tests against
   * what the sdf composite left behind.
   */
  setOutputTarget(t: THREE.RenderTarget | null): void;
  /** Re-pose the density quads from sim state; call once per frame, before render. */
  sync(sim: BloodSim, camera: THREE.Camera): void;
  /** Density target = densityScale * the SDF layer's size. */
  setSize(sdfWidth: number, sdfHeight: number): void;
  /** Whether the density target comes back inverted relative to the canvas. */
  setFlipY(on: boolean): void;
  setThreshold(v: number): void;
  setEdge(v: number): void;
  /** Gaussian sigma in density-target pixels; 0 bypasses the blur passes. */
  setBlurPx(v: number): void;
  /** World-size multiplier per particle (GOO_TUNING.sizeScale). Bigger blobs
   *  overlap more, which turns beads into ropes and sheets.
   *  A scale of 0.15 breaks trails into disconnected beads,
   *  0.22 gives thin connected strands, 0.4 reads as thick hose-water ropes. */
  setSizeScale(v: number): void;
  /** Beer-Lambert thickness strength — 0 flattens the body to a single
   *  colour; NOT the pre-viscosity look, since the base colour literal
   *  changed in the same commit that added this. */
  setAbsorb(v: number): void;
  /** Specular strength (the wet glint). */
  setSpec(v: number): void;
  /** Specular exponent — low is a broad sheen, high is a pinpoint. */
  setGloss(v: number): void;
  /** Fresnel rim strength. */
  setRim(v: number): void;
  /** Velocity-stretch cap (GOO_TUNING.stretchMax). 0 = round blobs. */
  setStretch(v: number): void;
  /** Deep-red floor so blood never reads black. 0 = off. */
  setShadowRed(v: number): void;
  /** true = world-oriented surface normals reconstructed from depth;
   *  false = the original screen-space density-gradient normals. */
  setSurfaceNormals(on: boolean): void;
  /**
   * CANDIDATE (blood-surface comparison): 'original' is the shipped
   * floored-nearest surface and is the default; 'smooth' switches the surface
   * composite (both modes) to the continuous reconstruction with antialiased
   * silhouette coverage. Only the material the composite draws with changes —
   * the density and blur passes, every tuning uniform and the whole simulation
   * are shared. Smooth forces the full-resolution composite (see
   * GooDensityDiagnostics.smoothForcesFullResComposite).
   */
  setReconstruction(m: GooReconstruction): void;
  readonly reconstruction: GooReconstruction;
  /**
   * CANDIDATE (blood connections): extra density quads posed by the next
   * sync(), sharing the same particle cap as droplets and splats. Empty by
   * default — the shipped frame is bit-identical with no blobs set.
   */
  setExtraBlobs(blobs: readonly GooDensityBlob[]): void;
  /**
   * SELECTION SEAM — see GooSelection. Applied by the NEXT sync(); null
   * restores the shipped one-pass pose. Does not touch any tuning.
   */
  setSelection(sel: GooSelection | null): void;
  /**
   * PER-STREAM FUSION (blood-per-stream spike). OFF (the shipped one-field
   * path, bit-identical) by default. ON adds one per-stream density pass, its
   * blur chain and a combine pass whose field is the dominant source's own
   * density — droplets of one spray fuse with each other, droplets of
   * different sprays never sum into a shared shape.
   *
   * The game never calls this; it exists for the comparison lab.
   */
  setPerStream(on: boolean): void;
  readonly perStream: boolean;
  /**
   * Optional launch fuse ramp for the per-stream path: a droplet's stream
   * density is scaled from 0.35 at age 0 to 1 at `sec` (smoothstep), so a
   * packed launch pulse ramps in over its first frames instead of saturating
   * the absorption range. 0 (default) = off, weight exactly 1.
   */
  setStreamRamp(sec: number): void;
  readonly streamRamp: number;
  /**
   * LAB DIAGNOSTIC ONLY: draw the combine's raw per-stream channels straight
   * to the canvas (R = stream 0, G = stream 1, B = shared). Used to prove the
   * partition is real in a capture. Inert unless setPerStream(true).
   */
  setStreamDebug(on: boolean): void;
  readonly streamDebug: boolean;
  /** Exact-work A/B: upload only the instances the next draw consumes. */
  setUploadOptimization(on: boolean): void;
  /**
   * PIPELINE WARM-UP for the reference layer materials
   * (renderLayer's makeLayerMat graphs). Compiles them off the capture path so
   * the first shutter frame does not hitch on a mid-firefight compile.
   * With `target` (the target renderLayer draws into) each material is DRAWN into it once instead: compileAsync
   * builds against a fresh render context with default attachments (the output colour space), not the layer
   * target's, so its pipelines never matched renderLayer's and the first blood frame built its own. The layer target
   * is cleared by every capture before renderLayer, so the warm draw leaves nothing. Not from inside post-aa's
   * render callback (shutter-blur warmResolveDraw).
   */
  precompileLayer(target?: THREE.RenderTarget): Promise<void>;
  /** How many extra blobs the last setExtraBlobs accepted (capped). */
  readonly extraBlobCount: number;
  /** Density-target resolution, independent of the canvas/output size. */
  readonly densityDiagnostics: GooDensityDiagnostics;
  /**
   * ITEM 1 (close-up task 4): run the surface shading at DENSITY resolution
   * into an intermediate target, then composite it with a cheap upsample.
   * Every input the surface pass reads is at densityScale × the SDF scale
   * (nearest-texel: four canvas pixels already repeat one texel), so the
   * per-canvas-pixel shading pays 5 texture loads + Beer-Lambert + spec/rim
   * to shade what is informationally a half-res field. Default OFF = the
   * exact shipped full-resolution composite.
   */
  setSurfaceAtDensityRes(on: boolean): void;
  readonly surfaceAtDensityRes: boolean;
  /**
   * ITEM 2a: skip density quads whose projected blob radius is under this
   * many density texels (projectedTexelRadius). They cannot fuse into the
   * surface — additive blending means every skipped fragment was pure
   * overdraw. 0 = off (the shipped state).
   */
  setMinTexelRadius(v: number): void;
  readonly minTexelRadius: number;
  /**
   * ITEM 2b: at the maxParticles cap, fill the density instancer by
   * PROJECTED AREA (largest first, splats and droplets in one pool) instead
   * of droplet-then-splat insertion order. Off = the shipped fill order.
   */
  setAreaPriority(on: boolean): void;
  readonly areaPriority: boolean;
  /**
   * ITEM 3: fade the DENSITY contribution of the oldest `v` splat ranks
   * (splatDensityWeight). 0 = off (the shipped state: every splat full
   * weight forever). The billboard splats never fade.
   */
  setSplatFadeTail(v: number): void;
  readonly splatFadeTail: number;
  /**
   * DIAGNOSTIC ONLY (Phase-0 attribution, never a ship lever): skip
   * individual passes of the chain so a bench can time them apart. All-true
   * by default; anything else produces a WRONG FRAME on purpose.
   */
  setPassGate(g: { density?: boolean; blur?: boolean; surface?: boolean }): void;
  readonly passGate: { density: boolean; blur: boolean; surface: boolean };
  /**
   * PERF LEVER (2026-09-07 pass attribution): density target size as a
   * fraction of the SDF layer's, overriding GOO_TUNING.densityScale at
   * runtime. The density pass is FILL-BOUND — up to a thousand large
   * additive quads into the target — so its cost scales with this squared.
   * Reallocates the targets on change (same first-clear discipline as
   * setSize). Lower is blurrier by construction; the surface pass already
   * upsamples nearest.
   */
  setDensityScale(v: number): void;
  readonly densityScale: number;
  /**
   * PERF LEVER: cap on density quads posed per frame, under
   * GOO_TUNING.maxParticles. With areaPriority on the largest survive;
   * otherwise insertion order (droplets, then splats).
   */
  setParticleCap(n: number): void;
  readonly particleCap: number;
  /** 'overlay' (default) composites the goo over the finished frame with no
   * depth involvement. 'depth' restores the original reconstructed-depth
   * interleaving — kept as the escape hatch if the overlay reads wrong
   * against walls in play.
   */
  setMode(m: 'overlay' | 'depth'): void;
  readonly mode: 'overlay' | 'depth';
  readonly sizeScale: number;
  /** Mirror of the march's legacy-gamma flag — keep both on one switch. */
  setLegacyGamma(on: boolean): void;
  readonly threshold: number;
  readonly edge: number;
  readonly blurPx: number;
  readonly absorb: number;
  readonly spec: number;
  readonly gloss: number;
  readonly rim: number;
  readonly stretch: number;
  readonly shadowRed: number;
  readonly surfaceNormals: boolean;
  readonly targetSize: { width: number; height: number };
  /** DIAGNOSTIC: how many density quads the last sync() posed. 0 while blood
   *  is on screen means the mist/size cutoff rejected everything. */
  /** DIAGNOSTIC: the density targets, for console/headless readback. Reading
   *  these is how you tell "the field is empty" apart from "the field is full
   *  and the surface is not drawing it" — the two look identical on screen. */
  readonly debugTargets: { density: THREE.RenderTarget; blurred: THREE.RenderTarget };
  readonly liveCount: number;
  /** DIAGNOSTIC: how many times sync() has been called. STAYS 0 if the host
   *  page never wired it — the failure that hid this layer entirely on the
   *  game page, and which no amount of tuning could have revealed. */
  readonly syncCalls: number;
  dispose(): void;
}
