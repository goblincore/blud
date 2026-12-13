import { describe, expect, it } from 'vitest';
import { FLOOR_MIN_NY, PAINT_MIN_NY, SPATTER, mergeSpatter, spatterHash, spatterStamp, surfaceKind, type Landing } from './blood-spatter';
import { createStains, depositStain } from './blood-surface';
import { dot, len } from './vec';

const floorHit = (vel: [number, number, number], size = 0.05, burst = false): Landing =>
  ({ pos: [0.2, 0, 0.3], normal: [0, 1, 0], vel, size, burst });

describe('surface kind', () => {
  it('sorts normals into floor, wall, other and ceiling', () => {
    expect(surfaceKind([0, 1, 0])).toBe('floor');
    expect(surfaceKind([0, -1, 0])).toBe('ceiling');
    expect(surfaceKind([1, 0, 0])).toBe('wall');
    expect(surfaceKind([0, 0.2, -0.98])).toBe('wall');
    expect(surfaceKind([0.6, 0.6, 0.53])).toBe('other');
    expect(surfaceKind([0.6614, 0.75, 0])).toBe('other'); // 0.7..0.8 is no longer floor
    expect(FLOOR_MIN_NY).toBe(0.8);
    expect(surfaceKind([0, 0.81, 0.586])).toBe('floor');
  });
  it('paints only near-flat floor: PAINT_MIN_NY 0.995 (about 5.7 degrees)', () => {
    expect(PAINT_MIN_NY).toBe(0.995); expect(PAINT_MIN_NY).toBeGreaterThan(FLOOR_MIN_NY);
    expect(Math.cos((10 * Math.PI) / 180)).toBeLessThan(PAINT_MIN_NY);
    expect(Math.cos((5 * Math.PI) / 180)).toBeGreaterThanOrEqual(PAINT_MIN_NY);
  });
});

describe('who stamps', () => {
  it('every landing stamps: small drops, big drops and burst pieces (no thinning)', () => {
    for (let n = 0; n < 200; n++) {
      expect(spatterStamp(floorHit([0, -3, 0], 0.01), n)).not.toBeNull();
      expect(spatterStamp(floorHit([0, -3, 0], 0.2), n)).not.toBeNull();
      expect(spatterStamp(floorHit([0, -3, 0], 0.01, true), n)).not.toBeNull();
    }
  });
  it('is deterministic per landing number', () => {
    expect(spatterStamp(floorHit([1, -3, 0], 0.03), 42)).toEqual(spatterStamp(floorHit([1, -3, 0], 0.03), 42));
    expect(spatterHash(3, 1)).toBe(spatterHash(3, 1));
    const seed = spatterStamp(floorHit([0, -3, 0]), 7).seed;
    expect(seed).toBeGreaterThanOrEqual(0); expect(seed).toBeLessThan(1);
  });
});

describe('size and look (the old stain rules)', () => {
  it('radius is clamp(size x 2.8 + |v| x 0.009, 0.075, 0.34); width 1.15 r wet, height r', () => {
    const s = spatterStamp(floorHit([0, -4, 0], 0.05), 1);
    const r = 0.05 * 2.8 + 4 * 0.009;
    expect(s.look).toBe('wet'); expect(s.height).toBeCloseTo(r, 12); expect(s.width).toBeCloseTo(r * 1.15, 12);
    expect(spatterStamp(floorHit([0, -1, 0], 0.001), 1).height).toBe(0.075);
    expect(spatterStamp(floorHit([0, -1, 0], 1), 1).height).toBe(0.34);
    expect(SPATTER.radius).toEqual([0.075, 0.34]);
  });
  it('burst pieces are sized by the same rule (the old stains ignored the flag)', () => {
    expect(spatterStamp(floorHit([0, -4, 0], 0.05, true), 1)).toEqual(spatterStamp(floorHit([0, -4, 0], 0.05, false), 1));
  });
  it('a fast glancing slide is a smear 2.4 r wide along the slide; a straight fall is wet', () => {
    const smear = spatterStamp(floorHit([4, -1, 0]), 1);
    expect(smear.look).toBe('smear'); expect(smear.dir[0]).toBeCloseTo(1, 6);
    expect(smear.width / smear.height).toBeCloseTo(2.4, 12);
    expect(spatterStamp(floorHit([0.2, -4, 0]), 1).look).toBe('wet');
    // the rule's edges: slide over 2.5 m/s AND over 1.3 x the speed into the floor
    expect(spatterStamp(floorHit([2.4, -0.1, 0]), 1).look).toBe('wet');
    expect(spatterStamp(floorHit([3, -2.4, 0]), 1).look).toBe('wet');
    expect(spatterStamp(floorHit([3, -2.2, 0]), 1).look).toBe('smear');
  });
  it('matches depositStain\'s style and size for the same landing', () => {
    for (const vel of [[0, -4, 0], [4, -1, 0], [3, -2.2, 1], [0.5, -9, 0]] as [number, number, number][]) {
      for (const size of [0.01, 0.05, 0.12]) {
        const old = depositStain(createStains(), { pos: [0, 0, 0], normal: [0, 1, 0], receiver: 0, t: 0 }, vel, size);
        const s = spatterStamp({ pos: [0, 0, 0], normal: [0, 1, 0], vel, size, burst: false }, 1);
        expect(s.look).toBe(old.look); expect(s.width).toBeCloseTo(old.width, 12); expect(s.height).toBeCloseTo(old.height, 12);
      }
    }
  });
  it('a forced look overrides the rule', () => {
    const s = spatterStamp(floorHit([0, -4, 0]), 1, SPATTER, 'smear');
    expect(s.look).toBe('smear'); expect(s.width / s.height).toBeCloseTo(2.4, 12);
    expect(spatterStamp(floorHit([4, -1, 0]), 1, SPATTER, 'wet').look).toBe('wet');
  });
  it('dir is a unit vector in the surface plane even with no slide', () => {
    const s = spatterStamp(floorHit([0, -4, 0]), 9);
    expect(len(s.dir)).toBeCloseTo(1, 6); expect(dot(s.dir, s.normal)).toBeCloseTo(0, 6);
  });
});

describe('mergeSpatter (the setSpatter seam)', () => {
  const fresh = () => ({ ...SPATTER, radius: [...SPATTER.radius] as [number, number] });
  it('copies known finite numbers and finite pairs, ignores everything else', () => {
    const t = fresh();
    const out = mergeSpatter(t, { smearSpeed: 3, smearRatio: NaN, sizeMul: '9', bogus: 1, radius: [0.05, 0.4] } as never);
    expect(t.smearSpeed).toBe(3); expect(t.smearRatio).toBe(SPATTER.smearRatio); expect(t.sizeMul).toBe(SPATTER.sizeMul);
    expect('bogus' in t).toBe(false);
    expect(t.radius).toEqual([0.05, 0.4]);
    expect(mergeSpatter(t, { radius: [0.01, Infinity] } as never).radius).toEqual([0.05, 0.4]);
    expect(mergeSpatter(t, { radius: [0.01] } as never).radius).toEqual([0.05, 0.4]);
    expect(out).not.toBe(t); expect(out.radius).not.toBe(t.radius); expect(out.smearSpeed).toBe(3);
  });
  it('does not alias the caller\'s array', () => {
    const t = fresh(), pair: [number, number] = [0.02, 0.07];
    mergeSpatter(t, { radius: pair }); pair[0] = 9;
    expect(t.radius[0]).toBe(0.02);
  });
});
