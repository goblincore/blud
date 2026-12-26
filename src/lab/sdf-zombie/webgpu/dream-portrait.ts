// src/lab/sdf-zombie/webgpu/dream-portrait.ts
//
// Repaint a single visible head from the last generation's color, depth and limb mask.

import type { DreamReference } from './dream-reference';
import { DREAM_W, DREAM_H } from './dream.wgsl';

const size = 320;

export function portraitCrop(ref: DreamReference) {
  const { width = DREAM_W, height = DREAM_H, actors } = ref;
  const actor = actors[0];
  if (actors.length !== 1 || !actor?.zombie) return;
  const part = actor.regions.findIndex(r => r.limb === 'head');
  if (part < 0) return;
  const tag = (part + 1) * 16 + 1;
  const input = new Uint32Array(ref.input), colors = new Uint32Array(ref.result);
  const head: number[] = [];
  let left = width, top = height, right = 0, bottom = 0;
  for (let i = 0; i < colors.length; i++) {
    if (input[i*2]! >>> 24 !== tag) continue;
    head.push(i);
    const x = i % width, y = Math.floor(i / width);
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  if (head.length < 128 || !left || !top || right >= width-1 || bottom >= height-1) return;
  // Frame the head with room for neck and lighting context, even near the edge.
  // The coarse head sphere can also own the collar and both shoulders.
  // Fade the second pass out above that join, retaining the original neckline.
  const headHeight = bottom-top+1;
  const span = Math.ceil(1.8 * Math.max(right-left+1, bottom-top+1));
  if (span > size) return;
  const x0 = Math.floor((left + right + 1 - span) / 2);
  const y0 = Math.floor((top + bottom + 1 - span) / 2);
  const scale = size / span;
  const crop = new Uint32Array(size * size * 2);
  for (let y = 0; y < size; y++) {
    const sy = Math.min(height-1, Math.max(0, y0 + Math.floor((y+.5)/scale)));
    for (let x = 0; x < size; x++) {
      const sx = Math.min(width-1, Math.max(0, x0 + Math.floor((x+.5)/scale)));
      const at = (y*size+x)*2, i = sy*width+sx;
      crop[at] = colors[i]!;
      crop[at+1] = input[i*2+1]!;
    }
  }
  // Store just the four subpixels for each original head sample, in scan order.
  // Reuse its original depth and pose. Feather the rim into the first painting.
  function project(result: ArrayBuffer) {
    const rgb = new Uint32Array(result);
    const detail = new Uint32Array(head.length * 4);
    let k = 0;
    for (const i of head) {
      const x = i % width - x0, y = Math.floor(i / width) - y0;
      const rim = [-1,1,-width,width].some(d => input[(i+d)*2]! >>> 24 !== tag);
      const neck = (Math.floor(i/width) - top + .5) / headHeight;
      const weight = (rim ? .18 : .82) * Math.min(1, Math.max(0, (.77-neck)/.12));
      for (const v of [.25,.75]) for (const u of [.25,.75]) {
        const c = rgb[Math.floor((y+v)*scale)*size+Math.floor((x+u)*scale)]!;
        let mixed = 0xff000000;
        for (const shift of [0,8,16]) {
          const a = (colors[i]! >>> shift) & 255, b = (c >>> shift) & 255;
          mixed |= Math.round(a + (b-a)*weight) << shift;
        }
        detail[k++] = mixed;
      }
    }
    return detail;
  }
  return { body: crop.buffer, project, head };
}

// The 2x color texture has the same normalized coordinates as the depth grid.
// Group adjacent pixels to avoid a GPU write for every individual texel.
export function portraitRows(width: number, head: number[], detail: Uint32Array,
  write: (x: number, y: number, row: Uint32Array<ArrayBuffer>) => void) {
  for (let start = 0; start < head.length;) {
    const i = head[start]!;
    let end = start + 1;
    while (end < head.length && head[end] === head[end-1]! + 1 && head[end]! % width !== 0) end++;
    for (let y = 0; y < 2; y++) {
      const row = new Uint32Array(2*(end-start));
      for (let k = start; k < end; k++) {
        const offset = k*4 + y*2;
        row.set(detail.subarray(offset, offset+2), (k-start)*2);
      }
      write((i%width)*2, Math.floor(i/width)*2+y, row);
    }
    start = end;
  }
}
