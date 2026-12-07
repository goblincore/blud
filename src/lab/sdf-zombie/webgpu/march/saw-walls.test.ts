// src/lab/sdf-zombie/webgpu/march/saw-walls.test.ts
//
// THE SAW'S WALLS (saw-walls.ts). Text and arithmetic only; the GPU proof is scripts/chainsaw-gate.mjs.
import { describe, expect, it } from 'vitest';
import { CUT, CUT_SHADE } from '../../cut-wound';
import { SAW_CALIBRE, SAW_CUT } from '../saw-cut';
import { SAW_WALL, SAW_WALL_MOTION, sawAgeOverride, sawGlobals, sawTerm, sawWallGrowth, sawWallPeakHeight, sawWallReach, sawWallsOn, wallHitCapture } from './saw-walls';
import { ROW_WOUND_CUT, ROW_WOUND_FLAGS } from './layout';
import { crownHitCapture } from './crown-flag';
import { APPLY_WOUNDS, MARCH_TRACE_POST } from '../march.wgsl';

describe('the saw walls flag', () => {
  it('is on unless ?saw=plain', () => {
    expect(sawWallsOn('')).toBe(true);
    expect(sawWallsOn('?level=arena')).toBe(true);
    expect(sawWallsOn('?saw=plain')).toBe(false);
    expect(sawWallsOn('?saw=walls')).toBe(true);
  });
  it('?sawage pins the age for stills', () => {
    expect(sawAgeOverride('')).toBeNull();
    expect(sawAgeOverride('?sawage=0.6')).toBe(0.6);
    expect(sawAgeOverride('?sawage=-1')).toBeNull();
    expect(sawAgeOverride('?sawage=x')).toBeNull();
  });
});

describe('the rise and settle', () => {
  it('starts at nothing, overshoots to at most peak, and settles at 1', () => {
    expect(sawWallGrowth(0)).toBe(0);
    let top = 0;
    for (let t = 0; t <= 3; t += 0.005) top = Math.max(top, sawWallGrowth(t));
    expect(top).toBeGreaterThan(1.1);
    expect(top).toBeLessThanOrEqual(SAW_WALL_MOTION.peak + 1e-9);
    expect(sawWallGrowth(3)).toBeCloseTo(1, 3);
  });
});

describe('the reach', () => {
  it('the tallest wall is a few centimetres at the saw\'s kerf', () => {
    const h = sawWallPeakHeight(SAW_CALIBRE.kerf);
    expect(h).toBeGreaterThan(0.05);
    expect(h).toBeLessThan(0.09);
  });
  it('at its peak the wall stays inside the cut\'s own reach (2 half-lengths) for every saw cut', () => {
    // A saw cut's half-length runs from the still slot's to CUT.maxLen's; stampCut clamps the kerf to the half-length.
    for (let half = SAW_CUT.startLen / 2; half <= CUT.maxLen / 2 + 1e-9; half += 0.005) {
      const kerf = Math.min(SAW_CALIBRE.kerf, CUT_SHADE.kerfPerHalfLen * half);
      expect(sawWallReach(half, kerf), `half ${half.toFixed(3)}`).toBeLessThan(2 * half * 0.92);   // 8% margin
    }
  });
});

describe('the generated WGSL', () => {
  it('off: nothing, and the hit capture is the crown\'s own text', () => {
    expect(sawTerm(false)).toBe('');
    expect(sawGlobals(false)).toBe('');
    expect(wallHitCapture('off', false)).toBe('');
    expect(wallHitCapture('splash', false)).toBe(crownHitCapture('splash'));
  });
  it('the term reads the sawn and live bits and blends the wall in', () => {
    const t = sawTerm(true);
    expect(t).toContain('(i32(wFlags.x) & 128) != 0');
    expect(t).toContain('(i32(wFlags.x) & 256) != 0');
    expect(t).toContain('d = smin(d, swW.x, swK);');
    expect(t).toContain('gWoundAmp[u32(owner)]');
  });
  it('the globals define the wall and its post-hit test over sawn cut rows only', () => {
    const g = sawGlobals(true);
    expect(g).toContain('fn sawWall(');
    expect(g).toContain('fn sawAtHit(');
    expect(g).toContain(`${ROW_WOUND_CUT} + gBand`);
    expect(g).toContain(`${ROW_WOUND_FLAGS} + gBand`);
    expect(g).toContain('& 160) != 160');          // cut (32) and sawn (128), both
  });
  it('the capture: the saw alone, or the nearer of the saw\'s and the crown\'s', () => {
    const s = wallHitCapture('off', true);
    expect(s).toContain('let crwAt = sawAtHit(');
    expect(s).toContain('let crwHit =');
    expect(s).not.toContain('crownAtHit');
    const both = wallHitCapture('splash', true);
    expect(both).toContain('crownAtHit(');
    expect(both).toContain('sawAtHit(');
    expect(both.match(/let crwHit =/g)).toHaveLength(1);
  });
  it('the lobe and finger noise is seeded by nothing a regrow changes (not the half-length, which grows 30 times a second in a drag)', () => {
    const g = sawGlobals(true);
    const noise = g.split('\n').filter(l => l.includes('noise3('));
    expect(noise).toHaveLength(1);
    expect(noise[0]).not.toMatch(/\bw\.w\b|swHalf/);
    expect(noise[0]).toContain('swSeed');
    // The seed is the owning part's primitive span (flags.z): the same on every rewrite of one cut.
    expect(g).toContain('wCut, wFlags.z, select(');
    expect(sawTerm(true)).toContain('wCut, wFlags.z, select(');
  });
  it('every let it declares is prefixed sw (no clash with the cut branch\'s names)', () => {
    const names = [...(sawTerm(true) + sawGlobals(true)).matchAll(/\b(?:let|var) (\w+)/g)].map(m => m[1]!);
    expect(names.length).toBeGreaterThan(10);
    for (const n of names) expect(n.startsWith('sw') || n === 'best' || n === 'i' || n === 'n' || n.startsWith('w'), n).toBe(true);
  });
});

describe('spliced into the march (the default build)', () => {
  it('the cut branch blends the walls in before it continues, and the wall is defined after applyWounds', () => {
    const at = APPLY_WOUNDS.indexOf('THE SAW\'S WALLS');
    expect(at).toBeGreaterThan(APPLY_WOUNDS.indexOf(`& 32) != 0`));
    expect(APPLY_WOUNDS.indexOf('continue;', at)).toBeGreaterThan(at);
    expect(APPLY_WOUNDS).toContain('fn sawWall(');
  });
  it('the trace reads the walls at the hit', () => {
    expect(MARCH_TRACE_POST).toContain('sawAtHit(');
    expect(MARCH_TRACE_POST).toContain('if (crwHit)');
  });
});
