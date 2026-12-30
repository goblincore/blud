// src/lab/sdf-zombie/webgpu/dream-crowd-stage.ts
//
// Select and place the saved-look crowd in room one of the Ring.

import { isWindlass, windlassLook } from '../windlass';
import { MAX_ACTORS } from './dream-motion';

export function maulerStudio(params?: URLSearchParams) {
  if (params?.get('dream') !== '1' || params.get('room') !== '1' || params.get('dreamSolo') !== '1' ||
      params.get('dreamMauler') !== '1' || ['dreamSoldier', 'dreamPair', 'dreamCrowd', 'dreamStudio',
        'dreamRoom', 'dreamRelightData'].some(key => params.has(key))) return false;
  const look = params.get('dreamLook');
  return look ? look.startsWith('mauler-') : params.get('dreamManual') === '1';
}

// A painted projection is registered to one rest body. Preserve the first studies.
export function maulerBody(look?: string | null, spawn?: string | null) {
  const body = look ? windlassLook(look) : spawn;
  if (isWindlass(body)) return body;
  return look && !look.startsWith('mauler-iron-') ? 'mauler' : 'mauler-iron';
}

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

// Live Ring playtest. Soldier slots come first to match the supplied
// portrait order. The remaining slots use kept zombies or the archive.
export const patrolSlots: { room: number; pos: [number, number, number] }[] = [
  { room: 1, pos: [-5.95, 0, -7.35] },
  { room: 2, pos: [7.45, 0, -4.35] },
  { room: 4, pos: [-5.30, 0, 7.18] },
  { room: 1, pos: [-3.75, 0, -5.56] },
  { room: 2, pos: [4.50, 0, -5.85] },
  { room: 3, pos: [4.80, 0, 4.80] },
  { room: 4, pos: [-6.25, 0, 4.28] },
];

export function patrolLooks(params: URLSearchParams | undefined, level: string) {
  if (level !== 'ring' || params?.get('dream') !== '1' || params.get('room') !== '1' ||
      ['dreamSolo', 'dreamPair', 'dreamLook', 'dreamCrowd', 'dreamRoom'].some(k => params.has(k))) return;
  const ids = params.getAll('dreamPatrol');
  if (ids.length === 3 && new Set(ids).size === 3 && ids.every(id => id.startsWith('soldier-'))) return ids;
}
