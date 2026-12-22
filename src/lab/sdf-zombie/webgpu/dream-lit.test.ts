// src/lab/sdf-zombie/webgpu/dream-lit.test.ts
//
// Regression checks for Contrast settings and their shader layout.

import { expect, it } from 'vitest';
import { litCurve, packLitCurve, packNeuralStrengths } from './dream-lit';
import { CURVE_DATA, FRAME_FLOATS, LIGHT_DATA, SOURCE_EYE } from './dream-motion';

it('reproduces the original Contrast grade without touching the flashlight uniforms', () => {
  const frame = new Float32Array(FRAME_FLOATS).fill(-1);
  packLitCurve(frame, CURVE_DATA, litCurve({ blood: 0 }));
  expect(frame.slice(LIGHT_DATA, CURVE_DATA)).toEqual(new Float32Array(16).fill(-1));
  expect(frame.slice(SOURCE_EYE)).toEqual(new Float32Array(4).fill(-1));
  expect(frame.slice(CURVE_DATA, SOURCE_EYE)).toEqual(new Float32Array([.88, .545, 1.33, 1, 1, 1, 1, 0, 1, 0, -1, -1]));
});

it('switches hybrid off on the next upload without changing the grade', () => {
  const frame = new Float32Array(FRAME_FLOATS);
  const curve = litCurve({ redEV: 1 });
  packLitCurve(frame, CURVE_DATA, curve, true);
  expect([...frame.slice(CURVE_DATA + 8, CURVE_DATA + 10)]).toEqual([2, 1]);
  packLitCurve(frame, CURVE_DATA, curve);
  expect([...frame.slice(CURVE_DATA + 8, CURVE_DATA + 10)]).toEqual([2, 0]);
});

it('migrates the previous single strength without losing zero or overriding a split setting', () => {
  expect(litCurve({ strength: 0 })).toMatchObject({ darkening: 0, brightening: 0 });
  expect(litCurve({ strength: 2.5, brightening: 0 })).toMatchObject({ darkening: 2.5, brightening: 0 });
  expect(litCurve({ strength: NaN })).toMatchObject({ darkening: 1, brightening: 1 });
  expect(litCurve({ darkening: 9, brightening: -1 })).toMatchObject({ darkening: 4, brightening: 0 });
});

it('packs each correction independently without changing light vectors', () => {
  const frame = new Float32Array(18).fill(-1);
  const saved = litCurve({ darkening: 3, brightening: .5, blood: 1.2 });
  const curve = litCurve(JSON.parse(JSON.stringify(saved)));
  expect(curve).toEqual(saved);
  packNeuralStrengths(frame, 2, curve);
  expect([...frame]).toEqual(Array.from(frame, (_, i) => i === 5 ? 3 : i === 9 ? .5 : -1));
});

it('lifts red independently of wet shine and leaves saved curves neutral by default', () => {
  const frame = new Float32Array(FRAME_FLOATS);
  packLitCurve(frame, CURVE_DATA, litCurve({ redEV: 1, blood: 0 }));
  expect([...frame.slice(CURVE_DATA + 6, CURVE_DATA + 9)]).toEqual([1, 0, 2]);
  expect(litCurve({ strength: 2 }).redEV).toBe(0);
  expect(litCurve({ redEV: -4 }).redEV).toBe(-2);
  expect(litCurve({ redEV: 9 }).redEV).toBe(3);
});

it('bounds stored settings, replaces malformed values and ignores unrelated keys', () => {
  expect(litCurve({ pivot: 5, edge: -1, gloss: NaN, shadows: '1', version: 2 }))
    .toEqual({ ...litCurve(), pivot: .75, edge: 0 });
  expect(litCurve(null)).toEqual(litCurve());
});

it('round trips a custom curve and converts stops to direct light only', () => {
  const tuned = litCurve({ exposure: -2, ambient: .4, gloss: 1.5, blood: 1.25 });
  const frame = new Float32Array(10);
  packLitCurve(frame, 0, litCurve(JSON.parse(JSON.stringify(tuned))));
  expect(frame.slice(4)).toEqual(new Float32Array([.25, .4, 1.5, 1.25, 1, 0]));
  expect(litCurve().exposure).toBe(0);
  expect(litCurve({ exposure: 0 }).blood).toBe(.85);
  expect(litCurve({ blood: -1 }).blood).toBe(0);
});
