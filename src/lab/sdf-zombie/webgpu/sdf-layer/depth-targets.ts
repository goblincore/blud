// src/lab/sdf-zombie/webgpu/sdf-layer/depth-targets.ts
//
// Allocate cone, occluder, shell and depth targets and track body lists and temporal starts.

import type { MarchTargets } from './march-targets';
import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { uniform, texture, uv } from 'three/tsl';
import { TEMPORAL_START_DEFAULTS } from '../temporal-start';
import { createConeUniforms, createDepthPreUniforms } from '../zombie-gpu';
import { CONE_TILE_FINE, OCCLUDER_LAYER, KIT_OCCLUDER_LAYER } from './layers';

export function createDepthTargets(march: MarchTargets) {
  const { target } = march;
  // Accumulated colour+depth so far in this frame's front-to-back walk. A
  // pass cannot read the target it writes, so each body reads a blit of
  // the previous state. Same format as `target`; its alpha is the clip depth
  // the composite already consumes (1.0 = "nothing recorded here").
  const prev = new THREE.RenderTarget(1, 1, {
    depthBuffer: false,
    type: THREE.FloatType,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  });
  const prevUniforms = { enabled: uniform(0) };
  // TEMPORAL START source (plan 2026-09-10): the frame's final layer, copied
  // once at the end of every MARCHED frame, with the inverse VP that made
  // it; hold frames keep the last fresh copy. cfg.x ships 0 (never fetched,
  // no blit) until setTemporalStart turns it on.
  const lastTex = new THREE.RenderTarget(1, 1, {
    depthBuffer: false,
    type: THREE.FloatType,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  });
  const lastUniforms = {
    invVp: uniform(new THREE.Matrix4()),
    cfg: uniform(new THREE.Vector4(0, TEMPORAL_START_DEFAULTS.margin, TEMPORAL_START_DEFAULTS.slope, TEMPORAL_START_DEFAULTS.maxStart)),
  };
  // ADAPTIVE MARGIN state (temporal-start.ts temporalMarginForMotion). The
  // per-body world positions of the last FRESH frame; the margin measures
  // fresh-frame-to-fresh-frame translation, which covers half-rate holds
  // natively (their history spans two frame intervals and so does the
  // measurement). An explicit margin via setTemporalStart turns the
  // adaptation off for A/Bs.
  const temporalBodyPos = new Map<THREE.Object3D, THREE.Vector3>();
  const temporalPosScratch = new THREE.Vector3();
  const temporalAdaptiveMargin = true;
  const bodies = [] as THREE.Object3D[];
  const chunks = [] as THREE.Object3D[];
  const chunkPass = 'merged' as 'merged' | 'split' | 'skip';
  // The blit is an identity copy target -> prev in texture space: both are
  // render targets with the same orientation, so no flipY enters (the canvas
  // composite needs one; a target-to-target copy does not).
  const blitMat = new MeshBasicNodeMaterial();
  blitMat.colorNode = texture(target.texture, uv());
  blitMat.outputNode = texture(target.texture, uv()); // carry alpha (depth) verbatim
  blitMat.depthTest = false;
  blitMat.depthWrite = false;
  const blitQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), blitMat);
  blitQuad.frustumCulled = false;
  const blitScene = new THREE.Scene();
  blitScene.add(blitQuad);

  // Verified on screen: three's WebGPU backend hands a render target back
  // inverted relative to the canvas, so the composite reads it upside down
  // without this. It presented as a zombie standing on its head. Left as a
  // uniform rather than baked in, because "which way up does a render target
  // come back" is a backend property and not something to assume — flip it
  // from the console if a future three version changes its mind.

  // Two chained pre-pass levels: wide then narrow. Each holds the distance
  // every ray in its tile can safely skip.
  const coneOpts = {
    depthBuffer: true,
    type: THREE.FloatType,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  } as const;
  const coneCoarse = new THREE.RenderTarget(1, 1, coneOpts);
  const coneFine = new THREE.RenderTarget(1, 1, coneOpts);
  const coneUniforms = createConeUniforms();

  // The occluder target holds a DISTANCE per pixel, not a depth: the march
  // compares it against its own ray parameter t, and converting a depth back
  // into a distance in the shader would need the projection undone per pixel.
  //
  // Full SDF-layer resolution, because it is consumed per marched pixel. It is
  // cheap regardless — the hull is a few hundred low-poly spheres with no
  // shading.
  const occluder = new THREE.RenderTarget(1, 1, {
    depthBuffer: true,   // nearest hull surface must win where hulls overlap
    type: THREE.FloatType,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  });
  const occluderUniforms = { enabled: uniform(0) };
  // Pass 1c's two halves. The uniform the march reads is their OR; each half is
  // a camera layer, so turning one off drops its draws without a pipeline swap.
  const hullOccluderOn = false;
  const kitOccluderOn = false;

  // Outer-hull entry/exit. Same float-distance encoding as the occluder, and
  // the same "cleared to zero means nothing here" contract.
  const shellOpts = {
    type: THREE.FloatType,
    format: THREE.RedFormat,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthBuffer: true,
    generateMipmaps: false,
  } as const;
  const shellEntry = new THREE.RenderTarget(1, 1, { ...shellOpts });
  const shellExit = new THREE.RenderTarget(1, 1, { ...shellOpts });
  const shellUniforms = { enabled: uniform(0) };

  // Quarter-res depth prepass (close-up task 3). Same float-distance
  // encoding as the shell targets — .x is the coarse ray parameter, zero
  // means "no coarse ray touched anything in this block". The hardware
  // depth test resolves OVERLAPPING bodies' proxy boxes to the nearest
  // touch: each twin writes frag_depth from its own marched distance, so a
  // farther body's touch can never overwrite a nearer one's.
  const depthPre = new THREE.RenderTarget(1, 1, { ...shellOpts });
  const depthPreUniforms = createDepthPreUniforms();
  const clearColorScratch = new THREE.Color();
  /**
   * Pre-pass targets need an explicit first clear whenever they are
   * (re)allocated. The march materials bind the cone and occluder textures
   * UNCONDITIONALLY — the enable uniforms gate the fetch, not the binding —
   * so when a pre-pass is disabled its target is sampled without ever having
   * been rendered to. three then lazily initialises the texture inside the
   * SAME command encoder as the pass that samples it, and WebGPU rejects the
   * whole submit:
   *   "usage (TextureBinding|RenderAttachment) includes writable usage and
   *    another usage in the same synchronization scope"
   * — one dropped frame per lazy init, at boot and after every resize. An
   * explicit clear in its own pass, flagged on allocation, ends that.
   */
  const targetsNeedInit = true;
  const emptyScene = new THREE.Scene();
  const coneFov = 75;
  const coneHeight = 540;
  /**
   * Tile size of the second level, or 0 to run a single level.
   *
   * Tunable because the trade is sharp and not obvious: a narrower cone hands
   * the full march a longer proven-empty distance, but pre-pass cost grows as
   * 1/tile^2, so halving the tile quadruples what the level costs. Measured at
   * 10 bodies: tile 2 made the frame ~30% SLOWER than no second level at all.
   */
  const coneFineTile = CONE_TILE_FINE as number;

  return {
    blitMat, blitQuad, kitOccluderOn, hullOccluderOn, coneHeight, coneFov, chunkPass, prevUniforms,
    clearColorScratch, chunks, bodies, temporalBodyPos, temporalPosScratch, lastUniforms,
    temporalAdaptiveMargin, emptyScene, blitScene, depthPreUniforms, shellUniforms, occluderUniforms,
    coneUniforms, depthPre, coneFine, coneFineTile, coneCoarse, targetsNeedInit, shellExit, shellEntry,
    occluder, lastTex, prev,
    syncOccluderUniform() { occluderUniforms.enabled.value = this.hullOccluderOn || this.kitOccluderOn ? 1 : 0; },
    setOccluderLayers(layers: THREE.Layers) {
      layers.disableAll();
      if (this.hullOccluderOn) layers.enable(OCCLUDER_LAYER);
      if (this.kitOccluderOn) layers.enable(KIT_OCCLUDER_LAYER);
    },
    /** Cone footprint radius per unit distance for a tile of `px` pixels.
     *  `coneKFor(1)` is the ONE-PIXEL footprint the march's AA epsilon wants —
     *  it tracks the adaptive-resolution ladder for free, because coneHeight is
     *  the SDF pass height, not the window's. */
    coneKFor(px: number): number {
      return (px * Math.tan((this.coneFov * Math.PI) / 360)) / Math.max(1, this.coneHeight);
    },
  };
}

type DepthTargets = ReturnType<typeof createDepthTargets>;
