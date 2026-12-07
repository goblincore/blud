import { describe, it, expect } from 'vitest';
import { FLAIL_BLOOD } from './flail-blood';
import { SAW_BLOOD, makeSawBlood, soakBlood, stepBlood } from './saw-blood';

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
