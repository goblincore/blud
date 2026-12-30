// src/lab/sdf-zombie/webgpu/dream-face.ts
//
// Frame a character portrait from the original roll and feather its detail over visible head samples.

import type { DreamReference } from './dream-reference';

export const FACE_SIZE = 512;
export interface FaceDetail {
  // Crop origin and extent in normalized coordinates of the original camera.
  rect: [number, number, number, number];
  pixels: Uint8ClampedArray<ArrayBuffer>;
}

// The capture marks the skinned mesh with negative depth on these heads.
// Keep positive depth for ControlNet and store the original geometry's
// colors in the gallery. The live preview draws the mesh itself.
export function kitHeadPixels(input: ArrayBuffer, pupilMask?: Uint8Array) {
  const words = new Uint32Array(input);
  const indices: number[] = [];
  for (let i = 1; i < words.length; i += 2) {
    if (!(words[i]! >>> 31)) continue;
    words[i] = words[i]! & 0x7fffffff;
    indices.push(i >>> 1);
    if (pupilMask) pupilMask[i >>> 1] = 1;
  }
  return (result: ArrayBuffer) => {
    const dst = new Uint32Array(result);
    for (const i of indices) dst[i] = words[i*2]! | 0xff000000;
  };
}

export function headFrame(w: number, h: number, actors: DreamReference['actors'], input: Uint32Array) {
  if (!w || !h || actors.length !== 1 || !(actors[0]?.soldier || actors[0]?.zombie || actors[0]?.mauler)) return;
  const part = actors[0].regions.findIndex(r => r.limb === 'head');
  if (part < 0) return;
  const tag = (part + 1) * 16 + 1;
  let left = w, right = 0, top = h, bottom = 0, count = 0;
  const onHead = (i: number) => input[2*i]! >>> 24 === tag;
  for (let i = 0; i < w*h; i++) {
    if (!onHead(i)) continue;
    const x = i % w, y = Math.floor(i / w);
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = Math.max(bottom, y);
    count++;
  }
  if (count < 128 || !left || !top || right >= w-1 || bottom >= h-1) return;
  const height = bottom - top + 1;
  const span = Math.ceil(1.58 * Math.max(right-left+1, height));
  const x0 = (left + right + 1 - span) / 2, y0 = (top + bottom + 1 - span) / 2;
  const rect: FaceDetail['rect'] = [x0/w, y0/h, span/w, span/h];
  return { rect, span, x0, y0, onHead, height, top };
}

export function detailCrop(ref: DreamReference) {
  const { width: w, height: h, actors } = ref;
  if (!w || !h) return;
  const input = new Uint32Array(ref.input), colors = new Uint8Array(ref.result);
  const frame = headFrame(w, h, actors, input);
  if (!frame) return;
  const { rect, span, x0, y0, onHead, height, top } = frame;
  const n = FACE_SIZE;
  const body = new ArrayBuffer(n*n*8), data = new Uint8Array(body), words = new Uint32Array(body);
  const alpha = new Uint8Array(n*n);
  // The soldier head tag extends under the chin onto the neck. Keep the
  // portrait opaque down to the jaw and feather just the underside.
  const lowerFade = actors[0]!.soldier ? .055 : .14;
  // Smooth color while keeping depth and ownership discontinuities sharp.
  for (let y = 0; y < n; y++) {
    const sy = y0 + (y+.5)*span/n;
    const v = Math.max(0, Math.min(h-1, sy-.5)), iy = Math.floor(v), ty = v-iy;
    for (let x = 0; x < n; x++) {
      const sx = x0 + (x+.5)*span/n;
      const u = Math.max(0, Math.min(w-1, sx-.5)), ix = Math.floor(u), tx = u-ix;
      const i = Math.round(v)*w + Math.round(u), j = y*n+x;
      const a = iy*w+ix, b = a+Number(ix < w-1), dy = iy < h-1 ? w : 0;
      for (let c = 0; c < 3; c++) {
        const upper = colors[a*4+c]!*(1-tx) + colors[b*4+c]!*tx;
        const lower = colors[(a+dy)*4+c]!*(1-tx) + colors[(b+dy)*4+c]!*tx;
        data[8*j+c] = Math.round(upper*(1-ty)+lower*ty);
      }
      words[2*j+1] = input[2*i+1]!;
      if (!onHead(i) || ref.pupilMask?.[i]) continue;
      const t = (sy-top)/height;
      const rim = !onHead(i-1) || !onHead(i+1) || !onHead(i-w) || !onHead(i+w);
      // Leave the crown silhouette and neck from the body roll.
      alpha[j] = Math.round((rim ? 65 : 255) * Math.max(0, Math.min(1, (t-.07)/.16, (.94-t)/lowerFade)));
    }
  }
  function project(result: ArrayBuffer): FaceDetail {
    if (result.byteLength !== n*n*4) throw Error('Invalid portrait size');
    const pixels = new Uint8ClampedArray(result);
    for (let i = 0; i < alpha.length; i++) pixels[4*i+3] = alpha[i]!;
    return { rect, pixels };
  }
  return { body, project };
}

// Used by the Kept thumbnail and Shift+Y export. The live projection samples
// the full resolution texture directly, even on a 448-wide preview.
export function drawFaceDetail(g: CanvasRenderingContext2D, face: FaceDetail, x: number, y: number, w: number, h: number) {
  const tile = document.createElement('canvas');
  tile.width = tile.height = FACE_SIZE;
  tile.getContext('2d')!.putImageData(new ImageData(face.pixels, FACE_SIZE), 0, 0);
  const [u, v, du, dv] = face.rect;
  g.drawImage(tile, x + u*w, y + v*h, du*w, dv*h);
}

// Runtime only. A 512px portrait can shrink to a few dozen pixels in the
// aiming pose. Average in linear light and weight by head coverage so the
// background in the generated crop cannot tint the cheeks at smaller sizes.
export const FACE_LEVELS = 5;
const linear = Float32Array.from({ length: 256 }, (_, i) =>
  i <= 10 ? i/3294.6 : ((i/255 + .055)/1.055)**2.4);
const srgb = Uint8ClampedArray.from({ length: 4097 }, (_, i) =>
  255*(i <= 12 ? 12.92*i/4096 : 1.055*(i/4096)**(1/2.4) - .055));

export function* faceLevels(pixels: FaceDetail['pixels']) {
  for (let level = 0, size = FACE_SIZE; level < FACE_LEVELS; level++, size >>= 1) {
    yield { level, size, pixels };
    if (level === FACE_LEVELS-1) return;
    const next = new Uint8ClampedArray(size*size);
    for (let y = 0; y < size; y += 2) for (let x = 0; x < size; x += 2) {
      const i = 4*(y*size+x), j = i+4*size;
      const k = y*size+2*x;
      const a = pixels[i+3]!, b = pixels[i+7]!, c = pixels[j+3]!, d = pixels[j+7]!;
      const sum = a+b+c+d;
      if (!sum) continue;
      next[k+3] = sum/4;
      for (let channel = 0; channel < 3; channel++) {
        const u = i+channel, v = j+channel;
        const rgb = linear[pixels[u]!]!*a + linear[pixels[u+4]!]!*b
                  + linear[pixels[v]!]!*c + linear[pixels[v+4]!]!*d;
        next[k+channel] = srgb[Math.round(4096*rgb/sum)]!;
      }
    }
    pixels = next;
  }
}
