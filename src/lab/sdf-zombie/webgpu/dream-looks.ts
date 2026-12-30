// src/lab/sdf-zombie/webgpu/dream-looks.ts
//
// Extract only visible generated character samples and rebuild a depth-checked projection for playback.

import type { DreamActor } from './dream-motion';
import type { DreamReference } from './dream-reference';
import { DREAM_W, DREAM_H } from './dream.wgsl';

export const LOOK_LIMIT = 48;
export const BYTE_LIMIT = 24 * 1024 * 1024;
export interface DreamLook {
  id: string;
  time: number;
  kept: number;
  bytes: number;
  width?: number;
  height?: number;
  portrait?: Uint32Array;
  faceDetail?: DreamReference['faceDetail'];
  backs?: DreamLook[];
  actor: DreamActor;
  vp: number[];
  // Triples of source pixel index, RGB plus local region, and float inverse depth bits.
  samples: Uint32Array;
}

export function extractLooks(ref: DreamReference, time = Date.now()): DreamLook[] {
  if (ref.roomOnly) return [];
  const input = new Uint32Array(ref.input), result = new Uint32Array(ref.result);
  const counts = new Uint32Array(16);
  for (let i = 0; i < input.length; i += 2) {
    const slot = (input[i]! >>> 24) & 15;
    counts[slot] = counts[slot]! + 1;
  }
  const looks: DreamLook[] = [];
  ref.actors.forEach((actor, index) => {
    const slot = index + 1, count = counts[slot]!;
    if ((!actor.zombie && !actor.soldier && !actor.mauler) || count < 1024) return;
    const samples = new Uint32Array(count * 3);
    let k = 0;
    for (let i = 0; i < input.length; i += 2) {
      const tag = input[i]! >>> 24;
      if ((tag & 15) !== slot) continue;
      samples[k++] = i / 2;
      samples[k++] = (result[i / 2]! & 0xffffff) | ((tag & 240) << 24);
      samples[k++] = input[i + 1]!;
    }
    const { width = DREAM_W, height = DREAM_H, portrait } = ref;
    const faceDetail = ref.actors.length === 1 ? ref.faceDetail : undefined;
    const bytes = samples.byteLength + (portrait?.byteLength ?? 0) + (faceDetail?.pixels.byteLength ?? 0);
    const prefix = actor.soldier ? 'soldier-' : typeof actor.mauler === 'string'
      ? 'mauler-' + actor.mauler + '-' : actor.mauler ? 'mauler-' : '';
    looks.push({ width, height, portrait, faceDetail, bytes, time, kept: 0,
      id: prefix + time + '-' + actor.id, actor, vp: ref.vp, samples });
  });
  return looks;
}

export function restoreLook(look: DreamLook) {
  const { width = DREAM_W, height = DREAM_H } = look;
  const head: number[] = [];
  const tag = 1 + look.actor.regions.findIndex(r => r.limb === 'head');
  const rgba = new Uint32Array(width * height);
  const depth = new Uint32Array(rgba.length * 2);
  // Unpainted pixels must match neither background (0) nor a live actor.
  for (let i = 0; i < depth.length; i += 2) depth[i] = 0xff000000;
  const s = look.samples;
  for (let k = 0; k < s.length; k += 3) {
    const i = s[k]!, color = s[k + 1]!;
    if (look.portrait && color >>> 28 === tag) head.push(i);
    rgba[i] = color | 0xff000000;
    depth[2 * i] = (color & 0xf0000000) | 0x01000000;
    depth[2 * i + 1] = s[k + 2]!;
  }
  return { rgba, depth, width, height, head };
}

// Metadata is oldest first. Never discard a keeper to admit a new candidate.
export function trimLooks(rows: Pick<DreamLook, 'id' | 'kept' | 'bytes'>[]) {
  const loose = rows.filter(r => !r.kept);
  let bytes = rows.reduce((sum, r) => sum + r.bytes, 0);
  const drop: string[] = [];
  for (const r of loose) {
    if (loose.length - drop.length <= LOOK_LIMIT && bytes <= BYTE_LIMIT) break;
    bytes -= r.bytes;
    drop.push(r.id);
  }
  return drop;
}
