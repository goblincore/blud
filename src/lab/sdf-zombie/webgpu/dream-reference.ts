// src/lab/sdf-zombie/webgpu/dream-reference.ts
//
// Save the matched diffusion input, generated painting and capture camera for level art.

import { drawFaceDetail, type FaceDetail } from './dream-face';
import type { DreamActor } from './dream-motion';
import { Euler, type PerspectiveCamera } from 'three/webgpu';
import { DREAM_H, DREAM_W } from './dream.wgsl';

export function referencePose(camera: PerspectiveCamera) {
  const angles = new Euler().setFromRotationMatrix(camera.matrixWorld, 'YXZ');
  const xyz = camera.matrixWorld.elements.slice(12, 15).map(x => x.toFixed(3)).join(', ');
  return 'Eye (' + xyz + ')    yaw ' + (-angles.y).toFixed(4) + '    pitch ' + angles.x.toFixed(4)
    + ' rad    vertical FOV ' + camera.getEffectiveFOV().toFixed(1) + '°';
}

export interface DreamReference {
  width?: number;
  height?: number;
  portrait?: Uint32Array;
  faceDetail?: FaceDetail;
  roomOnly: boolean;
  actors: DreamActor[];
  vp: number[];
  pose: string;
  // Capture-only source pixels to leave clear in the separate face pass.
  pupilMask?: Uint8Array;
  input: ArrayBuffer;
  result: ArrayBuffer;
}

export function referenceSheet(ref: DreamReference) {
  const { width: w = DREAM_W, height: h = DREAM_H } = ref;
  const canvas = document.createElement('canvas');
  canvas.width = w * 2 + 36;
  canvas.height = h + 78;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#141418';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.font = 'bold 15px monospace';
  g.fillStyle = '#ffcea2';
  g.fillText(ref.roomOnly ? 'BLUD   /   Room input' : 'BLUD   /   Scene input', 12, 24);
  g.fillStyle = '#8ce1d1';
  g.fillText('SD 1.5   /   Generated reference', w + 24, 24);
  g.font = '13px monospace';
  g.fillStyle = '#ebebe6';
  g.fillText(ref.pose, 12, h + 63);
  for (const [i, bytes] of [ref.input, ref.result].entries()) {
    const image = g.createImageData(w, h);
    const src = new Uint8Array(bytes);
    // Input pixels carry a tag and depth. Output alpha is also ignored.
    for (let j = 0, k = 0; j < image.data.length; j += 4, k += i ? 4 : 8) {
      image.data[j] = src[k]!;
      image.data[j+1] = src[k+1]!;
      image.data[j+2] = src[k+2]!;
      image.data[j+3] = 255;
    }
    g.putImageData(image, 12 + i * (w + 12), 36);
  }
  if (ref.faceDetail) drawFaceDetail(g, ref.faceDetail, w+24, 36, w, h);
  return canvas;
}

export function saveReference(ref: DreamReference) {
  const link = document.createElement('a');
  link.download = (ref.roomOnly ? 'Blud-room-' : 'Blud-scene-') + Date.now() + '.png';
  link.href = referenceSheet(ref).toDataURL();
  link.click();
}
