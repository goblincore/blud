// src/lab/sdf-zombie/webgpu/sdf-layer/history.ts
//
// Allocate temporal and checker history and invalidate it on discontinuities.

import type { SdfLayerOptions } from './contract';
import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';
import { TEMPORAL_ACCUM_DEFAULT_ALPHA } from '../temporal-accum';
import { ADAPTIVE_CHECKER } from '../adaptive-checker.wgsl';
import type { PrepareDetail } from '../selective-march';
import type { UpscaleStage } from '../upscale/upscale-stage';
import { setEdgeOutAll } from '../zombie-gpu';

export function createLayerHistory(options: SdfLayerOptions) {

  // ---- TEMPORAL ACCUMULATION (plan 2026-09-10-temporal-accumulation.md) -------
  // Output-sized FLESH history, ping-ponged by a texture copy rather than by
  // rebinding: the resolve's materials hold FIXED bindings (read accumPrev, write
  // accumNext) and one copy a frame moves next -> prev, the same true-copy pattern
  // the field ring uses. Rebinding a TextureNode's value would also work, but a
  // fixed pair cannot drift out of sync with what the shader thinks it is reading.
  const accumOpts = {
    type: THREE.FloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthBuffer: false,
  } as const;
  const accumPrev = new THREE.RenderTarget(1, 1, { ...accumOpts });
  const accumNext = new THREE.RenderTarget(1, 1, { ...accumOpts });
  const uAccumOn = uniform(0);
  const uAccumAlpha = uniform(TEMPORAL_ACCUM_DEFAULT_ALPHA);
  // v2 (MOTION-VECTORS-PLAN.md step 2): x object motion on (needs options.marchMotion), y depth-validity
  // tolerance in metres (0 = off), z neighbourhood clamp on. Defaults = v2 fully on when motion exists.
  // w: checker fresh-sample blend (0 -> 0.5 default; 1 = take the fresh sample outright).
  const uAccumCfg = uniform(new THREE.Vector4(options.marchMotion === true ? 1 : 0, 0.03, 1, 0.5));
  const uAccumNearFar = uniform(new THREE.Vector2(0.1, 200));
  const accumMotionFallback = new THREE.DataTexture(new Float32Array(4), 1, 1, THREE.RGBAFormat, THREE.FloatType);
  accumMotionFallback.needsUpdate = true;
  const ckMotionFallback = new THREE.DataTexture(new Float32Array(4), 1, 1, THREE.RGBAFormat, THREE.FloatType);
  ckMotionFallback.needsUpdate = true;
  // CHECKER RECONSTRUCTION (ACCUM-UPSCALE-STACK-PLAN.md step 1): history on the 2x-march grid (the grid
  // t16 consumes), ping-ponged by copy like accumPrev/accumNext. phase: x, y = the sub-pixel sampled this
  // frame, z = debug colours, w = seed.
  // Two attachments: [0] colour + clip depth (what t16 / the composite read), [1] 'ckEdge' the edge
  // distance history (TEMPORAL EDGE), written through ckMrt.
  const ckPrev = new THREE.RenderTarget(1, 1, { ...accumOpts, count: 2 });
  const ckNext = new THREE.RenderTarget(1, 1, { ...accumOpts, count: 2 });
  for (const t of [ckPrev, ckNext]) { t.textures[0]!.name = 'output'; t.textures[1]!.name = 'ckEdge'; }
  /** Temporal edge: x blend, y history clamp (quarter-scale px), z adaptive mode,
   *  w whether the opposite-phase refresh completed for this frame. */
  const uCkEdgeT = uniform(new THREE.Vector4(0.35, 0.75, ADAPTIVE_CHECKER, 0));
  const uCkPhase = uniform(new THREE.Vector4(0, 0, 0, 1));
  /** Edge-distance coverage (checker edge experiment 2026-09-23): x on, y the distance a texel with no
   *  near-miss report stands for (quarter-scale px; the march reports only below 16 footprints = 4 px),
   *  z footprint units -> quarter-scale px (the checker halves aaCfg.x to a quarter of a march texel),
   *  w the per-frame motion (half-grid px) below which a pixel keeps its history coverage instead. */
  const uCkEdge = uniform(new THREE.Vector4(0, 4, 0.25, 0.3));
  const edgeOn = false;
  const edgeLines = true;
  const checkerOn = false;
  const twoPhase = false;
  const prepareSelective = undefined as PrepareDetail | undefined;
  /** The upscale stage was built on the checker history (stacked), not on the march target. */
  const upscaleStacked = false;
  const checkerDebug = false;
  /** The fixed 2x2 cycle: every sub-position once per 4 frames. */
  const CHECKER_ORDER: ReadonlyArray<readonly [number, number]> = [[0, 0], [1, 0], [1, 1], [0, 1]];
  // The two cameras the reprojection needs: this frame's inverse (to unproject
  // the current depth) and the PREVIOUS frame's (to project into the history).
  const uAccumCurInvVp = uniform(new THREE.Matrix4());
  const uAccumPrevVp = uniform(new THREE.Matrix4());
  const _accumCurVp = new THREE.Matrix4();
  const accumOn = false;
  /** Frames accumulated since the last reset — the history length, and the index
   *  the jitter sequence is evaluated at. Both are what make an accumulated frame
   *  comparable at all: without them "frame k" is not a comparison point. */
  const accumFrames = 0;
  /** Bumped by every reset, so a stored hash knows which history it came from. */
  const accumEpoch = 0;
  /** Set when the history must NOT be blended on the next frame (a reset, a
   *  resize, a teleport): that frame takes the current sample at alpha = 1, which
   *  re-seeds the history without a clear pass. */
  const accumSeed = true;

  /** The neural upscale stage, or null (spec 2026-09-11). */
  const upscale = null as UpscaleStage | null;

  /** Capture jitter for supersampled training targets (P3), or null. */
  const marchJitter = null as [number, number] | null;

  /** 0 = the pre-2026-09-10 held row verbatim (bit-identical), 1 = reprojected.
   *  Ships OFF until the owner's look: at nf = 2 the held row IS the shipped
   *  look the owner accepted, so this cannot default on without re-deciding h/2
   *  as well. `?heldreproj=1` / `setHeldReproject(on)`. */
  const uHeldReproject = uniform(0);
  const heldReproject = false;

  return {
    accumEpoch, edgeLines, edgeOn, heldReproject, accumSeed, checkerDebug, CHECKER_ORDER, accumFrames,
    checkerOn, upscaleStacked, ckNext, prepareSelective, twoPhase, uCkEdgeT, uCkEdge, uCkPhase, ckPrev,
    ckMotionFallback, uAccumCfg, uAccumNearFar, accumMotionFallback, uAccumAlpha, uAccumPrevVp,
    uAccumCurInvVp, accumPrev, upscale, uHeldReproject, uAccumOn, accumNext, marchJitter, accumOn,
    /** The march writes near-miss distances only while the checker resolve is there to read them. */
    syncEdgeOut(): void {
      const on = this.accumOn && this.checkerOn && this.edgeOn;
      setEdgeOutAll(on);
      (uCkEdge.value as THREE.Vector4).x = on ? (this.edgeLines ? 1 : 2) : 0;
    },
    /** Reset the accumulation to a defined state. The epoch advances so a stored
     *  hash knows which history it came from, and the next frame re-seeds instead
     *  of blending — which is what makes frame 0 of an epoch independent of
     *  whatever the buffer happened to hold. Anything that moves the camera
     *  discontinuously or reallocates must call this rather than reproject garbage
     *  for the next N frames (see the frame-hash decision note). */
    resetAccum(): void {
      this.accumSeed = true;
      this.accumFrames = 0;
      this.accumEpoch++;
    },
  };
}

export type LayerHistory = ReturnType<typeof createLayerHistory>;
