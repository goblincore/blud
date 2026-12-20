// src/lab/sdf-zombie/webgpu/sdf-layer/render.ts
//
// Order a frame from camera and target preparation through opaque geometry, march, resolve and composite.

import type { LayerResources } from './resources';
import type * as THREE from 'three/webgpu';
import { tickMotionFrame } from '../zombie-gpu';
import { fieldParity } from '../field-render';
import { isHoldFrame } from './frame-policy';
import { setPassLabel } from '../gpu-pass-timing';
import { SDF_LAYER, FIELD_MESH_LAYER, DEPTH_PREPASS_LAYER } from './layers';
import { renderPrepasses } from './prepasses';
import { renderMarch } from './march';
import { resolveMarch } from './resolve';
import { compositeLayer } from './composite';

export function renderLayer(layer: LayerResources, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
  const { renderer, frame, history, fields, depth } = layer;
  const { _view, uCurVp, uFieldParity, uHoldMode, _curVp, heldVp, uHeldInv, heldVpInv } = frame;
  const { uCkEdgeT } = history;
  const { fieldPrev, fieldMeshPrev, fieldFull } = fields;
  const { coneCoarse, coneFine, occluder, shellEntry, shellExit, prev, lastTex, depthPre, emptyScene } = depth;

  const restore = camera.layers.mask;
  // Motion vectors (MOTION-VECTORS-PLAN.md): one tick per rendered frame, so each body's packer
  // advances prev <- cur on its FIRST upload after this render, however many times it re-packs.
  tickMotionFrame();

  // ---- half-rate decision (C2) ---------------------------------------
  // Snapshot the camera every frame (hold frames reproject through it);
  // a fresh frame additionally seeds the HELD view-projection the next
  // hold will unproject through.
  camera.updateMatrixWorld();
  _view.copy(camera.matrixWorld).invert();
  _curVp.multiplyMatrices(camera.projectionMatrix, _view);
  uCurVp.value.copy(_curVp);
  // FIELD JITTER. With an unchanged projection a half-height target would
  // sample the SAME scanlines both frames — half the resolution, none of
  // the interlace. setViewOffset shifts the view by (parity - 0.5) of a
  // FULL-RES row, so the two fields land exactly one full-res row apart
  // (fieldJitterNdcY documents the same +/- 1/H in NDC terms) and neither
  // is the biased one. Applied around the WHOLE layer render so every
  // pre-pass shares the march's sampling grid; cleared at the end.
  // THE PARITY MUST CYCLE OVER THE LIVE DIVISOR. `fieldParity` defaults to
  // fields = 2, and that default was the second half of the h/3 defect: with
  // nf = 3 the shader tests `outRow % 3 == parity`, so a parity that only ever
  // reaches 0 or 1 makes the FIELD-2 BRANCH UNREACHABLE — a third of the fresh
  // rows never match, and `parity == 1` samples field 1's rows forever. The
  // owner saw the result as "the SDF flesh does not render". Passing the live
  // divisor is what makes the cycle 0,1,2 and the three fields actually rotate.
  const parity = frame.fieldMode ? fieldParity(frame.frameIndex, frame.fieldCount) : 0;
  if (frame.fieldMode) uFieldParity.value = parity;
  // The jitter is in rows of the grid being FIELDED: the output grid for
  // 'frame' (fieldFull is output-sized), the sdfScale'd grid otherwise.
  const applyFieldJitter = () => {
    const jw = frame.fieldStyle === 'frame' ? Math.max(1, frame.fullW) : Math.max(1, Math.round(frame.fullW * frame.scale));
    const jh = frame.fieldStyle === 'frame' ? Math.max(1, frame.fullH) : Math.max(1, Math.round(frame.fullH * frame.scale));
    // CENTRED OVER THE LIVE DIVISOR, not over two fields. `parity - 0.5` is
    // the two-field centering (fields - 1) / 2 = 0.5; at nf = 3 the fields
    // must sit at -1 / 0 / +1 full-res rows, and at nf = 4 at -1.5 … +1.5.
    // Leaving it at 0.5 would bias every field off-centre, which is the same
    // "the two-field constant survived into a deeper field" defect as the
    // unreachable parity branch. At nf = 2 this is EXACTLY parity - 0.5, so
    // the shipped h/2 sampling is untouched.
    camera.setViewOffset(jw, jh, 0, parity - (frame.fieldCount - 1) / 2, jw, jh);
  };
  // 'frame' fields the polygonal pass too, so it is jittered with the
  // rest. 'sdf'/'bodies' draw the polys at FULL height, unfielded, and
  // the jitter is applied only from the half-height passes on: half-target
  // row r lands on output row 2r+parity by construction, so an unjittered
  // poly pass already lines up with the woven flesh — a jittered one is
  // half a row off and the whole level crawls at field rate.
  if (frame.fieldStyle === 'frame') applyFieldJitter();
  (uCkEdgeT.value as THREE.Vector4).w = 0;
  const hold = isHoldFrame(frame.frameIndex, frame.halfRate, frame.forceFreshFrame);
  uHoldMode.value = hold ? (frame.halfRateMode === 1 ? 2 : 1) : 0;
  if (!hold) {
    heldVp.copy(_curVp);
    heldVpInv.copy(heldVp).invert();
    uHeldInv.value.copy(heldVpInv);
  }

  if (depth.targetsNeedInit) {
    depth.targetsNeedInit = false;
    setPassLabel('init');
    // The clear colour is irrelevant: a disabled pre-pass is never
    // FETCHED (the enable uniforms gate occFetch/coneFetch), and an
    // enabled one clears for real at the top of its own pass.
    // `prev` rides the list even though nothing samples it while the
    // gate is off: the march materials bind prev.texture UNCONDITIONALLY
    // (the enable uniform gates the fetch, not the binding), and an
    // uninitialised prev would hit the same lazy-init submit conflict
    // the comment above describes.
    // fieldPrev MUST be in this list. Uninitialised it reads as zeros,
    // and alpha 0 is not the "nothing here" sentinel — the composite
    // treats it as a valid surface at depth 0, i.e. nearer than
    // everything, and paints black over the whole polygonal scene on
    // every held scanline. Cleared here it reads alpha 1 and discards,
    // so the first field frame shows the polys through the held rows
    // until the retain blit fills it one frame later.
    // fieldMeshPrev too, and NOT only for the sentinel: RenderTarget.setSize
    // resizes the colour textures but leaves a DepthTexture's image at
    // its construction size, and the backend allocates a depth texture
    // from that image unless the target is RENDERED to (which sizes it
    // from the target). fieldMeshPrev is only ever a copy destination, so
    // without this clear its depth stayed 1x1 and the 'bodies' depth
    // retain failed validation every frame — held rows then wove bone at
    // garbage depth. fieldPrev only escaped because it was already here.
    for (const t of [coneCoarse, coneFine, occluder, shellEntry, shellExit, prev, lastTex, depthPre, fieldPrev, fieldMeshPrev]) {
      renderer.setRenderTarget(t);
      void renderer.render(emptyScene, camera);
    }
    // fieldMeshPrev's coverage sentinel is alpha 0 ("no bone here"), the
    // opposite of every other target's. The render above cleared it with
    // the renderer's alpha (1), so on the first 'bodies' frame every held
    // row would pass the weave's gate and paint the clear colour wherever
    // the output depth was still far. Clear it again at alpha 0.
    renderer.setRenderTarget(fieldMeshPrev);
    const initAlpha = renderer.getClearAlpha();
    renderer.setClearAlpha(0);
    renderer.clear();
    renderer.setClearAlpha(initAlpha);
  }

  // Pass 1 — the polygonal scene, at full resolution, to the output
  // (canvas, or post-aa's capture target). This leaves the depth the
  // composite will test against.
  camera.layers.disable(SDF_LAYER);
  // 'bodies': the skeleton leaves the full-resolution pass and is drawn
  // into its own half-height field below, so bone and flesh share one
  // cadence. Every other style keeps it here at full rate.
  if (frame.fieldStyle === 'bodies') camera.layers.disable(FIELD_MESH_LAYER);
  else camera.layers.enable(FIELD_MESH_LAYER);
  // The depth-prepass twins must not rasterise into the polygonal pass
  // either — the disable above covers only the SDF layer itself.
  camera.layers.disable(DEPTH_PREPASS_LAYER);
  // Pass timing labels (gpu-pass-timing.ts): the polygonal pass also
  // carries the level's shadow-map passes, which three renders inside
  // this one render() call.
  setPassLabel('sdf:polys');
  // In field mode the WHOLE layer lands in the half-height buffer, so the
  // polygons (skeleton meshes, kit, prop, viewmodel) share the flesh's
  // sampling grid and instant. Fielding only the SDF layer is what left
  // stale flesh against current bone on held rows.
  renderer.setRenderTarget(frame.fieldStyle === 'frame' ? fieldFull : frame.outputTarget);
  void renderer.render(scene, camera);
  if (frame.fieldStyle === 'sdf' || frame.fieldStyle === 'bodies') applyFieldJitter();

  // Passes 1b/1c/1d + 2 — pre-passes and march. SKIPPED ENTIRELY on a
  // hold frame: they exist only to feed the march, and the march target
  // still holds the last fresh frame's result (nothing between frames
  // clears it). This skip IS the half-rate win.
  if (!hold) {
    renderPrepasses(layer, scene, camera);
    renderMarch(layer, scene, camera);
  }
  resolveMarch(layer, scene, camera);
  compositeLayer(layer, scene, camera, restore);

  frame.frameIndex++;
  if (!hold) frame.forceFreshFrame = false;
}
