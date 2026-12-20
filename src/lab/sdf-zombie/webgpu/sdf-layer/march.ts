// src/lab/sdf-zombie/webgpu/sdf-layer/march.ts
//
// Apply sample jitter, run body and chunk draws or compute, then save the temporal start.

import type { LayerResources } from './resources';
import type * as THREE from 'three/webgpu';
import { detailPhase } from '../selective-march';
import { accumJitter } from '../temporal-accum';
import { SDF_LAYER } from './layers';
import { setPassLabel } from '../gpu-pass-timing';
import { marchComputeBegin } from '../march-compute';
import { sortFrontToBack } from './frame-policy';

export function renderMarch(layer: LayerResources, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
  const { renderer, frame, history, march, depth, screens, seedPass } = layer;
  const { _curVp } = frame;
  const { CHECKER_ORDER, uCkEdgeT } = history;
  const { farTarget, withMarchMrt, marchMrt, target, refreshTarget, uCkSplit } = march;
  const { prevUniforms, prev, depthPreUniforms, lastTex, blitScene, lastUniforms } = depth;
  const { quadCam } = screens;

  // TEMPORAL ACCUMULATION JITTER (2026-09-10). A per-frame SUB-PIXEL frustum
  // offset, applied only around the march and cleared immediately after: this
  // is what makes the low-res march sample a different sub-position of every
  // output pixel each frame, i.e. what turns accumulation into reconstruction
  // rather than blur. Indexed by frames-since-epoch, so it is deterministic
  // AND advancing (see temporal-accum.ts — do NOT freeze it for recordings).
  const splitNow = history.accumOn && history.checkerOn && march.splitM > 0;
  // Near pass window: rays end at D (the far pass below marches D onward at half scale).
  depthPreUniforms.cfg.value.w = splitNow ? march.splitM : 0;
  let phase = history.accumOn && history.checkerOn && history.twoPhase ? history.accumFrames % 2 : -1;
  if (history.accumOn && history.checkerOn && history.prepareSelective) {
    history.prepareSelective(camera as THREE.PerspectiveCamera, target.width, target.height);
    const [sx, sy] = CHECKER_ORDER[history.accumFrames % 4]!;
    phase = detailPhase(history.twoPhase, history.accumFrames, sx, sy);
  }
  if (history.accumOn && history.checkerOn && !history.twoPhase && !history.prepareSelective) {
    // Fixed 2x2 cycle, in FULL-RES pixels: the march texel spans k = fullW / marchW of them and the
    // 2x-grid sub-pixel centres sit k/4 either side of its centre. setViewOffset shifts each
    // texel's sample by (+x right, +y down), the same convention the resolve's sub index uses.
    const [sx, sy] = CHECKER_ORDER[history.accumFrames % 4]!;
    const kx = frame.fullW / target.width, ky = frame.fullH / target.height;
    camera.setViewOffset(frame.fullW, frame.fullH, (sx ? 1 : -1) * kx / 4, (sy ? 1 : -1) * ky / 4, frame.fullW, frame.fullH);
  } else if (history.accumOn && !history.twoPhase && !history.prepareSelective) {
    const [jx, jy] = accumJitter(history.accumFrames);
    camera.setViewOffset(frame.fullW, frame.fullH, jx, jy, frame.fullW, frame.fullH);
  } else if (history.marchJitter) {
    // CAPTURE JITTER (neural upscale P3): one fixed sub-pixel offset for supersampled
    // training targets. Around the march only — cleared right after it, below.
    camera.setViewOffset(frame.fullW, frame.fullH, history.marchJitter[0], history.marchJitter[1], frame.fullW, frame.fullH);
  }

  // Pass 2 — the raymarched bodies alone, into the scaled target, each ray
  // starting from the distance the pre-pass proved empty. The clear leaves
  // alpha at 1.0, which is the "nothing here" sentinel the composite
  // discards on.
  camera.layers.set(SDF_LAYER);
  setPassLabel('sdf:march');
  // EARLY-Z SEED (spec D6): drawn only in the single-render branches below. The
  // per-body front-to-back branch (ships off) clears and re-renders per body, and
  // is left exactly as it is: ONE predicate decides both that branch and the seed.
  const perBodyGate = prevUniforms.enabled.value > 0.5 && depth.bodies.length > 0;
  // THE COMPUTE MARCH (?marchcompute; march-compute.ts): crowd types march in a compute pass here, with the
  // camera as jittered above, and draw a copy of the result in the render below. A no-op without the flag. Not
  // with the per-body gate (one render a body, each reading the last) nor with the march's extra attachments
  // (the copy writes colour and depth only).
  const endMarchCompute = perBodyGate || marchMrt ? () => {} : marchComputeBegin(renderer, camera, target.width, target.height, undefined, phase);
  setPassLabel('sdf:march');
  const seed = seedPass.begin(scene, perBodyGate);
  if (perBodyGate) {
    // Front-to-back per-body passes (perf round 2 task 5). Clear once,
    // then one pass per body nearest-first, each preceded by a blit of
    // the accumulated state into `prev` — the march's gate reads it and
    // discards fragments whose hull entry lies beyond the nearest hit
    // already recorded at that pixel. Chunks go last, all together,
    // gated by every body. The hardware depth test already resolved
    // these overlaps inside one pass; the gate only stops PAYING for
    // the fragments it would have thrown away, which is why parity is
    // expected to be exact.
    const ordered = sortFrontToBack(depth.bodies, camera.position);
    const wasVisible = new Map<THREE.Object3D, boolean>();
    for (const o of [...depth.bodies, ...depth.chunks]) { wasVisible.set(o, o.visible); o.visible = false; }
    renderer.setRenderTarget(target);
    renderer.clear();
    const prevAuto = renderer.autoClear;
    renderer.autoClear = false;
    const passes: THREE.Object3D[][] = [...ordered.map(o => [o]), depth.chunks];
    for (const group of passes) {
      if (group.length === 0) continue;
      setPassLabel('sdf:prev-blit');
      renderer.setRenderTarget(prev);
      void renderer.render(blitScene, quadCam);
      for (const o of group) o.visible = true;
      setPassLabel('sdf:march');
      renderer.setRenderTarget(target);
      withMarchMrt(() => renderer.render(scene, camera));
      for (const o of group) o.visible = false;
    }
    renderer.autoClear = prevAuto;
    for (const [o, v] of wasVisible) o.visible = v;
  } else if (depth.chunkPass !== 'merged' && depth.chunks.length > 0) {
    // Bodies first (clears), then the chunks on top with autoClear off.
    const wasVisible = new Map<THREE.Object3D, boolean>();
    for (const o of depth.chunks) { wasVisible.set(o, o.visible); o.visible = false; }
    renderer.setRenderTarget(target);
    withMarchMrt(() => renderer.render(scene, camera));
    if (depth.chunkPass === 'split') {
      for (const [o, v] of wasVisible) o.visible = v;
      for (const o of depth.bodies) { if (!wasVisible.has(o)) { wasVisible.set(o, o.visible); o.visible = false; } }
      // EARLY-Z SEED: the first render above already wrote it into this target's depth, and the
      // chunks-only render below does not clear. Left visible it would redraw a full-screen
      // quad for nothing (the chunks still depth-test against what the first render wrote).
      if (seed) seed.mesh.visible = false;
      setPassLabel('sdf:march-chunks');
      const prevAuto = renderer.autoClear;
      renderer.autoClear = false;
      withMarchMrt(() => renderer.render(scene, camera));
      renderer.autoClear = prevAuto;
    }
    for (const [o, v] of wasVisible) o.visible = v;
  } else {
    renderer.setRenderTarget(target);
    withMarchMrt(() => renderer.render(scene, camera));
  }
  if (seed) seed.mesh.visible = false;
  endMarchCompute();
  // DISTANCE SPLIT FAR PASS: real half-scale rays from D onward, UNJITTERED, into the checker-grid
  // target the resolve merges. Near bodies discard at their proxy (tMax < D), so this costs only the
  // far bodies' pixels.
  if (splitNow) {
    camera.clearViewOffset();
    setPassLabel('sdf:march-far');
    depthPreUniforms.cfg.value.w = -march.splitM;
    const farMask = camera.layers.mask;
    camera.layers.set(SDF_LAYER);
    renderer.setRenderTarget(farTarget);
    // Alpha 1 = the "nothing here" sentinel (clip depth), as the refine pass forces it: a cleared-0
    // alpha would read as a hit at depth 0 everywhere the far pass drew nothing.
    const farPrevAlpha = renderer.getClearAlpha();
    renderer.setClearAlpha(1);
    renderer.clear();
    renderer.setClearAlpha(farPrevAlpha);
    const farAuto = renderer.autoClear;
    renderer.autoClear = false;
    withMarchMrt(() => renderer.render(scene, camera));
    renderer.autoClear = farAuto;
    camera.layers.mask = farMask;
    depthPreUniforms.cfg.value.w = 0;
  } else if (refreshTarget && history.accumOn && history.checkerOn && !perBodyGate && !marchMrt) {
    // Keep the primary grid intact. Compute crowds only march cells crossing a depth
    // break. Other drawables render normally to preserve depth competition at those cells.
    const [sx, sy] = CHECKER_ORDER[history.accumFrames % 4]!;
    const dx = 1 - 2 * sx, dy = 1 - 2 * sy;
    camera.setViewOffset(frame.fullW, frame.fullH, dx * frame.fullW / (4 * target.width), dy * frame.fullH / (4 * target.height), frame.fullW, frame.fullH);
    const restoreRefresh = marchComputeBegin(renderer, camera, target.width, target.height, {
      primary: target.texture, dx, dy,
    });
    try {
      renderer.setRenderTarget(refreshTarget);
      setPassLabel('sdf:refresh');
      void renderer.render(scene, camera);
      (uCkEdgeT.value as THREE.Vector4).w = 1;
    } finally { restoreRefresh(); }
  }
  (uCkSplit.value as THREE.Vector4).set(splitNow ? 1 : 0, history.checkerDebug ? 1 : 0, 0, 0);
  // TEMPORAL START copy (plan 2026-09-10): the marched layer, final for
  // this frame, and the inverse of the VP that rendered it — paired here
  // so the fetch can never unproject with the wrong camera. Marched
  // frames only (inside !hold); off when the fetch is off.
  if ((lastUniforms.cfg.value as THREE.Vector4).x > 0.5) {
    setPassLabel('sdf:last-blit');
    renderer.setRenderTarget(lastTex);
    void renderer.render(blitScene, quadCam);
    (lastUniforms.invVp.value as THREE.Matrix4).copy(_curVp).invert();
  }
}
