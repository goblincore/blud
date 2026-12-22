// src/lab/sdf-zombie/webgpu/dream-crowd.ts
//
// Prepare native color, depth and camera data for saved skin playback.

import { Matrix4, Vector4 } from 'three/webgpu';
import { MAX_ACTORS } from './dream-motion';
import { restoreLook, type DreamLook } from './dream-looks';
import { portraitRows } from './dream-portrait';
import { DREAM_W, DREAM_H } from './dream.wgsl';

export function crowdIds(rows: { id: string; kept: number }[], archive: string[], count: number) {
  return [...new Set([...rows.filter(r => r.kept).map(r => r.id), ...archive])].slice(0, count);
}

// One matrix, a homogeneous eye and the native grid plus depth offset per layer.
// The perspective eye maps to clip (0,0,z,0), including in older saves without a pose string.
export const PROJECTION_FLOATS = 24;
export function crowdLayout(looks: DreamLook[]) {
  const cameras = new Float32Array(MAX_ACTORS * PROJECTION_FLOATS);
  let width = 0, height = 0, pixels = 0;
  const layers = looks.map((look, i) => {
    const w = look.width ?? DREAM_W, h = look.height ?? DREAM_H;
    const scale = look.portrait ? 2 : 1;
    const eye = new Vector4(0, 0, 1, 0).applyMatrix4(new Matrix4().fromArray(look.vp).invert());
    const at = i * PROJECTION_FLOATS;
    cameras.set(look.vp, at);
    eye.multiplyScalar(1 / eye.w).toArray(cameras, at + 16);
    cameras.set([w, h, pixels, scale], at + 20);
    const start = pixels;
    pixels += w * h;
    width = Math.max(width, w * scale);
    height = Math.max(height, h * scale);
    return { start, actor: { ...look.actor, id: i } };
  });
  return { cameras, layers, width, height, pixels };
}

export function crowdPixels(look: DreamLook) {
  const { rgba, depth, width, height, head } = restoreLook(look);
  if (!look.portrait) return { rgba, depth, width, height };
  const enlarged = new Uint32Array(4 * rgba.length);
  for (let i = 0; i < rgba.length; i++) {
    const j = 2*i + 2*width*Math.floor(i/width);
    enlarged[j] = enlarged[j+1] = enlarged[j+2*width] = enlarged[j+2*width+1] = rgba[i]!;
  }
  portraitRows(width, head, look.portrait, (x, y, row) => enlarged.set(row, y*width*2+x));
  return { rgba: enlarged, depth, width: width * 2, height: height * 2 };
}
