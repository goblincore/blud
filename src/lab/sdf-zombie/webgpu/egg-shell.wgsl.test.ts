// src/lab/sdf-zombie/webgpu/egg-shell.wgsl.test.ts

import { describe, expect, it } from 'vitest';
import { SHELL_ROT, shellShade } from './egg-shell.wgsl';
import { EGGWALKER_SHELL } from '../egg-shell-look';

describe('egg-shell.wgsl', () => {
  const shade = shellShade(EGGWALKER_SHELL);
  it('each string declares exactly one fn', () => {
    for (const s of [SHELL_ROT, shade]) {
      expect(s.trim().startsWith('fn ')).toBe(true);
      expect(s.match(/^fn /gm)).toHaveLength(1);
    }
  });
  it('bakes the spec\'s figure in', () => {
    const n = EGGWALKER_SHELL.figure.length;
    expect(shade).toContain(`array<vec3<f32>, ${n}>`);
    expect(shade).toContain(`j < ${n}`);
    expect(shade).toContain(`${EGGWALKER_SHELL.figureStrength}.0 * g.x`);
  });
  it('writes premultiplied colour and alpha = 1 - transmittance (the train egg\'s convention)', () => {
    expect(shade).toContain('return vec4<f32>(col, 1.0 - T);');
  });
});
