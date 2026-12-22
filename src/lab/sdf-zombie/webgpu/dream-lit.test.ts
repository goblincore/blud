// src/lab/sdf-zombie/webgpu/dream-lit.test.ts
//
// Regression checks for Contrast settings and their shader layout.

import { expect, it } from 'vitest';
import { litCurve, packLitCurve } from './dream-lit';
import { CURVE_DATA, FRAME_FLOATS, LIGHT_DATA } from './dream-motion';

it('reproduces the original Contrast grade without touching the flashlight uniforms', () => {
  const frame = new Float32Array(FRAME_FLOATS).fill(-1);
  packLitCurve(frame, CURVE_DATA, litCurve());
  expect(frame.slice(LIGHT_DATA, CURVE_DATA)).toEqual(new Float32Array(16).fill(-1));
  expect(frame.slice(CURVE_DATA)).toEqual(new Float32Array([.88, .545, 1.33, 1, 1, 1, 1, 0]));
});

it('bounds stored settings, replaces malformed values and ignores unrelated keys', () => {
  expect(litCurve({ pivot: 5, edge: -1, gloss: NaN, shadows: '1', version: 2 }))
    .toEqual({ ...litCurve(), pivot: .75, edge: 0 });
  expect(litCurve(null)).toEqual(litCurve());
});

it('round trips a custom curve and converts stops to direct light only', () => {
  const tuned = litCurve({ exposure: -2, ambient: .4, gloss: 1.5 });
  const frame = new Float32Array(8);
  packLitCurve(frame, 0, litCurve(JSON.parse(JSON.stringify(tuned))));
  expect(frame.slice(4)).toEqual(new Float32Array([.25, .4, 1.5, 0]));
  expect(litCurve().exposure).toBe(0);
});
