// src/lab/sdf-zombie/blood-sheet-shade.test.ts
//
// Tests for the blood sheet shading rules (CPU twin) and that the WGSL carries the same constants.
import { describe, expect, it } from 'vitest';
import { BLOOD_SHEET_SHADE, bloodSheetShadeCpu, type BloodSheetShadeIn } from './blood-sheet-shade';
import { BLOOD_SHEET_SHADE_WGSL } from './webgpu/blood-sheet.wgsl';

const base: BloodSheetShadeIn = {
  nx: 0, ny: 0, thickness: 0.3, coverage: 1,
  right: [1, 0, 0], up: [0, 1, 0],
  lightDir: [0, 0, 1], viewDir: [0, 0, 1],
  keyColor: [1, 0.91, 0.85], keyStrength: 1.05,
};

describe('bloodSheetShadeCpu', () => {
  it('keeps blood facing away from the light red, never black', () => {
    const s = bloodSheetShadeCpu({ ...base, lightDir: [0, 0, -1] });
    expect(s.rgb[0]).toBeGreaterThan(0.1);
    expect(s.rgb[0]).toBeGreaterThan(8 * s.rgb[1]);
    expect(s.rgb[0]).toBeGreaterThan(8 * s.rgb[2]);
  });
  it('keeps it red under a dark key', () => {
    const s = bloodSheetShadeCpu({ ...base, keyColor: [0.02, 0.02, 0.02] });
    expect(s.rgb[0]).toBeGreaterThan(0.05);
  });
  it('is darker where thick', () => {
    const thin = bloodSheetShadeCpu({ ...base, thickness: 0.05, lightDir: [0, 1, 0] });
    const thick = bloodSheetShadeCpu({ ...base, thickness: 0.95, lightDir: [0, 1, 0] });
    expect(thick.rgb[0]).toBeLessThan(thin.rgb[0] * 0.6);
  });
  it('has one tight highlight: bright on the mirror direction, gone 20 degrees off', () => {
    const on = bloodSheetShadeCpu(base);
    const tilt = Math.sin(20 * Math.PI / 180);
    const off = bloodSheetShadeCpu({ ...base, nx: tilt });
    expect(on.rgb[1]).toBeGreaterThan(0.3);          // the highlight is the key's colour, so green rises
    expect(off.rgb[1]).toBeLessThan(0.05);
  });
  it('lights the side of a bump that faces the light: the sign of nx matters', () => {
    const toward = bloodSheetShadeCpu({ ...base, nx: 0.4, lightDir: [0.6, 0, 0.8], viewDir: [0, 1, 0] });
    const away = bloodSheetShadeCpu({ ...base, nx: -0.4, lightDir: [0.6, 0, 0.8], viewDir: [0, 1, 0] });
    expect(toward.rgb[0]).toBeGreaterThan(away.rgb[0] * 1.3);
  });
  it('cuts coverage with a narrow soft edge', () => {
    expect(bloodSheetShadeCpu({ ...base, coverage: 0.2 }).alpha).toBe(0);
    expect(bloodSheetShadeCpu({ ...base, coverage: 0.8 }).alpha).toBe(1);
    const mid = bloodSheetShadeCpu({ ...base, coverage: (BLOOD_SHEET_SHADE.edge0 + BLOOD_SHEET_SHADE.edge1) / 2 }).alpha;
    expect(mid).toBeCloseTo(0.5, 6);
  });
});

describe('BLOOD_SHEET_SHADE_WGSL', () => {
  it('is one wgslFn-ready function', () => {
    expect(BLOOD_SHEET_SHADE_WGSL.startsWith('fn bloodSheetShade(')).toBe(true);
    expect(BLOOD_SHEET_SHADE_WGSL.match(/\bfn /g)).toHaveLength(1);
  });
  it('carries the twin\'s constants', () => {
    const S = BLOOD_SHEET_SHADE;
    for (const v of [S.ambient, S.floor, S.gloss, S.spec, S.edge0, S.edge1, S.thick0, S.thick1, ...S.thin, ...S.deep]) {
      expect(BLOOD_SHEET_SHADE_WGSL).toContain(v.toFixed(4));
    }
  });
});
