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
  const css = canvasCssSize(winW, winH);
  // Keep the lab's full-window sharp toggle. Dream uses a fixed 4:3 capture.
  const fill = sharpOn && !(import.meta.env.DEV && new URLSearchParams(location.search).get('dream') === '1');
  const cssW = fill ? winW : css.width;
  const cssH = fill ? winH : css.height;
  if (sharpOn) {
    // The blit upscales in-shader, so the canvas backing is the window and
    // the CSS stretch becomes 1:1 — 'pixelated' would fight the filter.
    renderer.setSize(cssW, cssH, false);
    el.style.imageRendering = 'auto';
  } else {
    // Mirrors lab-renderer's resize(): capped backing, CSS nearest stretch,
    // letterboxed under a 'fixed' cap.
    renderer.setSize(content.width, content.height, false);
    el.style.imageRendering = 'pixelated';
  }
  el.style.position = 'absolute';
  el.style.left = (fill ? 0 : css.left) + 'px';
  el.style.top = (fill ? 0 : css.top) + 'px';
  el.style.width = cssW + 'px';
  el.style.height = cssH + 'px';
  return content;
}
