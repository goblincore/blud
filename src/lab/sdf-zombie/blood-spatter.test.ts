import { describe, expect, it } from 'vitest';
import { FLOOR_MIN_NY, SPATTER, mergeSpatter, spatterHash, spatterStamp, surfaceKind, type Landing } from './blood-spatter';
import { dot, len } from './vec';

/** A landing; the default size is a big drop (over bigDrop), which always stamps, so shape tests are not thinned. */
const floorHit = (vel: [number, number, number], size = 0.2, burst = false): Landing =>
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
});

describe('who stamps', () => {
  it('burst pieces and big drops always stamp; smallShare (0.3) of the rest do', () => {
    expect(SPATTER.bigDrop).toBe(0.16); expect(SPATTER.smallShare).toBe(0.3);
    expect(spatterStamp(floorHit([0, -3, 0], 0.01, true), 7)).not.toBeNull();
    expect(spatterStamp(floorHit([0, -3, 0], SPATTER.bigDrop), 7)).not.toBeNull();
    // the game's wound drops (0.05..0.18 m) are mostly under bigDrop: they stamp by the share
    for (const size of [0.03, 0.1]) {
      let kept = 0;
      for (let n = 0; n < 3000; n++) if (spatterStamp(floorHit([0, -3, 0], size), n)) kept++;
      expect(kept).toBeGreaterThan(800); expect(kept).toBeLessThan(1000);
    }
  });
  it('is deterministic per landing number', () => {
    expect(spatterStamp(floorHit([1, -3, 0], 0.03), 42)).toEqual(spatterStamp(floorHit([1, -3, 0], 0.03), 42));
    expect(spatterHash(3, 1)).toBe(spatterHash(3, 1));
  });
});

describe('size and shape', () => {
  it('clamps drop and burst radii', () => {
    expect(spatterStamp(floorHit([0, -3, 0], 0.0001, true), 1)!.radius).toBe(SPATTER.burstRadius[0]);
    expect(spatterStamp(floorHit([0, -3, 0], 1, true), 1)!.radius).toBe(SPATTER.burstRadius[1]);
    expect(spatterStamp(floorHit([0, -3, 0], 1), 1)!.radius).toBe(SPATTER.dropRadius[1]);
  });
  it('a straight fall is a splat; a fast glancing slide is a streak along the slide', () => {
    const splat = spatterStamp(floorHit([0.2, -4, 0]), 1)!;
    expect(splat.shape).toBe('splat'); expect(splat.length).toBe(0);
    const streak = spatterStamp(floorHit([4, -1, 0]), 1)!;
    expect(streak.shape).toBe('streak');
    expect(streak.dir[0]).toBeCloseTo(1, 6);
    expect(streak.length).toBeGreaterThan(streak.radius);
  });
  it('streak length grows with speed and stops at maxStreak radii', () => {
    const slow = spatterStamp(floorHit([2, -1, 0]), 1)!, fast = spatterStamp(floorHit([6, -1, 0]), 1)!;
    expect(fast.length / fast.radius).toBeGreaterThan(slow.length / slow.radius);
    const wild = spatterStamp(floorHit([200, -1, 0]), 1)!;
    expect(wild.length / wild.radius).toBeCloseTo(SPATTER.maxStreak, 6);
  });
  it('a burst piece is always a streak of at least burstMinStreak radii, along its flight', () => {
    const s = spatterStamp(floorHit([0, -5, -0.5], 0.05, true), 3)!;
    expect(s.shape).toBe('streak');
    expect(s.length / s.radius).toBeGreaterThanOrEqual(SPATTER.burstMinStreak);
    expect(s.dir[2]).toBeCloseTo(-1, 6);
  });
  it('dir is a unit vector in the surface plane even with no slide', () => {
    const s = spatterStamp(floorHit([0, -4, 0]), 9)!;
    expect(len(s.dir)).toBeCloseTo(1, 6); expect(dot(s.dir, s.normal)).toBeCloseTo(0, 6);
  });
});

describe('mergeSpatter (the setSpatter seam)', () => {
  const fresh = () => ({ ...SPATTER, dropRadius: [...SPATTER.dropRadius] as [number, number], burstRadius: [...SPATTER.burstRadius] as [number, number] });
  it('copies known finite numbers and finite radius pairs, ignores everything else', () => {
    const t = fresh();
    const out = mergeSpatter(t, { bigDrop: 0.05, smallShare: NaN, maxStreak: '9', bogus: 1,
      dropRadius: [0.02, 0.08], burstRadius: [0.03, Infinity] } as never);
    expect(t.bigDrop).toBe(0.05); expect(t.smallShare).toBe(SPATTER.smallShare); expect(t.maxStreak).toBe(SPATTER.maxStreak);
    expect('bogus' in t).toBe(false);
    expect(t.dropRadius).toEqual([0.02, 0.08]); expect(t.burstRadius).toEqual(SPATTER.burstRadius);
    expect(mergeSpatter(t, { dropRadius: [0.01] } as never).dropRadius).toEqual([0.02, 0.08]);
    // a copy with copied arrays
    expect(out).not.toBe(t); expect(out.dropRadius).not.toBe(t.dropRadius); expect(out.bigDrop).toBe(0.05);
  });
  it('does not alias the caller\'s array', () => {
    const t = fresh(), pair: [number, number] = [0.02, 0.07];
    mergeSpatter(t, { dropRadius: pair }); pair[0] = 9;
    expect(t.dropRadius[0]).toBe(0.02);
  });
});
