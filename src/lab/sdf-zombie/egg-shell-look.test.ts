// src/lab/sdf-zombie/egg-shell-look.test.ts

import { describe, expect, it } from 'vitest';
import { EGGWALKER_SHELL, shellPlacement } from './egg-shell-look';
import { qFromAxisAngle } from './vec';
import { characterEntry } from './character-registry';

describe('egg-shell-look', () => {
  it('places the centre at the bone head plus the rest offset, unturned at rest', () => {
    const p = shellPlacement(EGGWALKER_SHELL, { pos: [1, 2, 3], quat: [0, 0, 0, 1] });
    expect(p.centre[0]).toBeCloseTo(1 + EGGWALKER_SHELL.centre[0], 9);
    expect(p.centre[1]).toBeCloseTo(2 + EGGWALKER_SHELL.centre[1], 9);
    expect(p.centre[2]).toBeCloseTo(3 + EGGWALKER_SHELL.centre[2], 9);
  });

  it('turns the offset with the bone: a quarter turn about up carries forward (+z) onto +x', () => {
    const spec = { ...EGGWALKER_SHELL, centre: [0, 0.5, 0.2] as const };
    const p = shellPlacement(spec, { pos: [0, 0, 0], quat: qFromAxisAngle([0, 1, 0], Math.PI / 2) });
    expect(p.centre[0]).toBeCloseTo(0.2, 9);
    expect(p.centre[1]).toBeCloseTo(0.5, 9);
    expect(p.centre[2]).toBeCloseTo(0, 9);
  });

  it('the egg walker wears it, on a bone its rig has', () => {
    expect(characterEntry('eggwalker').shell).toBe(EGGWALKER_SHELL);
    expect(EGGWALKER_SHELL.bone).toBe('pelvis');
  });

  it('the figure stays inside the shell (it shadows what is in the egg, not the air beside it)', () => {
    const [a, b, c] = EGGWALKER_SHELL.semi;
    for (const f of EGGWALKER_SHELL.figure) {
      const r = (f.pos[0] / a) ** 2 + (f.pos[1] / b) ** 2 + (f.pos[2] / c) ** 2;
      expect(r).toBeLessThan(1);
    }
  });
});
