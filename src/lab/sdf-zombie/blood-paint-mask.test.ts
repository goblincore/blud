import { describe, expect, it } from 'vitest';
import { MASK_BANK, MASK_REACH, bucketSeed, maskBankSize, maskSprite, maskSpriteJob, maskRows, maskValue, rasteriseMask, sampleSprite, sbHash, sbMask, sbThickness } from './blood-paint-mask';

const ss = (e0: number, e1: number, x: number) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };

describe('the sbMask port', () => {
  it('hashes as the WGSL does', () => {
    expect(sbHash(0)).toBeCloseTo((Math.sin(11.7) * 43758.5453) % 1 + (Math.sin(11.7) < 0 ? 1 : 0), 9);
    for (const x of [0.3, 17, 117.37]) { expect(sbHash(x)).toBeGreaterThanOrEqual(0); expect(sbHash(x)).toBeLessThan(1); }
  });
  it('is full at the centre and empty past the satellites (|p| > 0.92), any seed', () => {
    for (const seed of [0, 0.13, 0.5, 0.91]) {
      expect(sbMask(0, 0, seed, 0)).toBe(1); expect(sbMask(0, 0, seed, 1)).toBe(1);
      for (let k = 0; k < 32; k++) expect(sbMask(Math.cos(k) * 0.93, Math.sin(k) * 0.93, seed, 0)).toBe(0);
    }
  });
  it('is 0.5 on the ragged rim, hand-evaluated, where no satellite or finger reaches', () => {
    const seed = 0.37;
    const dirs = Array.from({ length: 12 }, (_, i) => sbHash(seed * 117 + i * 3.7) * 6.283185);
    let checked = 0;
    for (let k = 0; k < 64; k++) {
      const ang = (k / 64) * Math.PI * 2 - Math.PI;
      // more than 0.2 rad from every satellite's direction: fingers (0.035 across) and satellites (r >= 0.54,
      // radius <= 0.069) do not reach the rim there
      if (dirs.some(a => Math.abs(Math.atan2(Math.sin(ang - a), Math.cos(ang - a))) < 0.2)) continue;
      const rim = 0.47 + 0.06 * Math.sin(ang * 5 + seed * 30) + 0.05 * Math.sin(ang * 9 - seed * 17) + 0.025 * Math.sin(ang * 17);
      expect(sbMask(Math.cos(ang) * rim, Math.sin(ang) * rim, seed, 0)).toBeCloseTo(0.5, 6);
      expect(sbMask(Math.cos(ang) * (rim + 0.02), Math.sin(ang) * (rim + 0.02), seed, 0)).toBe(0);
      checked++;
    }
    expect(checked).toBeGreaterThan(5);
  });
  it('the smear body, hand-evaluated at p = (0.7, 0), seed 0', () => {
    const streak = 0.7 + 0.3 * Math.sin(Math.sin(0.7 * 7));
    const across = Math.abs(0.025 * Math.sin(0.7 * 9));
    const body = (1 - ss(0.5, 0.85, 0.7)) * (1 - ss(0.2 * streak, 0.29 * streak, across));
    expect(body).toBeCloseTo(0.3936, 3);
    // coverage x 0.35 can be at most 0.35, under the body here, so the smear mask is the body
    expect(sbMask(0.7, 0, 0, 1)).toBeCloseTo(body, 9);
  });
  it('the thickness profile: 1 - |p (1, 1 + smear)| x 1.7', () => {
    expect(sbThickness(0.3, 0, 0)).toBeCloseTo(0.49, 9);
    expect(sbThickness(0, 0.2, 1)).toBeCloseTo(0.32, 9);
    expect(sbThickness(0.9, 0, 0)).toBe(0);
    expect(maskValue(0, 0, 0.4, 'wet')).toBe(1);
    expect(maskValue(0.3, 0, 0.4, 'wet')).toBeCloseTo(0.55 + 0.45 * 0.49, 9);
  });
  it('throws satellites outside the rim for some seed', () => {
    let outside = 0;
    for (const seed of [0.1, 0.3, 0.5, 0.7, 0.9]) for (let k = 0; k < 720; k++) for (const r of [0.66, 0.72, 0.78, 0.84]) {
      if (sbMask(Math.cos(k / 114.6) * r, Math.sin(k / 114.6) * r, seed, 0) > 0.5) outside++;
    }
    expect(outside).toBeGreaterThan(0);
  });
});

describe('the sprite bank', () => {
  it('buckets seeds and fills lazily, one sprite per bucket and look', () => {
    expect(bucketSeed(0)).toBeCloseTo(0.5 / MASK_BANK.buckets, 12);
    expect(bucketSeed(0.999)).toBeCloseTo((MASK_BANK.buckets - 0.5) / MASK_BANK.buckets, 12);
    const before = maskBankSize();
    const a = maskSprite(0.401, 'wet');
    expect(maskSprite(bucketSeed(0.401), 'wet')).toBe(a);
    expect(maskSprite(0.401, 'smear')).not.toBe(a);
    expect(maskBankSize()).toBeLessThanOrEqual(before + 2);
    expect(a.data.length).toBe(MASK_BANK.size ** 2);
  });
  it('rasterising a band of rows at a time gives the whole-sprite result', () => {
    const N = 40, whole = rasteriseMask(0.31, 'smear', N), job = maskRows(0.31, 'smear', N);
    for (const [a, b] of [[0, 3], [3, 4], [4, 17], [17, 100]] as const) job.rows(a, b);
    expect(Array.from(job.data)).toEqual(Array.from(whole));
  });
  it('the paint warm-up builds every sprite, so stamping never rasterises after it', async () => {
    const { warmPaint } = await import('./blood-paint');
    warmPaint();
    expect(maskBankSize()).toBe(MASK_BANK.buckets * 2);
    for (let k = 0; k < 200; k++) { maskSprite((k * 0.6180339) % 1, k % 2 ? 'wet' : 'smear'); }
    maskSprite(0, 'wet'); maskSprite(0.99999, 'smear');
    expect(maskBankSize()).toBe(MASK_BANK.buckets * 2);
    expect(maskSpriteJob(0, 'wet')).toBeNull(); // already built: no job
    expect(maskBankSize()).toBe(MASK_BANK.buckets * 2);
  });
  it('rasterises exactly maskValue at the texel centres', () => {
    for (const look of ['wet', 'smear'] as const) for (const seed of [0.03, 0.47, 0.97]) {
      const N = 48, data = rasteriseMask(seed, look, N);
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        expect(data[y * N + x]).toBeCloseTo(maskValue(-1 + ((x + 0.5) * 2) / N, -1 + ((y + 0.5) * 2) / N, seed, look), 6);
      }
    }
  });
  it('a sprite matches the direct mask within 0.05 away from the rim (all but a rare streak dip, within 0.1)', () => {
    for (const look of ['wet', 'smear'] as const) for (const seed of [0.05, 0.62]) {
      const sp = maskSprite(seed, look), s = sp.seed, h = 2 / MASK_BANK.size;
      let checked = 0, over = 0;
      for (let k = 0; k < 4000; k++) {
        const px = Math.sin(k * 12.9898) * 0.98, py = Math.sin(k * 78.233) * 0.98, v = maskValue(px, py, s, look);
        const near: number[] = [];
        for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) near.push(maskValue(px + (i * h) / 2, py + (j * h) / 2, s, look));
        if (Math.max(...near) - Math.min(...near) > 0.05) continue; // an edge: within a texel of the rim
        const e = Math.abs(sampleSprite(sp, px, py) - v);
        // the smear's fine streaks (sin(p.y x 109), 3.7 texels a wave at 128) can slip a dip between the probes
        expect(e).toBeLessThan(0.1);
        if (e >= 0.05) over++;
        checked++;
      }
      expect(checked).toBeGreaterThan(3000);
      expect(over / checked).toBeLessThan(0.002);
    }
  });
  it('every sprite is empty past MASK_REACH', () => {
    for (const look of ['wet', 'smear'] as const) for (let b = 0; b < MASK_BANK.buckets; b++) {
      const sp = maskSprite((b + 0.5) / MASK_BANK.buckets, look);
      for (let k = 0; k < 256; k++) for (const r of [MASK_REACH, 0.97, 1.2]) {
        expect(sampleSprite(sp, Math.cos(k / 40.7) * r, Math.sin(k / 40.7) * r)).toBe(0);
      }
    }
  });
  it('samples 0 outside [-1, 1]^2', () => {
    const sp = maskSprite(0.2, 'wet');
    expect(sampleSprite(sp, 1.01, 0)).toBe(0); expect(sampleSprite(sp, 0, -1.2)).toBe(0);
    expect(sampleSprite(sp, 0, 0)).toBeGreaterThan(0.95);
  });
});
