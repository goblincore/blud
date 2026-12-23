// src/lab/sdf-zombie/webgpu/dream-crowd.test.ts
//
// Verify crowd selection, pose identity and mixed-resolution playback.

import { expect, it } from 'vitest';
import { Matrix4 } from 'three/webgpu';
import { crowdCount, crowdPositions, patrolLooks, patrolSlots } from './dream-crowd-stage';
import { crowdIds, crowdLayout, crowdPixels, PROJECTION_FLOATS } from './dream-crowd';
import type { DreamLook } from './dream-looks';
import { FRAME_FLOATS, MAX_ACTORS, packMotion } from './dream-motion';

it('only stages a bounded cast in the requested Ring room', () => {
  const count = (query: string) => crowdCount(new URLSearchParams(query));
  expect(count('dream=1&room=1&dreamCrowd=40')).toBe(MAX_ACTORS);
  for (const extra of ['&dreamSolo=1', '&dreamPair=1', '&dreamLook=hollow']) {
    expect(count('dream=1&room=1&dreamCrowd=8' + extra)).toBe(0);
  }
  expect(count('room=1&dreamCrowd=8')).toBe(0);
  expect(count('dream=1&room=1&dreamCrowd=2.1')).toBe(0);
  expect(count('dream=1&room=4&dreamCrowd=8')).toBe(0);
  for (let n = 2; n <= MAX_ACTORS; n++) {
    const cast = crowdPositions(n, -4.8, -4.8);
    expect(new Set(cast.map(String)).size).toBe(n);
    for (const [x,,z] of cast) {
      expect(x > -8.4 && x < -1.2 && z > -8.4 && z < -1.2).toBe(true);
      expect(x < -4 || z < -7.9 || z > -6.5).toBe(true);
    }
  }
});

it('prefers newest keepers over archive and skips unstarred captures', () => {
  const rows = [{ id: 'a', kept: 1 }, { id: 'b', kept: 0 }, { id: 'c', kept: 1 }];
  expect(crowdIds(rows, ['soldier-grim', 'hollow', 'pair-2'], 3)).toEqual(['a', 'c', 'hollow']);
});

function example(width: number, x: number): DreamLook {
  const vp = new Matrix4().makePerspective(-1, 1, 1, -1, .1, 50).multiply(new Matrix4().makeTranslation(-x,-2,-3));
  return {
    id: String(x), time: 0, kept: 1, bytes: 12, width, height: 2, vp: vp.toArray(),
    samples: new Uint32Array([1, 0x10123456, 0x3f800000]),
    actor: { id: 0, regions: [{ limb: 'head', center: [x, 0, 0], radius: .2, orientation: [0,0,0,1] }] },
  };
}

it('keeps duplicate Solo IDs separate when draw order changes and recovers each lamp origin', () => {
  const a = example(4, 5), b = example(6, -4);
  const { cameras, layers, pixels } = crowdLayout([a, b]);
  expect(pixels).toBe(20);
  expect([...cameras.slice(16, 24)]).toEqual([5, 2, 3, 1, 4, 2, 0, 1]);
  expect([...cameras.slice(PROJECTION_FLOATS + 16, PROJECTION_FLOATS + 24)]).toEqual([-4, 2, 3, 1, 6, 2, 8, 1]);
  const captured = layers.map(l => l.actor);
  const frame = new Float32Array(FRAME_FLOATS);
  packMotion(frame, captured.slice().reverse(), captured, true);
  expect([frame[43], frame[59]]).toEqual([0x12, 0x11]);
  expect([frame[40], frame[56]]).toEqual([-4, 5]);
  expect(b.actor.id).toBe(0);
});

it('applies the portrait at double color density and retains native depth coordinates', () => {
  const look = example(4, 1);
  look.portrait = new Uint32Array([11, 12, 13, 14]);
  const { width, height, pixels } = crowdLayout([look]);
  expect([width, height, pixels]).toEqual([8, 4, 8]);
  const { rgba, depth } = crowdPixels(look);
  expect([rgba[2], rgba[3], rgba[10], rgba[11]]).toEqual([11, 12, 13, 14]);
  expect(depth[2]).toBe(0x11000000);
});

it('packs a distinct face crop per layer, with no detail for the adjacent archive look', () => {
  const a = example(4, 5), b = example(6, -4), c = example(10, 3);
  a.faceDetail = { rect: [.25, 0, .5, 1], pixels: new Uint8ClampedArray(0) };
  c.faceDetail = { rect: [.125, .25, .25, .5], pixels: new Uint8ClampedArray(0) };
  expect(crowdPixels(a).eyeRect).toEqual(a.faceDetail.rect);
  expect(crowdPixels(b).eyeRect).toBeUndefined();
  const { cameras } = crowdLayout([a,b,c]);
  const rect = (i: number) => [...cameras.slice(i*PROJECTION_FLOATS + 24, (i+1)*PROJECTION_FLOATS)];
  expect(rect(0)).toEqual(a.faceDetail.rect);
  expect(rect(1)).toEqual([0,0,0,0]);
  expect(rect(2)).toEqual(c.faceDetail.rect);
});

it('recovers an older zombie head from depth at the native scale without changing the save', () => {
  const look = example(32, 1);
  look.actor.zombie = true;
  look.height = 32;
  const samples = [];
  for (let y=8; y<24; y++) for (let x=8; x<24; x++) samples.push(y*32+x, 0x10123456, 0x3f800000);
  look.samples = new Uint32Array(samples);
  expect(crowdPixels(look).eyeRect).toEqual([3/32, 3/32, 26/32, 26/32]);
  expect(look.actor.eyeRect).toBeUndefined();
});

it('reserves the mixed patrol for three distinct looks in the full Ring', () => {
  const ids = ['soldier-grim', 'soldier-four', 'soldier-decayed'];
  const params = new URLSearchParams('dream=1&room=1');
  for (const id of ids) params.append('dreamPatrol', id);
  expect(patrolLooks(params, 'ring')).toEqual(ids);
  expect(patrolLooks(params, 'arena')).toBeUndefined();
  expect(patrolSlots.length).toBeLessThanOrEqual(MAX_ACTORS);
  expect(patrolSlots.map(s => s.room)).toEqual([1, 2, 4, 1, 2, 3, 4]);
  for (const key of ['dreamSolo', 'dreamPair', 'dreamCrowd', 'dreamLook', 'dreamRoom']) {
    const other = new URLSearchParams(params);
    other.set(key, '1');
    expect(patrolLooks(other, 'ring')).toBeUndefined();
  }
  params.set('dreamPatrol', ids[0]!);
  expect(patrolLooks(params, 'ring')).toBeUndefined();
  params.append('dreamPatrol', ids[0]!);
  params.append('dreamPatrol', ids[2]!);
  expect(patrolLooks(params, 'ring')).toBeUndefined();
});
