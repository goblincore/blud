// src/lab/sdf-zombie/webgpu/post-processing/contract.ts
//
// Describe the post-processing controls, output sinks and optional shutter capture stage.

import type * as THREE from 'three/webgpu';
import type { Vec3 } from '../../types';
import type { Lens } from '../fisheye';
import type { SscsTerms } from '../post-sscs';
import type { VhsPreset, VhsTerms } from '../post-vhs';
import type { CameraArtefact, CameraLook, CameraTerms } from '../../camera-look';
import type { TongueFrame } from '../post-tongues';
import type { FireVolumeFrame } from '../fire-volume.wgsl';

/** Anything whose canvas-bound passes can be redirected — sdf and goo layers. */
export interface PostAaSink {
  setOutputTarget(t: THREE.RenderTarget | null): void;
}

/**
 * A stage that composites the freshly captured scene BEFORE the post chain
 * grades it (selective shutter blur, game integration 2026-09-17). It receives
 * the capture target (colour + its sampleable depth) and returns the target
 * the remaining chain should read, or null to leave the capture in place.
 * Running it here — not on the final display-encoded image — is what keeps the
 * accepted SSCS → FXAA → VHS → lens/blast-distortion ordering intact.
 */
export type PostAaCaptureStage = (capture: THREE.RenderTarget) => THREE.RenderTarget | null;

export interface PostAa {
  /**
   * The frame wrapper. With every effect off this is an EXACT pass-through
   * (the redirect is dropped and the chain draws to the canvas as it always
   * has) — the all-off A/B parity gate depends on it being the same code
   * path, not an equivalent one.
   */
  render(chain: () => void): void;
  /** Save the narrow forward draw inside render(), before the regular wide draw. */
  captureLensCenter(detailScale?: number): void;
  /** Reuse only a completed full draw at the current size. */
  presentRotation(map: THREE.Matrix4, guard?: boolean): boolean;
  /** Registers a layer whose output gets captured while any effect is on. */
  addSink(s: PostAaSink): void;
  /**
   * The capture target the chain draws into while redirected, with the
   * sampleable depth the capture stage and SSCS read. Exposed so a capture
   * stage can PREWARM its own targets/pipelines against the real texture at
   * boot instead of paying the allocation + compile on the first live frame
   * (the shutter layer's first-use stall, measured 2026-09-17). The object
   * identity is stable; refit() resizes it in place.
   */
  readonly captureTarget: THREE.RenderTarget;
  /**
   * PRE-POST CAPTURE STAGE. While set, the chain is always captured (the
   * redirect is forced even with every effect off) and this runs on the
   * capture before SSCS/FXAA/VHS. Null (the default) is the shipped chain.
   * This is the seam the shutter integration uses; it never re-renders the
   * scene and never samples the texture it is writing.
   */
  setCaptureStage(fn: PostAaCaptureStage | null): void;
  setFxaa(on: boolean): void;
  /** Exponential history blend, 0..POST_AA_SMEAR_MAX. */
  setSmear(v: number): void;
  /**
   * The VHS stage, default OFF. While on it runs AFTER FXAA (or as the entry
   * pass if FXAA is off) and REPLACES the smear pass — it owns temporal
   * blending, so the chain's effective smear is 0. The user's smear SETTING is
   * preserved, so setVhs(null) restores today's look exactly.
   */
  setVhs(preset: VhsPreset | null): void;
  /**
   * THE OLD CAMERA (camera-look.ts), default OFF. Runs after FXAA and before VHS: the camera takes the picture, the tape
   * records it. It has trails of its own, so smear is 0 while it is on, as under VHS. Takes what `?camera=` takes: a look, a list of artefacts, or null. Allocates nothing until first used.
   */
  setCameraLook(value: string | null): void;
  /** One artefact's strength, 0..1. */
  setCameraTerm(name: CameraArtefact, value: number): void;
  /** The camera whose turning leans the picture (skew) and whose jumps clear the trails. Handed over once. */
  setCameraView(camera: THREE.PerspectiveCamera): void;
  /** Applied to the terms as they are drawn, not as they are set (`?flashes=reduced`). */
  setCameraCalm(fn: (t: CameraTerms) => CameraTerms): void;
  /** The look last chosen by name; its terms may have been changed since. */
  readonly cameraLook: CameraLook | null;
  readonly cameraTerms: CameraTerms;
  /** A live term override, clamped to VHS_TERM_RANGES. */
  setVhsTerm(name: keyof VhsTerms, value: number): void;
  /**
   * FREEZE THE VHS TIME (deterministic demo recordings, 2026-09-10).
   *
   * VHS is the single most stateful stage in the chain, in two independent
   * ways, and both are hostile to a reproducible frame:
   *
   *   1. It OWNS temporal blending (post-vhs.ts: the motion gate reads the
   *      PREVIOUS frame's VHS input as `vhsPrevTex`, and smear is suppressed
   *      to 0 while it is on), so its output is a function of how many frames
   *      preceded it, not of the frame itself.
   *   2. Its `time` drives `floor(time * 60)`, `floor(time * 24)` and
   *      `floor(time * chromaBurstRate)` row-noise hashes, so those hashes
   *      change 60/24/rate times a second.
   *
   * The clock was already wall-clock ON PURPOSE (see the update site), and a
   * recorder was pinning it by overwriting `performance.now` in the page — a
   * blunt instrument that also freezes anything ELSE reading the clock. This
   * seam freezes exactly this uniform. It does NOT remove mechanism 1: VHS
   * keeps its history, so a VHS pass in the chain still makes the COMPOSITED
   * frame path-dependent. That is why the frame hash measures the march target
   * rather than the presented image; freezing the time is a prerequisite for
   * ever extending it, not a substitute.
   */
  setTimeFrozen(on: boolean, atSeconds?: number): void;
  /**
   * The SSCS stage (post-sscs.ts) — screen-space contact shadows occluded
   * against the capture's own depth. The forward game opts in with
   * ?sscs=on and supplies the march target as the flesh mask. Runs before
   * FXAA and stays unbound on the all-off path.
   */
  setSscs(on: boolean): void;
  /** Points the flesh mask at a texture (the legacy march target). */
  setSscsFleshTex(t: THREE.Texture): void;
  /** Per-frame matrices + flashlight feed — see the implementation note. */
  setSscsFrame(camera: THREE.PerspectiveCamera, lightPos: THREE.Vector3): void;
  /** The ADRENALINE screen-edge distortion at the final blit (post-adrenaline-edge.wgsl.ts): `amount` 0 off .. 1,
   *  `timeSec` drifts its ripple, `ripple` false (?flashes=reduced) keeps the warp static. */
  setAdrenalineEdge(amount: number, timeSec: number, ripple: boolean): void;
  /** The low-health RED BORDER over it (post-adrenaline-border.wgsl.ts; adrenaline.ts adrenalineBorderAt):
   *  `strength` 0 off .. 1 at the edge, `width` how far in it fades (fraction of screen height). */
  setAdrenalineBorder(strength: number, width: number): void;
  /** The lightning grade at the final blit: flash (the strike), grade (with its afterglow), punch, crush. */
  setFlashGrade(flash: number, grade: number, punch: number, crush: number): void;
  /** The final S-curve (post-contrast.wgsl.ts): strength 0 off .. 1, and optionally its display-space pivot. Returns k. */
  setContrast(k: number, pivot?: number): number;
  /** A live term override, clamped to SSCS_TERM_RANGES. */
  setSscsTerm(name: keyof SscsTerms, value: number): void;
  /** Whether the SSCS stage runs. */
  readonly sscs: boolean;
  /**
   * THE SCREEN-SPACE TONGUE PASS (flame-tongues task 2, post-tongues.ts),
   * default OFF. Runs FIRST of the post passes — right after the chain's
   * capture and BEFORE the shutter capture stage and the glow extract — so
   * tongues are both shutter-blurred and bloomed like everything else in
   * the frame. It shapes into its own target (it samples the capture's depth,
   * which cannot be a binding while the capture is the render target) and an
   * additive composite lands it in the capture; off never binds the material
   * and the all-off parity path stays exact.
   *
   * The per-frame feed is the whole state: stepPx (tonguePixelLength / taps,
   * host-computed at the body's depth), camera near/far/fovTan, the body
   * distance, the tuning record and the projected world-up in pixels.
   */
  setTongues(on: boolean, uniforms?: TongueFrame): void;
  /** Points the tongue pass at the march's burn-mask attachment (sdf-layer's
   *  `marchBurn`), exactly once at host boot — the sscsFleshTex discipline
   *  (a second texture() node over one texture would collapse into one
   *  binding a later .value write cannot split). Null restores the inert
   *  fallback. */
  setBurnMaskTexture(tex: THREE.Texture | null): void;
  /**
   * THE VOLUMETRIC FIRE + SMOKE PASS (burning-feedback round 2, task 4c),
   * default OFF. Same seam as the tongues: after the chain's capture and
   * BEFORE the shutter capture stage and the glow extract, so fire is both
   * shutter-blurred and bloomed like everything else. Four draws: a low-res
   * march (samples the capture's depth, writes its own target), a full-res
   * resolve with temporal reprojection, a composite (`scene * T + emission`)
   * into its own target, then a raw copy back into the capture. Off never
   * binds a material, so the all-off parity path stays exact.
   *
   * The per-frame record is the whole state (see FireVolumeFrame); the packed
   * capsule storage is fed separately by `setFireVolumeData` so the host can
   * reuse one Float32Array.
   */
  setFireVolume(on: boolean, frame?: FireVolumeFrame): void;
  /** Copy the packed capsules (packFireVolume's `data`) into the storage
   *  buffer's owned array and flag it for upload. */
  setFireVolumeData(buf: Float32Array): void;
  /**
   * THE GLOW STAGE (post-glow.ts), default OFF — the flame lab enables it
   * while its tuning's glowGain is above zero. Bright-pass + separable blur
   * off the working-space capture, added back into it BEFORE FXAA, so glow
   * is never added after display encoding (the colour-chain rule). Two quad
   * draws into one half-size pair; no chain stages are reordered and the
   * all-off parity path never binds either glow material.
   */
  setGlow(on: boolean, gain?: number, threshold?: number): void;
  /** The live SSCS terms (the defaults, until setSscsTerm overrides one). */
  readonly sscsTerms: SscsTerms;
  /**
   * Sharp-bilinear final upscale. Grows the canvas backing to the window and
   * filters texel borders in the blit; off restores the capped canvas and
   * the CSS nearest stretch (today's look).
   */
  setSharpUpscale(on: boolean): void;
  /** Console escape hatch for the canvas-boundary flip — see sdf-layer. */
  setBlitFlipY(on: boolean): void;
  /**
   * The fisheye. Both arguments are VERTICAL degrees: what the camera renders,
   * and what the middle of the screen should read as. A centre FOV that is not
   * narrower than the render FOV turns the lens off exactly (k = 0), and the
   * all-off parity path then still applies.
   */
  setLens(renderFovDeg: number, centerFovDeg: number): void;
  /** The lens resolved against the live content aspect. `k = 0` = off. */
  readonly lens: Lens;
  /**
   * BLAST REFRACTION — a bounded screen-space distortion folded into the final
   * blit, explicitly an EXPERIMENT (default OFF; the game page owns the
   * `?blastdistort=` decision and the A/B). `pushBlastDistort` records a blast
   * in a bounded (4) ring by its WORLD position and birth shell radius;
   * `setBlastDistortCamera` hands over the camera so every live band is
   * REPROJECTED each frame (a camera that moves during the ~0.55 s life keeps
   * the band on the blast); `stepBlastDistort` ages it on SIM time (never wall
   * time) so a frozen capture is deterministic. There is no per-blast pipeline
   * and no additional render target: four vec4 uniforms and one loop.
   *
   * The radius growth and the decay are computed in blast-refraction.ts, not
   * in the shader, which is what makes them testable and what keeps the band
   * sounding like a wave. The shader draws only the radial waveform.
   */
  setBlastDistort(on: boolean): void;
  /** Global strength multiplier for the experiment (default 1). */
  setBlastDistortStrength(v: number): void;
  /**
   * Record a blast at a WORLD position with the world radius its shell is born
   * at and the peak UV offset it would apply. Non-finite worlds, a
   * non-positive radius or a non-positive strength are dropped. Off-screen and
   * behind-camera blasts are dropped at projection time (the camera may not
   * exist yet when a blast is pushed).
   */
  pushBlastDistort(world: readonly [number, number, number], birthRadiusM: number, strength: number): void;
  /**
   * A burning body's heat band. Same four slots as the blast warp, but the
   * radius does not expand and the strength comes from burn, not from age.
   *
   * Entries live exactly ONE resolve: the feed re-pushes every frame while a
   * body burns (the light uniforms' discipline — per-frame state, aged by
   * nobody), render() consumes them against that frame's camera, and the
   * list returns to blasts-only for `stepBlastDistort` aging. While the warp
   * is off the entries sit in the bounded ring until the next resolve, so
   * enabling the warp mid-burn lights the band on the same frame. Bounded:
   * when a frame's pushes exceed the four unrolled slots together with the
   * live blasts, the STRONGEST sources survive (unlike the blast push, which
   * drops the oldest — "oldest" carries no meaning for a per-frame feed).
   */
  pushBurnDistort(world: Vec3, radiusM: number, strength: number): void;
  /**
   * The camera the live bands are reprojected against. Called once with the
   * page's persistent camera; without it the pass stays inert (a blast with no
   * camera cannot be placed on screen).
   */
  setBlastDistortCamera(camera: THREE.PerspectiveCamera): void;
  /**
   * `?blastfx=depth`: blast bands become spheres in the room, gated on the scene's depth
   * (postAaBlastWarp's THE SPHERE). Uniforms only, so it can be flipped on a live frame, and
   * no depth is read until a blast is live. Burn bands never take it.
   */
  setBlastDepth(on: boolean): void;
  readonly blastDepth: boolean;
  /** The depth view, capture only: 0 off, 1 the warp's linear depth as grey, 2 its displacement in red. */
  setBlastDepthView(mode: number): void;
  /** Age every live blast by the SIM tick's dt (not wall time). */
  stepBlastDistort(dt: number): void;
  /** How many blasts the bounded ring is currently holding (telemetry). */
  readonly blastDistortCount: number;
  /**
   * The RESOLVED slots the last blit actually pushed, one entry per live blast
   * (task-2 review seam). A blast can be live yet unresolved — behind the
   * camera, off-screen, or with the phase spent — and those two states project
   * very differently, so the raw `u`/`v`/`radiusUv`/`strength` values are what
   * a capture rig reads to prove the band is centred on the blast rather than
   * mirrored or drifting. `u`/`v`/`radiusUv` are null when dropped; `reason`
   * says why. Read-only, no allocation when nothing is live.
   */
  readonly blastDistortSlots: readonly {
    world: readonly [number, number, number];
    age: number;
    radiusScale: number;
    decay: number;
    u: number | null;
    v: number | null;
    radiusUv: number | null;
    strength: number;
    reason: 'ok' | 'behind' | 'offscreen' | 'spent';
  }[];
  readonly blastDistort: boolean;
  readonly blastDistortStrength: number;
  readonly fxaa: boolean;
  readonly smear: number;
  /** The active preset, or null while the VHS stage is off (the default). */
  readonly vhs: VhsPreset | null;
  /** The live term values (the preset's, until setVhsTerm overrides one). */
  readonly vhsTerms: VhsTerms;
  /** 0 while VHS or the old camera owns temporal blending, the user's smear setting otherwise. */
  readonly effectiveSmear: number;
  /** Whether the last blit read a display-encoded source (diagnostic). */
  readonly blitSrcIsDisplay: boolean;
  readonly sharpUpscale: boolean;
  /**
   * The capped internal size everything except the final blit runs at,
   * computed fresh from the window (pure — safe to read from any resize
   * listener regardless of registration order). lab-main sizes the SDF
   * layer from this so the low-res grid never follows a sharp-mode canvas.
   */
  readonly contentSize: { width: number; height: number };
  dispose(): void;
}
