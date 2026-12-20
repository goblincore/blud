// src/lab/sdf-zombie/webgpu/post-processing/viewport.ts
//
// Fit the canvas to the viewport while keeping the content resolution capped.

import type * as THREE from 'three/webgpu';
import { computeRenderSize, canvasCssSize } from '../lab-renderer';

export function fitCanvas(renderer: THREE.WebGPURenderer, sharpOn: boolean) {
  const winW = window.innerWidth;
  const winH = window.innerHeight;
  const content = computeRenderSize(winW, winH);
  const el = renderer.domElement;
  if (sharpOn) {
    // The blit upscales in-shader, so the canvas backing is the window and
    // the CSS stretch becomes 1:1 — 'pixelated' would fight the filter.
    // NOTE: under a 'fixed' (4:3) cap the blit stretches to the whole
    // window and so breaks the letterbox aspect — sharp mode is a lab
    // toggle; the game page does not use it.
    renderer.setSize(winW, winH, false);
    el.style.imageRendering = 'auto';
  } else {
    // Mirrors lab-renderer's resize(): capped backing, CSS nearest stretch,
    // letterboxed under a 'fixed' cap.
    renderer.setSize(content.width, content.height, false);
    el.style.imageRendering = 'pixelated';
  }
  const css = canvasCssSize(winW, winH);
  const cssW = sharpOn ? winW : css.width;
  const cssH = sharpOn ? winH : css.height;
  el.style.position = 'absolute';
  el.style.left = (sharpOn ? 0 : css.left) + 'px';
  el.style.top = (sharpOn ? 0 : css.top) + 'px';
  el.style.width = cssW + 'px';
  el.style.height = cssH + 'px';
  return content;
}
