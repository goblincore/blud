import { describe, expect, it } from 'vitest';
import { CROWN, CROWN_MOTION } from './crown-flag';
import { SAW_WALL, SAW_WALL_MOTION, sawWallField, sawWallPeakHeight } from './saw-walls';
import { NEVER_SKIP, crossRef, packProud, woundProud } from './cross-bound.wgsl';
import { MAP_LEAN } from './lean-walk.wgsl';

const RIM = 0.3;
describe('woundProud', () => {
  it('is nothing for a body with no wounds', () => {
    expect(woundProud({ radii: [] }, 0, RIM)).toEqual({ margin: 0, scale: 0 });
  });
  it('covers a crater rim, and a torn one more', () => {
    const plain = woundProud({ radii: [0.1] }, 1, RIM, 'splash');
    expect(plain.scale).toBe(0);
    expect(plain.margin).toBeCloseTo(0.7 * 0.1 * RIM);
    expect(woundProud({ radii: [0.1], tears: [true] }, 1, RIM, 'splash').margin).toBeGreaterThan(plain.margin);
  });
  it('covers a crown at its peak height, for the wounds that wear one', () => {
    const r = 0.09, peak = r * (CROWN.height * CROWN_MOTION.peak + CROWN.thickBase);
    const p = woundProud({ radii: [r], crowns: [true] }, 1, RIM, 'splash');
    expect(p.scale).toBe(1);
    expect(p.margin).toBeGreaterThan(peak);
    expect(woundProud({ radii: [r], crowns: [true] }, 1, RIM, 'off').scale).toBe(0);
    expect(woundProud({ radii: [r], types: [1] }, 1, RIM, 'blast').scale).toBe(1);
    expect(woundProud({ radii: [r] }, 1, RIM, 'all').scale).toBe(1);
  });
  it('takes the largest wound, not the sum', () => {
    expect(woundProud({ radii: [0.1, 0.05, 0.02] }, 3, RIM, 'splash').margin).toBeCloseTo(0.7 * 0.1 * RIM);
  });
  it('reads only the wounds the row count covers', () => {
    expect(woundProud({ radii: [0.01, 5] }, 1, RIM, 'splash').margin).toBeLessThan(0.01);
  });

  // The claim the skip rests on: a wall met by a body whose fold is past max(b, 0) * scale + margin is itself past b.
  it('bounds the saw wall everywhere round a cut', () => {
    const kerf = 0.02, cut = { mid: [0, 0, 0] as [number, number, number], halfLen: 0.12, along: [1, 0, 0] as [number, number, number], inward: [0, 0, -1] as [number, number, number], kerf, sag: 0, seed: 3 };
    const p = woundProud({ radii: [0.12], cuts: [{ kerf, sawn: true }] }, 1, RIM, 'splash', true);
    expect(p.scale).toBe(2);
    expect(p.margin).toBeGreaterThan(sawWallPeakHeight(kerf));
    let nearest = Infinity;
    for (const age of [SAW_WALL_MOTION.rise, 1]) for (let x = -0.14; x <= 0.14; x += 0.007) for (let y = -0.12; y <= 0.12; y += 0.006) for (let z = 0; z <= 0.2; z += 0.004) {
      const { d } = sawWallField([x, y, z], z, cut, age, 1);
      nearest = Math.min(nearest, d);
      // Skipped at every bound b the rule allows for this fold (z): the wall must not beat b.
      const b = (z - p.margin) * SAW_WALL.lipschitz;
      if (b >= 0) expect(d).toBeGreaterThanOrEqual(b);
    }
    expect(nearest).toBeLessThan(0);
  });
});

describe('packProud', () => {
  it('carries the scale in the integer and the margin in the fraction', () => {
    expect(packProud({ margin: 0.25, scale: 2 })).toBe(2.25);
    expect(packProud({ margin: 0, scale: 0 })).toBe(0);
  });
  it('refuses to skip a body whose margin does not fit', () => {
    expect(packProud({ margin: 1.2, scale: 1 })).toBe(NEVER_SKIP);
  });
});

describe('the walk', () => {
  it('skips a losing slot before its carves and wounds, in both lean maps', () => {
    for (const fn of MAP_LEAN.split(/(?=fn map)/).filter(s => s.startsWith('fn map'))) {
      expect(fn.indexOf('if (d > crossB) { continue; }')).toBeGreaterThan(0);
      expect(fn.indexOf('if (d > crossB) { continue; }')).toBeLessThan(fn.indexOf('applyCarves('));
    }
  });
  it('undoes the walls\' slope for a surface tap\'s displacement too', () => {
    const text = crossRef(true, 'wc', 'noise');
    expect(text.indexOf('crossB = dUnion + noise;')).toBeGreaterThan(0);
    expect(text).toContain('max(crossB, 0.0) * scale');
  });
  it('reads the record only for a wounded slot', () => {
    expect(crossRef(false, 'wc')).not.toContain('proud');
    expect(crossRef(true, 'wc')).toContain('proud');
  });
});
