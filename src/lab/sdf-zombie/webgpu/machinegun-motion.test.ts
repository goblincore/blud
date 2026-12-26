// src/lab/sdf-zombie/webgpu/machinegun-motion.test.ts
//
// Check traveling feed motion and the direction and limits of the bolt shutter.

import { expect, it } from 'vitest';
import { beltWave, boltExposure, SHOT_HISTORY } from './machinegun-motion';
import { MG_MAX_RPM } from './machinegun-cycle';

it('moves the feed before the hanging end and settles after release', () => {
  const first = { age: 0.065 };
  expect(beltWave([first], 0.25)).toBeGreaterThan(0.6);
  expect(beltWave([first], 0.75)).toBe(0);
  expect(beltWave([{ age: 0.135 }, { age: 0 }], 0.75)).toBeGreaterThan(0.6);
  expect(beltWave([{ age: 0.5 }], 0.75)).toBe(0);
  expect((SHOT_HISTORY * 60) / MG_MAX_RPM).toBeGreaterThan(0.5);
});

it('only trails travel in the previous frame, shortening exposure on stalls', () => {
  const travel = 0.06;
  const back = boltExposure(0, travel, 1 / 35);
  expect(back).toBeLessThan(0);
  expect(back).toBeGreaterThan(-travel);
  expect(boltExposure(travel, 0, 1 / 35)).toBe(-back);
  expect(boltExposure(travel, 0, 0.2)).toBeLessThan(0.01);
  expect(boltExposure(0, travel, 0)).toBe(0);
  expect(boltExposure(travel, travel, 1 / 35)).toBe(0);
});
