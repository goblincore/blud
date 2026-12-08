// src/lab/sdf-zombie/webgpu/impact-mist.wgsl.test.ts
import { describe, it, expect } from 'vitest';
import { IMPACT_MIST_SHADE_WGSL } from './impact-mist.wgsl';
import { wgslFloat } from './blood-sheet.wgsl';
import { IMPACT_MIST } from '../impact-mist';

describe('impact mist WGSL', () => {
  it('is one function, as wgslFn needs', () => {
    expect(IMPACT_MIST_SHADE_WGSL.startsWith('fn impactMistShade(')).toBe(true);
    expect(IMPACT_MIST_SHADE_WGSL.match(/\bfn\b/g)).toHaveLength(1);
  });

  it('is built from the shared constants, not from numbers of its own', () => {
    for (const v of [IMPACT_MIST.lobe, IMPACT_MIST.core, IMPACT_MIST.ambient, IMPACT_MIST.wrap, ...IMPACT_MIST.thin, ...IMPACT_MIST.dense]) {
      expect(IMPACT_MIST_SHADE_WGSL).toContain(wgslFloat(v));
    }
  });

  it('multiplies the whole colour by the key, so the cloud is not self-luminous', () => {
    expect(IMPACT_MIST_SHADE_WGSL).toMatch(/let rgb = base \* \([^;]+\) \* keyColor;/);
    expect(IMPACT_MIST_SHADE_WGSL).toContain('return vec4<f32>(rgb, density * look.x);');
  });
});
