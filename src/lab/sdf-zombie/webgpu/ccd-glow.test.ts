import { describe, expect, it } from 'vitest';
import { CCD, burnInTrail, ccdSmear, plasmaFlicker } from './ccd-glow';

describe('a light too strong for the camera', () => {
  it('flickers without ever going out, and two lights are out of step', () => {
    const at = (phase: number) => Array.from({ length: 240 }, (_, i) => plasmaFlicker(i / 60, phase));
    const a = at(0), levels = a.map(f => f.level);
    expect(Math.min(...levels)).toBeGreaterThanOrEqual(1 - CCD.flicker);
    expect(Math.max(...levels)).toBeLessThanOrEqual(1);
    expect(Math.max(...levels) - Math.min(...levels)).toBeGreaterThan(CCD.flicker * .6);
    for (const f of a) expect(Math.abs(f.width - 1)).toBeLessThanOrEqual(CCD.shimmer + 1e-9);
    expect(at(2).some((f, i) => Math.abs(f.level - levels[i]!) > .1)).toBe(true);
  });
  it('smears only past the sensor\'s limit, and more the brighter it is', () => {
    expect(ccdSmear(CCD.smearFrom)).toBeNull();
    expect(ccdSmear(1)!.reachM).toBeCloseTo(CCD.smearM);
    expect(ccdSmear(.7)!.reachM).toBeLessThan(ccdSmear(1)!.reachM);
  });
  it('leaves dimming copies behind it, none from before it set out', () => {
    const t = burnInTrail([0, 1, 5], [0, 0, 9], 1);
    expect(t).toHaveLength(CCD.ghosts);
    t.forEach((g, i) => { expect(g.at[2]).toBeCloseTo(5 - 9 * CCD.ghostSec * (i + 1)); if (i) expect(g.level).toBeLessThan(t[i - 1]!.level); });
    expect(burnInTrail([0, 1, 5], [0, 0, 9], CCD.ghostSec * 1.5)).toHaveLength(1);
  });
});
