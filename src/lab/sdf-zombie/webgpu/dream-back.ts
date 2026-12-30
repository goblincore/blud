// src/lab/sdf-zombie/webgpu/dream-back.ts
//
// Protect projected overlap pixels and pair two new rear views with a locked front.

import type { DreamLook } from './dream-looks';

// Overlap readbacks flag confident paint with negative inverse depth. The
// two readbacks share the same depth and pose. Prefer the original front.
export function backSeed(front: ArrayBuffer, first?: ArrayBuffer) {
  const words = new Uint32Array(front);
  const other = first && new Uint32Array(first);
  const lock = new Uint8Array(words.length / 2);
  let covered = 0;
  for (let i = 0; i < words.length; i += 2) {
    if (!(words[i]! >>> 24)) continue;
    covered++;
    if (words[i+1]! >>> 31) {
      words[i+1] = words[i+1]! & 0x7fffffff;
    } else if (other && other[i+1]! >>> 31) {
      words[i] = other[i]!;
    } else continue;
    lock[i/2] = 1;
  }
  return { lock, covered };
}

// Estimate the worker's colour drift on shared skin. Keep the correction
// small so a few bright edges don't bleach the shadows on the whole back.
export function matchBack(input: ArrayBuffer, lock: Uint8Array, result: ArrayBuffer) {
  const src = new Uint8Array(input), dst = new Uint8ClampedArray(result);
  const delta = [0, 0, 0];
  let count = 0;
  for (let i = 0; i < lock.length; i++) {
    if (!lock[i]) continue;
    for (let c = 0; c < 3; c++) delta[c] = delta[c]! + src[8*i+c]! - dst[4*i+c]!;
    count++;
  }
  const shift = delta.map(v => Math.max(-24, Math.min(24, v / Math.max(count, 128))));
  for (let i = 0; i < lock.length; i++) {
    if (!src[8*i+3]) continue;
    for (let c = 0; c < 3; c++) {
      dst[4*i+c] = lock[i] ? src[8*i+c]! : dst[4*i+c]! + shift[c]!;
    }
  }
}

export function withBack(front: DreamLook, backs: DreamLook[], time = Date.now()): DreamLook {
  const bytes = front.bytes - (front.backs ?? []).reduce((n, b) => n + b.bytes, 0)
    + backs.reduce((n, b) => n + b.bytes, 0);
  const name = typeof front.actor.mauler === 'string' ? front.actor.mauler + '-' : '';
  return { ...front, id: 'mauler-' + name + time + '-' + front.actor.id, kept: 1, time, bytes, backs };
}
