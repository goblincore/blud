// src/lab/sdf-zombie/egg-shell-look.test.ts

import { describe, expect, it } from 'vitest';
import { EGGWALKER_SHELL, shellPlacement, shellSurfacePoint } from './egg-shell-look';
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

  describe('the imperfect egg (owner: "not a perfect elongated orb")', () => {
    const { semi, shape } = EGGWALKER_SHELL;
    const at = (zf: number, ang: number) => {
      const k = Math.sqrt(1 - zf * zf);
      return shellSurfacePoint(semi, shape, [k * Math.sin(ang), k * Math.cos(ang), zf]);
    };
    const height = (zf: number) => at(zf, 0)[1] - at(zf, Math.PI)[1];
    it('is no shape at all without a shape', () => {
      expect(shellSurfacePoint(semi, undefined, [0, 1, 0])).toEqual([0, semi[1], 0]);
    });
    it('is taller at the rear than at the nose', () => {
      expect(height(-0.6)).toBeGreaterThan(height(0.6) * 1.05);
    });
    it('has a hump on top, just behind the middle (owner: "a distinct hump")', () => {
      const top = (zf: number) => at(zf, 0)[1];
      expect(top(shape!.humpAt)).toBeGreaterThan(semi[1] * 1.15);
      expect(top(shape!.humpAt)).toBeGreaterThan(top(-0.6) + 0.04);
      expect(top(shape!.humpAt)).toBeGreaterThan(top(0.4) + 0.04);
    });
    it('has a blunt nose (owner: "a little less pointy"): wider near the tip than the plain ellipsoid', () => {
      // compare at the same real z: the blunting moves the nose's points forward, so find the direction landing at 0.9
      const zf = 0.9 ** (1 / (1 - shape!.blunt));
      expect(at(zf, 0)[2] / semi[2]).toBeCloseTo(0.9, 1); // (the lumps move it a little)
      expect(height(zf)).toBeGreaterThan(2 * semi[1] * Math.sqrt(1 - 0.81) * 1.15);
    });
    it('is flatter underneath than on top, and its nose droops', () => {
      expect(-at(0, Math.PI)[1]).toBeLessThan(at(0, 0)[1]);
      expect(at(0.8, 0)[1] + at(0.8, Math.PI)[1]).toBeLessThan(at(0, 0)[1] + at(0, Math.PI)[1]);
    });
    // 40%: the hump's crest rises about a third over the ellipsoid; nothing else gets near
    it('stays within 40% of the plain ellipsoid everywhere (the kit frame and the flesh inside are fitted to it)', () => {
      for (let i = 0; i < 400; i++) {
        const zf = -0.98 + 1.96 * ((i * 0.618) % 1), a = 2 * Math.PI * ((i * 0.377) % 1);
        const k = Math.sqrt(1 - zf * zf);
        const u = [k * Math.sin(a), k * Math.cos(a), zf] as const;
        const p = shellSurfacePoint(semi, shape, u);
        const r = Math.hypot(p[0] / semi[0], p[1] / semi[1], p[2] / semi[2]);
        expect(r).toBeGreaterThan(0.75);
        expect(r).toBeLessThan(1.4);
      }
    });
  });
});
