// src/lab/sdf-zombie/webgpu/crown-rule.test.ts
import { describe, expect, it } from 'vitest';
import { CROWN_LOGIC, crownRuleConfig, shotHash01, splashCrowns, type SplashHit } from './crown-rule';

const square: SplashHit = { shotId: 7, dir: [0, 0, -1], normal: [0, 0, 1], rangeM: 3, craterReach: Infinity };

describe('crown rule', () => {
  it('reads ?crownrule and ?crownchance, logic by default', () => {
    expect(crownRuleConfig('')).toEqual({ rule: 'logic', chance: 0.5 });
    expect(crownRuleConfig('?crownrule=always')).toMatchObject({ rule: 'always' });
    expect(crownRuleConfig('?crownrule=chance&crownchance=0.3')).toEqual({ rule: 'chance', chance: 0.3 });
    expect(crownRuleConfig('?crownrule=logic')).toMatchObject({ rule: 'logic' });
    expect(crownRuleConfig('?crownrule=nonsense&crownchance=7')).toEqual({ rule: 'logic', chance: 1 });
  });

  it('always: every splash round crowns, however it lands', () => {
    expect(splashCrowns({ ...square, normal: [1, 0, 0], craterReach: 0 }, { rule: 'always', chance: 0 })).toBe(true);
  });

  it('chance: about the asked share of rounds, the same answer for the same shot every time', () => {
    const cfg = { rule: 'chance' as const, chance: 0.3 };
    let n = 0;
    for (let id = 0; id < 4000; id++) if (splashCrowns({ ...square, shotId: id }, cfg)) n++;
    expect(n / 4000).toBeGreaterThan(0.26);
    expect(n / 4000).toBeLessThan(0.34);
    expect(splashCrowns({ ...square, shotId: 123 }, cfg)).toBe(splashCrowns({ ...square, shotId: 123 }, cfg));
    for (let id = 0; id < 100; id++) { const h = shotHash01(id); expect(h).toBeGreaterThanOrEqual(0); expect(h).toBeLessThan(1); }
    expect(splashCrowns(square, { rule: 'chance', chance: 0 })).toBe(false);
    expect(splashCrowns(square, { rule: 'chance', chance: 1 })).toBe(true);
  });

  it('logic: a square, close round into fresh flesh crowns', () => {
    expect(splashCrowns(square, { rule: 'logic', chance: 0 })).toBe(true);
  });

  it('logic: a glancing round does not', () => {
    const glance = { ...square, normal: [Math.sin(1.2), 0, Math.cos(1.2)] as [number, number, number] };
    expect(Math.cos(1.2)).toBeLessThan(CROWN_LOGIC.minCos);
    expect(splashCrowns(glance, { rule: 'logic', chance: 0 })).toBe(false);
  });

  it('logic: a round from beyond its range does not; one with no recorded range is judged on the rest', () => {
    expect(splashCrowns({ ...square, rangeM: CROWN_LOGIC.maxRangeM + 1 }, { rule: 'logic', chance: 0 })).toBe(false);
    expect(splashCrowns({ ...square, rangeM: undefined }, { rule: 'logic', chance: 0 })).toBe(true);
  });

  it('logic: a round into an existing crater has nothing left to throw', () => {
    expect(splashCrowns({ ...square, craterReach: 0.3 }, { rule: 'logic', chance: 0 })).toBe(false);
    expect(splashCrowns({ ...square, craterReach: 1.5 }, { rule: 'logic', chance: 0 })).toBe(true);
  });
});
