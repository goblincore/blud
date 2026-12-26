// src/lab/sdf-zombie/webgpu/machinegun-reload.test.ts
//
// Guard the belt placement, hammer strike and return to the firing pose.

import { describe, expect, it } from 'vitest';
import { machineReload } from './machinegun-reload';
import { MG_RELOAD } from './machinegun-cycle';

const at = (t: number) => machineReload((1 - t) * MG_RELOAD);

describe('belt-fed reload', () => {
  it('keeps the lid up until the first link is seated and the hand has closed', () => {
    expect(at(0.26)).toMatchObject({ swap: 1, replace: true, loose: 1, lid: 1 });
    expect(at(0.52)).toMatchObject({ swap: 0, reach: 1, lid: 1 });
    expect(at(0.57).loose).toBeLessThan(at(0.52).loose);
    expect(at(0.63)).toMatchObject({ loose: 0, lid: 1, lift: 0 });
    expect(at(0.75)).toMatchObject({ spread: 0, lift: 1, lid: 1, strike: 0 });
  });
  it('curls the fingers before wrapping the thumb and releases in reverse', () => {
    expect(at(0.696)).toMatchObject({ spread: 0, curl: 1, hammer: 0 });
    expect(at(0.76)).toMatchObject({ curl: 0, hammer: 1 });
    expect(at(0.864).hammer).toBe(1);
    expect(at(0.926)).toMatchObject({ curl: 1, hammer: 0 });
    for (let i = 0; i <= 200; i++) {
      const { spread, curl, hammer } = at(i / 200);
      expect(Math.min(spread, curl, hammer)).toBeGreaterThanOrEqual(0);
      expect(spread + curl + hammer).toBeLessThanOrEqual(1.000001);
    }
  });
  it('holds the closed fist against the hinged cover before the gun rebounds', () => {
    expect(at(0.765).strike).toBe(0);
    expect(at(0.78).strike).toBeGreaterThan(0);
    expect(at(0.78).strike).toBeLessThan(0.3);
    expect(at(0.812).lid).toBe(0);
    expect(at(0.827).impact).toBe(1);
    expect(at(0.78).lid).toBe(1);
    expect(at(0.805)).toMatchObject({ strike: 1, impact: 0, spread: 0, reach: 1 });
    expect(at(0.805).lid).toBeLessThan(1);
    expect(at(0.844)).toMatchObject({ impact: 1, lid: 0, peel: 0, reach: 1 });
    expect(at(0.93).rebound).toBeGreaterThan(0.9);
  });
  it.each([30, 35, 60, 144])('shows a planted impact and recovers at %i Hz', (hz) => {
    const frames = Array.from({ length: Math.ceil(hz * MG_RELOAD) }, (_, i) => at(i / (hz * MG_RELOAD)));
    expect(frames.some((m) => m.lid === 0 && m.impact > 0.8 && m.peel === 0 && m.spread === 0)).toBe(true);
    for (const m of frames) {
      if (m.lid < 1 && m.strike > 0) expect(m.strike).toBe(1);
      if (m.rack > 0) expect(m.lid).toBe(0);
    }
    expect(machineReload(0)).toMatchObject({
      reach: 0,
      swap: 0,
      loose: 0,
      impact: 0,
      tilt: 0,
      lid: 0,
      rack: 0,
      clear: 0,
      replace: false,
    });
  });
});
