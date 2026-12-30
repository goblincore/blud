// src/lab/sdf-zombie/webgpu/dream-back.test.ts
//
// Check overlap priority, positive control depth and copy-on-save for rear takes.

import { expect, it } from 'vitest';
import { backSeed, matchBack, withBack } from './dream-back';
import type { DreamLook } from './dream-looks';
import { maulerBody } from './dream-crowd-stage';

it('locks shared pixels in front-first order and restores the depth sign', () => {
  const front = new Uint32Array([0x11443322,0xbf000000,0x21cccccc,0x3f000000,0x21000000,0x3f000000,0,0]);
  const prior = new Uint32Array([0x11332211,0xbf000000,0x21443311,0xbf000000,0x21000000,0x3f000000,0,0]);
  const { lock, covered } = backSeed(front.buffer, prior.buffer);
  expect([...lock]).toEqual([1,1,0,0]);
  expect(covered).toBe(3);
  expect(front[1]).toBe(0x3f000000);
  expect(front[3]).toBe(0x3f000000);
  const result = new Uint32Array(4).fill(0xff222222);
  matchBack(front.buffer, lock, result.buffer);
  expect(result[0]).toBe(0xff443322);
  expect(result[1]).toBe(0xff443311);
  expect(result[3]).toBe(0xff222222);
});

it('saves another copy without stacking older backs or modifying the original', () => {
  const front: DreamLook = { time: 7, id: 'original', kept: 1, bytes: 12,
    actor: { mauler: 'windlass-bristle', id: 0, regions: [] }, vp: [], samples: new Uint32Array(3) };
  const first = withBack(front, [front, front], 8);
  const next = withBack(first, [front, front], 9);
  expect(front.backs).toBeUndefined();
  expect(next.id).not.toBe(first.id);
  expect(next.samples).toBe(front.samples);
  expect(next.bytes).toBe(36);
  expect(maulerBody(next.id)).toBe('windlass-bristle');
  expect(maulerBody(null, 'windlass-bristle')).toBe('windlass-bristle');
});
