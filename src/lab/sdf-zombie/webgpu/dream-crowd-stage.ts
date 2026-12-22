// src/lab/sdf-zombie/webgpu/dream-crowd-stage.ts
//
// Select and place the saved-look crowd in room one of the Ring.

import { MAX_ACTORS } from './dream-motion';

export function crowdCount(params?: URLSearchParams) {
  if (!params || params.get('dream') !== '1' || params.get('room') !== '1' ||
      params.has('dreamLook') || params.has('dreamSolo') || params.has('dreamPair')) return 0;
  const n = Number(params.get('dreamCrowd'));
  return Number.isInteger(n) && n >= 2 ? Math.min(n, MAX_ACTORS) : 0;
}

// Offset the back row so heads show between shoulders. Leave the crate on the right clear.
export function crowdPositions(n: number, x: number, z: number): [number, number, number][] {
  const front = Math.ceil(n / 2);
  return Array.from({ length: n }, (_, i) => {
    const back = i >= front;
    const col = back ? i - front : i;
    return [x + (col - (front - 1) / 2 + (back ? (n % 2 ? .5 : -.5) : 0)) * 1.02,
      0, z - (back ? 3.18 : 1.12)];
  });
}
