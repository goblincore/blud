// src/lab/sdf-zombie/blood-sheet-shade.test.ts
//
// Tests for the blood sheet shading rules (CPU twin) and that the WGSL carries the same constants.
import { describe, expect, it } from 'vitest';
import { BLOOD_SHEET_NO_FLOOR, BLOOD_SHEET_SHADE, bloodSheetFloorFadeCpu, bloodSheetShadeCpu, type BloodSheetShadeIn } from './blood-sheet-shade';
import { BLOOD_SHEET_FLOOR_FADE_WGSL, BLOOD_SHEET_SHADE_WGSL, wgslFloat as f } from './webgpu/blood-sheet.wgsl';

const base: BloodSheetShadeIn = {
  r: 0.5, g: 0.5, b: 0.3, a: 1, mirrorSign: 1,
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
    const thin = bloodSheetShadeCpu({ ...base, b: 0.05, lightDir: [0, 1, 0] });
    const thick = bloodSheetShadeCpu({ ...base, b: 0.95, lightDir: [0, 1, 0] });
    expect(thick.rgb[0]).toBeLessThan(thin.rgb[0] * 0.6);
  });
  it('has one tight highlight: bright on the mirror direction, gone 20 degrees off', () => {
    const on = bloodSheetShadeCpu(base);
    const tilt = Math.sin(20 * Math.PI / 180);
    const off = bloodSheetShadeCpu({ ...base, r: 0.5 + tilt / 2 });
    expect(on.rgb[1]).toBeGreaterThan(0.3);          // the highlight is the key's colour, so green rises
    expect(off.rgb[1]).toBeLessThan(0.05);
  });
  it('lights the side of a bump that faces the light: the sign of nx matters', () => {
    const toward = bloodSheetShadeCpu({ ...base, r: 0.7, lightDir: [0.6, 0, 0.8], viewDir: [0, 1, 0] });
    const away = bloodSheetShadeCpu({ ...base, r: 0.3, lightDir: [0.6, 0, 0.8], viewDir: [0, 1, 0] });
    expect(toward.rgb[0]).toBeGreaterThan(away.rgb[0] * 1.3);
  });
  it('lights a mirrored card from the opposite side (mirrorSign -1 with R = 0.7)', () => {
    const lit: BloodSheetShadeIn = { ...base, r: 0.7, lightDir: [0.6, 0, 0.8], viewDir: [0, 1, 0] };
    const plain = bloodSheetShadeCpu(lit);
    const mirrored = bloodSheetShadeCpu({ ...lit, mirrorSign: -1 });
    const flipped = bloodSheetShadeCpu({ ...lit, r: 0.3 });
    expect(plain.rgb[0]).toBeGreaterThan(mirrored.rgb[0] * 1.3);
    expect(mirrored.rgb).toEqual(flipped.rgb);
  });
  it('stays finite for a zero lightDir, viewDir or both', () => {
    for (const patch of [{ lightDir: [0, 0, 0] }, { viewDir: [0, 0, 0] }, { lightDir: [0, 0, 0], viewDir: [0, 0, 0] }] as Partial<BloodSheetShadeIn>[]) {
      const s = bloodSheetShadeCpu({ ...base, ...patch });
      for (const c of [...s.rgb, s.alpha]) expect(Number.isFinite(c)).toBe(true);
    }
  });
  it('cuts coverage with a narrow soft edge', () => {
    expect(bloodSheetShadeCpu({ ...base, a: 0.2 }).alpha).toBe(0);
    expect(bloodSheetShadeCpu({ ...base, a: 0.8 }).alpha).toBe(1);
    const mid = bloodSheetShadeCpu({ ...base, a: (BLOOD_SHEET_SHADE.edge0 + BLOOD_SHEET_SHADE.edge1) / 2 }).alpha;
    expect(mid).toBeCloseTo(0.5, 6);
  });
});

describe('BLOOD_SHEET_SHADE_WGSL', () => {
  it('is one wgslFn-ready function', () => {
    expect(BLOOD_SHEET_SHADE_WGSL.startsWith('fn bloodSheetShade(')).toBe(true);
    expect(BLOOD_SHEET_SHADE_WGSL.match(/\bfn /g)).toHaveLength(1);
  });
  const S = BLOOD_SHEET_SHADE;
  const v3 = (v: readonly number[]): string => `vec3<f32>(${f(v[0]!)}, ${f(v[1]!)}, ${f(v[2]!)})`;
  const lines = [
    `let k = smoothstep(${f(S.thick0)}, ${f(S.thick1)}, texel.b);`,
    `let base = mix(${v3(S.thin)}, ${v3(S.deep)}, k);`,
    `let lit = base * (${f(S.ambient)} + keyStrength * ndl) * keyColor;`,
    `let spec = pow(max(dot(n, h), 0.0), ${f(S.gloss)}) * ${f(S.spec)};`,
    `let rgb = max(lit, base * ${f(S.floor)}) + keyColor * spec;`,
    `return vec4<f32>(rgb, smoothstep(${f(S.edge0)}, ${f(S.edge1)}, texel.a));`,
    `let nx = (texel.r * 2.0 - 1.0) * mirrorSign;`,
    `let ny = texel.g * 2.0 - 1.0;`,
    `let n = nRaw / max(length(nRaw), ${f(S.normalizeEps)});`,
    `let l = lightDir / max(length(lightDir), ${f(S.normalizeEps)});`,
    `let v = viewDir / max(length(viewDir), ${f(S.normalizeEps)});`,
    `let hRaw = l + v + vec3<f32>(0.0, ${f(S.halfEps)}, 0.0);`,
    `let h = hRaw / max(length(hRaw), ${f(S.normalizeEps)});`,
  ];
  it.each(lines)('contains the whole expression: %s', (line) => {
    expect(BLOOD_SHEET_SHADE_WGSL).toContain(`  ${line}`);
  });
  it('keeps small constants: the epsilons survive the formatter', () => {
    expect(f(1e-5)).toBe('0.000010');
    expect(Number(f(S.normalizeEps))).toBeCloseTo(S.normalizeEps, 9);
    expect(Number(f(S.halfEps))).toBeCloseTo(S.halfEps, 9);
  });
});

describe('the floor fade', () => {
  const B = BLOOD_SHEET_SHADE.floorBand;
  it('is 0 at and under the floor, 1 from the band up, and smooth between', () => {
    expect(bloodSheetFloorFadeCpu(2, 2)).toBe(0);
    expect(bloodSheetFloorFadeCpu(1.5, 2)).toBe(0);
    expect(bloodSheetFloorFadeCpu(2 + B, 2)).toBe(1);
    expect(bloodSheetFloorFadeCpu(9, 2)).toBe(1);
    expect(bloodSheetFloorFadeCpu(2 + B / 2, 2)).toBeCloseTo(0.5, 6);
  });
  it('does nothing to a sheet with no floor, even far underground, and the sentinel is an exact f32', () => {
    expect(bloodSheetFloorFadeCpu(-5000, BLOOD_SHEET_NO_FLOOR)).toBe(1);
    expect(Math.fround(BLOOD_SHEET_NO_FLOOR)).toBe(BLOOD_SHEET_NO_FLOOR);
  });
  it('is one wgslFn-ready function carrying the same band', () => {
    expect(BLOOD_SHEET_FLOOR_FADE_WGSL.startsWith('fn bloodSheetFloorFade(')).toBe(true);
    expect(BLOOD_SHEET_FLOOR_FADE_WGSL.match(/\bfn /g)).toHaveLength(1);
    expect(BLOOD_SHEET_FLOOR_FADE_WGSL).toContain(`  return smoothstep(0.0, ${f(B)}, worldY - floorY);`);
  });
});
