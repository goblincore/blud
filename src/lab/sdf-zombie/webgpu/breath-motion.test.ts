import { describe, expect, it } from 'vitest';
import { BREATH, breathAt, breathWave } from './breath-motion';

describe('breathing', () => {
  it('goes in, out and rests, starting and ending empty', () => {
    expect(breathWave(0)).toBe(0);
    expect(breathWave(0.4)).toBe(1);
    expect(breathWave(0.9)).toBe(0);
    expect(breathWave(1)).toBe(0);
  });

  it('woken, it stops dead, then fills right up, then breathes faster', () => {
    const at = 12.3, held = breathAt(at, null);
    expect(breathAt(at + 1, at)).toBe(held);
    expect(breathAt(at + BREATH.heldS - 0.01, at)).toBe(held);
    expect(breathAt(at + BREATH.heldS + BREATH.gaspS, at)).toBeCloseTo(1, 5);
    expect(BREATH.awakeS).toBeLessThan(BREATH.asleepS);
  });

  it('never jumps, awake or asleep', () => {
    for (const woken of [null, 7.7]) {
      const v = Array.from({ length: 2400 }, (_, i) => breathAt(i / 60, woken));
      expect(Math.max(...v.slice(1).map((x, i) => Math.abs(x - v[i]!)))).toBeLessThan(0.04);
      expect(Math.min(...v)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...v)).toBeLessThanOrEqual(1);
    }
  });
});
