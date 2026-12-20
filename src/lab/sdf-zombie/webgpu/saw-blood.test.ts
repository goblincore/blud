import { describe, it, expect } from 'vitest';
import { FLAIL_BLOOD } from './flail-blood';
import { SAW_BLOOD, chainBloodScroll, makeSawBlood, soakBlood, stepBlood } from './chainsaw/blood';

describe('blood on the saw', () => {
  it('starts clean', () => expect(makeSawBlood().level).toBe(0));
  it('soaks while the chain is in a cut, by time not by frames', () => {
    const a = makeSawBlood(), b = makeSawBlood();
    soakBlood(a, 1);
    for (let i = 0; i < 60; i++) soakBlood(b, 1 / 60);
    expect(a.level).toBeCloseTo(SAW_BLOOD.perSec, 6);
    expect(b.level).toBeCloseTo(a.level, 6);
  });
  it('is full after a few seconds of grinding and stops there', () => {
    const b = makeSawBlood();
    soakBlood(b, 10);
    expect(b.level).toBe(1);
  });
  it('ignores a bad step', () => {
    const b = makeSawBlood();
    soakBlood(b, -1); soakBlood(b, NaN); soakBlood(b, Infinity);
    expect(b.level).toBe(0);
  });
  it('dries as the flail does', () => {
    const b = makeSawBlood();
    soakBlood(b, 10);
    stepBlood(b, 10);
    expect(b.level).toBeCloseTo(Math.exp(-10 / FLAIL_BLOOD.tauSec), 6);
  });
});

describe('chainBloodScroll', () => {
  const cellAt = (uvx: number, chainU: number, loop: number) => ((Math.floor(uvx + chainBloodScroll(chainU, loop)) % loop) + loop) % loop;
  it('stays in (0, loop] however far the chain has run', () => {
    for (const loop of [1, 7, 40]) for (const u of [0, 0.25, 1, 6.999, 7, 39.5, 40, 1234.5, 1e6 + 0.5]) {
      const s = chainBloodScroll(u, loop);
      expect(s).toBeGreaterThan(0);
      expect(s).toBeLessThanOrEqual(loop);
    }
  });
  it('is the loop\'s length at rest and each time the chain comes round', () => {
    expect(chainBloodScroll(0, 40)).toBe(40);
    expect(chainBloodScroll(80, 40)).toBe(40);
  });
  it('the cell under a point is link floor(u - chainU) of the loop', () => {
    const loop = 40;
    for (const uvx of [0.5, 3.5, 39.5]) for (const u of [0, 5, 38.25, 77]) {
      expect(cellAt(uvx, u, loop)).toBe(((Math.floor(uvx - u) % loop) + loop) % loop);
    }
  });
  it('a link keeps its roll as it rides: one repeat of chain later it is drawn one cell on', () => {
    const loop = 40;
    // The chain texture's offset is -chainU (game-chainsaw.ts updateRig): what was sampled at u is sampled at u + 1.
    for (const uvx of [0.5, 3.5, 38.5]) for (const u of [0, 5, 38, 77]) {
      expect(cellAt(uvx + 1, u + 1, loop)).toBe(cellAt(uvx, u, loop));
    }
  });
  it('a whole loop of chain puts every link back where it was', () => {
    for (const uvx of [0.5, 12.5]) expect(cellAt(uvx, 13 + 40, 40)).toBe(cellAt(uvx, 13, 40));
  });
});
