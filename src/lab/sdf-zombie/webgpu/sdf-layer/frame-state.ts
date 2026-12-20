// src/lab/sdf-zombie/webgpu/sdf-layer/frame-state.ts
//
// Keep field cadence, held camera transforms, frame size and output destination.

import type { SdfLayerOptions, FieldStyle } from './contract';
import { DEFAULT_SDF_SCALE } from './layers';
import { uniform } from 'three/tsl';
import * as THREE from 'three/webgpu';

export function createFrameState(options: SdfLayerOptions) {
  const refineOn = options.refine === true;
  const marchNormals = options.marchNormals === true || refineOn;
  // Flame tongues (flame-tongues task 2): the fourth attachment is OPT-IN and
  // independent of the normals pair — the flame lab runs the burn mask alone.
  const marchBurnOn = options.marchBurn === true;
  const marchMotionOn = options.marchMotion === true;
  const scale = DEFAULT_SDF_SCALE;
  const fullW = 1;
  const fullH = 1;

  // ---- interlaced field state ---------------------------------------------
  //
  // Alternative to half-rate, not additive: half-rate holds the whole marched
  // frame and reprojects it, which desyncs from the full-rate skeleton meshes
  // under camera motion. Fields march half the SCANLINES every frame at the
  // CURRENT camera, so that error class does not exist.
  //
  // THE SAVING IS THE HALF-HEIGHT TARGET, NOT A DISCARD. GPUs shade in 2x2
  // quads, so discarding alternate rows in a full-res pass still executes
  // every quad. resize() halves EVERY screen-space target in the layer (march,
  // shell, cone, occluder, depth-pre) so the pre-passes stay aligned with the
  // march; only the composite interleaves back to full height.
  /**
   * WHAT gets interlaced.
   *
   *   'off'   — no fielding.
   *   'sdf'   — the MARCHED FLESH only. Half-height march target, woven in the
   *             composite. Cheapest and the original cut, but the skeleton
   *             meshes, kit, prop and viewmodel stay full-rate, so held rows
   *             show one-frame-stale flesh against current bone — the owner's
   *             "weird rendering artifact".
   *   'frame' — the WHOLE assembled picture. Polys, march and composite all
   *             land in a half-height buffer and one pass weaves the result.
   *             Nothing on screen is at a different cadence from anything
   *             else, so that artifact cannot occur; the cost is that the
   *             viewmodel combs too.
   *
   * A third option — flesh AND the skeleton meshes, leaving the level and
   * viewmodel full-rate — is deliberately NOT here. It needs those meshes to
   * render into the SDF layer's buffer, whose ALPHA IS the depth encoding the
   * composite reads (alpha >= 1 means discarded, and alpha feeds depthNode).
   * Ordinary mesh materials do not write that, so it is a second material
   * path, not a flag.
   */
  const fieldStyle = 'off' as FieldStyle;
  const fieldMode = false;              // fieldStyle !== 'off'
  const uFieldMode = uniform(0);      // 'frame': the whole-picture interleave
  const uCompositeField = uniform(0); // 'sdf': the flesh-only weave
  const uFieldParity = uniform(0);
  const uFieldComb = uniform(1);
  /** The interlaced field divisor: 2 = the shipped half-height field. Clamped in
   *  the shader as well, so a zero here degrades to no-interlace rather than to a
   *  division by zero in the composite. */
  const uFieldCount = uniform(2);
  /** The live divisor. `FIELD_COUNT`-equivalent default is 2 — the shipped
   *  half-height field, so an untouched page is bit-identical. */
  const fieldCount = 2;
  const uOutHeight = uniform(1);
  // Shared with the composite: both convert texCoord->st the same way, so
  // the interleave cannot pick rows in a different orientation.
  const uFlipY = uniform(1);

  // ---- half-rate state (C2) ------------------------------------------------
  const halfRate = false;
  const halfRateMode = 1;
  const frameIndex = 0;
  /** Fresh overrides parity: first frame, every (re)allocation, every enable. */
  const forceFreshFrame = true;
  /** view-projection of the camera the held march was rendered with. */
  const heldVp = new THREE.Matrix4();
  const heldVpInv = new THREE.Matrix4();
  const _view = new THREE.Matrix4();
  const _curVp = new THREE.Matrix4();
  // holdMode: 0 fresh/classic, 1 raw hold, 2 reprojected hold (see WGSL).
  const uHoldMode = uniform(0);
  const uHeldInv = uniform(new THREE.Matrix4());
  const uCurVp = uniform(new THREE.Matrix4());
  // HELD-ROW REPROJECTION (2026-09-10, fields only). One inverse view-projection
  // PER RING SLOT: slot 0 is the field marched one frame ago, slot 1 two, slot 2
  // three, so a held row's stale sample can be reprojected through the camera
  // that actually wrote it. uHeldInv above is the half-rate C2 path's single held
  // camera and stays what it was — fields and half-rate are mutually exclusive.
  // Rotated in lockstep with the textures (see RING ROTATION): push order is
  // slot1 <- slot0, slot2 <- slot1, slot0 <- this frame, the same order the
  // textures are copied in.
  const uHeldInv1 = uniform(new THREE.Matrix4());
  const uHeldInv2 = uniform(new THREE.Matrix4());
  /** Scratch for the ring rotation's current view-projection (jittered). */
  const _ringVp = new THREE.Matrix4();
  /**
   * Where the canvas-bound passes draw — null is the canvas. See
   * setOutputTarget; one member rather than a render() argument because the
   * redirect is a session-long wiring decision (post-aa toggles), not a
   * per-call choice.
   */
  const outputTarget = null as THREE.RenderTarget | null;

  return {
    uFieldMode, _ringVp, heldVpInv, heldVp, halfRateMode, halfRate, frameIndex, fieldMode, _curVp,
    _view, forceFreshFrame, fieldCount, fullH, scale, fullW, uHeldInv2, uHeldInv1, uCompositeField,
    uCurVp, uHeldInv, uHoldMode, fieldStyle, outputTarget, uFieldCount, uOutHeight, uFieldComb,
    uFieldParity, refineOn, uFlipY, marchMotionOn, marchBurnOn, marchNormals,
  };
}

export type FrameState = ReturnType<typeof createFrameState>;
