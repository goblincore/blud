// src/lab/sdf-zombie/webgpu/sdf-layer/prepasses.ts
//
// Draw cone, hull, shell and quarter-resolution depth before the march.

import type { LayerResources } from './resources';
import * as THREE from 'three/webgpu';
import { TEMPORAL_START_DEFAULTS, temporalMarginForMotion } from '../temporal-start';
import { setPassLabel } from '../gpu-pass-timing';
import { CONE_LAYER, CONE_TILE, SHELL_LAYER, SHELL_EXIT_LAYER, DEPTH_PREPASS_LAYER } from './layers';

export function renderPrepasses(layer: LayerResources, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
  const { renderer, depth } = layer;
  const {
    temporalPosScratch, lastUniforms, temporalBodyPos, coneCoarse, coneUniforms, coneFine,
    occluderUniforms, occluder, shellUniforms, shellEntry, shellExit, depthPreUniforms, depthPre,
    clearColorScratch,
  } = depth;

  // ADAPTIVE MARGIN (temporalMarginForMotion). The start margin only has
  // to cover how far flesh can move toward the camera over one history
  // interval, so scale the shipped 0.25 m constant down to what the
  // bodies ACTUALLY moved fresh frame to fresh frame. Runs before the
  // march reads temporalCfg; chunks count too — detached gibs march on
  // the same material and are the fastest things in the scene. A body
  // the map has never seen (first frame, spawn, teleport) reads as moved
  // by the cap: unknown motion is covered, not assumed away. Stored
  // before the unseen check so the map seeds on the very first frame.
  if (depth.temporalAdaptiveMargin && (lastUniforms.cfg.value as THREE.Vector4).x > 0.5) {
    let temporalMaxDisp = 0;
    let temporalPosCapHit = false;
    const measure = (o: THREE.Object3D): void => {
      const cur = o.getWorldPosition(temporalPosScratch);
      const lastPos = temporalBodyPos.get(o);
      temporalBodyPos.set(o, cur.clone());
      if (lastPos === undefined) { temporalPosCapHit = true; return; }
      const d = cur.distanceTo(lastPos);
      if (d > temporalMaxDisp) { temporalMaxDisp = d; }
    };
    for (const o of depth.bodies) measure(o);
    for (const o of depth.chunks) measure(o);
    (lastUniforms.cfg.value as THREE.Vector4).y = temporalPosCapHit
      ? TEMPORAL_START_DEFAULTS.margin
      : temporalMarginForMotion(temporalMaxDisp);
    // Corpses despawn; drop keys the scene no longer holds so the map
    // cannot grow across a long session. Runs only when stale entries
    // actually outnumber the live set.
    if (temporalBodyPos.size > (depth.bodies.length + depth.chunks.length) * 2 + 8) {
      const live = new Set([...depth.bodies, ...depth.chunks]);
      for (const k of temporalBodyPos.keys()) { if (!live.has(k)) temporalBodyPos.delete(k); }
    }
  }
  // Pass 1b — the cone pre-pass, wide level then narrow, each starting
  // where the last stopped. No shading in either; the wide level is a
  // sixty-fourth of the pixels and the narrow one a quarter.
  //
  // The same meshes render twice. Only the uniforms change: `chain` is 0
  // for the wide level so it ignores the (unwritten) coarse texture, and 1
  // for the narrow one. No binding has to be swapped between passes.
  if (coneUniforms.enabled.value > 0.5) {
    setPassLabel('sdf:cone');
    camera.layers.set(CONE_LAYER);

    coneUniforms.k.value = depth.coneKFor(CONE_TILE);
    coneUniforms.chain.value = 0;
    renderer.setRenderTarget(coneCoarse);
    void renderer.render(scene, camera);

    if (depth.coneFineTile > 0) {
      coneUniforms.k.value = depth.coneKFor(depth.coneFineTile);
      coneUniforms.chain.value = 1;
      renderer.setRenderTarget(coneFine);
      void renderer.render(scene, camera);
    }
  }

  // Pass 1c — the occluder hulls. Depth-only in spirit: the fragment
  // shader writes one number, the distance from the camera. Cleared to
  // zero, which occFetch reads as "nothing here" rather than as a
  // zero-length ray.
  if (occluderUniforms.enabled.value > 0.5) {
    setPassLabel('sdf:occluder');
    depth.setOccluderLayers(camera.layers);
    renderer.setRenderTarget(occluder);
    // BLACK, explicitly, and restored afterwards. The renderer's clear
    // colour is the scene background (0x1a1116), so without this the
    // target clears to red 0.102 — and occFetch reads that as "a hull
    // surface 10 cm from the camera", which clamps tMax on almost every
    // ray and shreds the whole crowd. It renders as bodies dissolving into
    // disconnected blobs, which looks like a broken hull rather than a
    // clear colour.
    const prevClear = renderer.getClearColor(clearColorScratch).getHex();
    renderer.setClearColor(0x000000);
    void renderer.render(scene, camera);
    renderer.setClearColor(prevClear);
  }

  // Pass 1d — the OUTER hull, twice: nearest front face (entry) and
  // farthest back face (exit).
  //
  // Cleared to BLACK for the same reason the occluder is, and it is the
  // same trap: the renderer's clear colour is the scene background, and a
  // non-zero clear would read as "a hull surface 10 cm away" on every
  // pixel — here that would start every ray inside the body.
  //
  // Front and back are separated by side + depth function rather than by
  // two meshes: one instanced hull, drawn twice.
  if (shellUniforms.enabled.value > 0.5) {
    setPassLabel('sdf:shell-hull');
    const prevClear = renderer.getClearColor(clearColorScratch).getHex();
    const prevDepth = renderer.getClearDepth();
    renderer.setClearColor(0x000000);

    // ENTRY: the front-face twin (LessEqual), nearest wins.
    camera.layers.set(SHELL_LAYER);
    renderer.setClearDepth(1);
    renderer.setRenderTarget(shellEntry);
    void renderer.render(scene, camera);

    // EXIT: the back-face twin (GreaterDepth), farthest wins — clear
    // depth to near, the same inversion the 2026-08-25 shell spike used.
    // A separate MESH on a separate LAYER, not a material flip: pipelines
    // stay fixed, so nothing rebuilds mid-frame.
    camera.layers.set(SHELL_EXIT_LAYER);
    renderer.setClearDepth(0);
    renderer.setRenderTarget(shellExit);
    void renderer.render(scene, camera);

    renderer.setClearDepth(prevDepth);
    renderer.setClearColor(prevClear);
  }

  // Pass 1e — the quarter-res depth prepass (close-up task 3). One coarse
  // march per 4x4 block of SDF pixels; the march's ray start consumes it.
  // Runs BEFORE the march in the same frame — never a frame stale.
  //
  // Cleared to BLACK for the same reason the occluder and shell targets
  // are: the scene background colour is non-zero, and a non-zero clear
  // would read as "a surface 10 cm from the camera" on every block —
  // here every ray would start at 10 cm minus a footprint, INSIDE the
  // body at close range. Zero is the "no start" sentinel.
  if (depthPreUniforms.cfg.value.x > 0.5) {
    setPassLabel('sdf:depth-pre');
    camera.layers.set(DEPTH_PREPASS_LAYER);
    renderer.setRenderTarget(depthPre);
    const prevClear = renderer.getClearColor(clearColorScratch).getHex();
    renderer.setClearColor(0x000000);
    void renderer.render(scene, camera);
    renderer.setClearColor(prevClear);
  }
}
