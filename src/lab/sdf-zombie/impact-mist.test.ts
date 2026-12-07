// src/lab/sdf-zombie/impact-mist.test.ts
import { describe, it, expect } from 'vitest';
import {
  IMPACT_MIST, IMPACT_MIST_MAX_PUFFS, buildImpactMist, buildImpactMistPuffs, impactMistDensityCpu,
  impactMistEnvelope, impactMistStrength, type ImpactMistEventIn,
} from './impact-mist';
import { BLOOD_SHEET_SHADE } from './blood-sheet-shade';
import { BLOOD_SHEET_TUNING } from './blood-sheet-cards';

const ev = (time: number, strength = 1, seed = 12345): ImpactMistEventIn =>
  ({ origin: [0, 1.35, 0.55], direction: [0, 0, 1], seed, time, strength });

describe('impact mist — the envelope', () => {
  it('is there with the hit: full opacity inside bloomSec, and nothing before it', () => {
    expect(impactMistEnvelope(0, false).opacity).toBe(0);
    expect(impactMistEnvelope(-1, true).opacity).toBe(0);
    expect(IMPACT_MIST.bloomSec).toBeLessThanOrEqual(0.05);
    expect(impactMistEnvelope(IMPACT_MIST.bloomSec, false).opacity).toBeCloseTo(IMPACT_MIST.opacity, 6);
    expect(impactMistEnvelope(IMPACT_MIST.bloomSec, true).opacity).toBeCloseTo(IMPACT_MIST.frontOpacity, 6);
  });

  it('hangs for a few tenths of a second, then is gone by its life', () => {
    expect(impactMistEnvelope(IMPACT_MIST.holdSec, false).opacity).toBeCloseTo(IMPACT_MIST.opacity, 6);
    expect(impactMistEnvelope(0.3, false).opacity).toBeGreaterThan(IMPACT_MIST.opacity * 0.4);
    expect(impactMistEnvelope(IMPACT_MIST.lifeSec, false).opacity).toBe(0);
    expect(IMPACT_MIST.lifeSec).toBeGreaterThan(0.4);
    expect(IMPACT_MIST.lifeSec).toBeLessThan(1.15);                    // inside the splash event's own life
    let last = Infinity;
    for (let t = IMPACT_MIST.holdSec; t <= IMPACT_MIST.lifeSec; t += 0.01) {
      const o = impactMistEnvelope(t, false).opacity;
      expect(o).toBeLessThanOrEqual(last + 1e-12); last = o;
    }
  });

  it('the front veil covers the first tenth of a second and is gone well before the cloud', () => {
    expect(impactMistEnvelope(0.1, true).opacity).toBeGreaterThan(IMPACT_MIST.frontOpacity * 0.5);
    expect(impactMistEnvelope(IMPACT_MIST.frontLifeSec, true).opacity).toBe(0);
    expect(IMPACT_MIST.frontLifeSec).toBeLessThan(IMPACT_MIST.lifeSec * 0.5);
  });

  it('swells from its birth size toward its full size, never shrinking', () => {
    let last = 0;
    for (let t = 0.001; t < 1; t += 0.02) {
      const s = impactMistEnvelope(t, false).size;
      expect(s).toBeGreaterThan(last); last = s;
      expect(s).toBeGreaterThanOrEqual(IMPACT_MIST.size0);
      expect(s).toBeLessThan(IMPACT_MIST.size1);
    }
  });
});

describe('impact mist — the puffs of an event', () => {
  it('is a pure function of the event: same in, same out, and the seed changes it', () => {
    expect(buildImpactMistPuffs(ev(0.2))).toEqual(buildImpactMistPuffs(ev(0.2)));
    expect(buildImpactMistPuffs(ev(0.2, 1, 7))).not.toEqual(buildImpactMistPuffs(ev(0.2)));
  });

  it('draws nothing at strength 0, before the hit, or once it has faded', () => {
    expect(buildImpactMistPuffs(ev(0.2, 0))).toEqual([]);
    expect(buildImpactMistPuffs(ev(0.2, NaN))).toEqual([]);
    expect(buildImpactMistPuffs(ev(0))).toEqual([]);
    expect(buildImpactMistPuffs(ev(IMPACT_MIST.lifeSec + 0.01))).toEqual([]);
  });

  it('has back and front puffs early, and only back puffs once the veil has gone', () => {
    const early = buildImpactMistPuffs(ev(0.05));
    expect(early.filter((p) => !p.front)).toHaveLength(IMPACT_MIST.back);
    expect(early.filter((p) => p.front)).toHaveLength(IMPACT_MIST.front);
    const late = buildImpactMistPuffs(ev(0.4));
    expect(late.length).toBeGreaterThan(0);
    expect(late.every((p) => !p.front)).toBe(true);
  });

  it('starts on the wound and drifts out along the spray, slowing to a stop', () => {
    const along = (t: number) => { const b = buildImpactMistPuffs(ev(t)).filter((p) => !p.front); return b.reduce((a, p) => a + p.center[2] - 0.55, 0) / b.length; };
    expect(along(0.005)).toBeLessThan(0.02);
    expect(along(0.1)).toBeGreaterThan(0.05);
    expect(along(0.3)).toBeGreaterThan(along(0.1));
    expect(along(0.45) - along(0.3)).toBeLessThan(along(0.3) - along(0.1));
    expect(along(0.45)).toBeLessThan(IMPACT_MIST.reach * impactMistStrength(1).size);
  });

  it('sinks, but far slower than the liquid falls', () => {
    const y = (t: number) => { const b = buildImpactMistPuffs(ev(t)).filter((p) => !p.front); return b.reduce((a, p) => a + p.center[1], 0) / b.length; };
    expect(y(0.45)).toBeLessThan(y(0.2));
    expect(IMPACT_MIST.sink).toBeLessThan(BLOOD_SHEET_TUNING.fallGravity * 0.25);
  });

  it('follows the spray axis, whatever its length, and survives a zero direction', () => {
    const up = buildImpactMistPuffs({ ...ev(0.3), direction: [0, 9, 0] }).filter((p) => !p.front);
    expect(up.reduce((a, p) => a + p.center[1], 0) / up.length).toBeGreaterThan(1.35);
    for (const p of buildImpactMistPuffs({ ...ev(0.3), direction: [0, 0, 0] })) for (const c of p.center) expect(Number.isFinite(c)).toBe(true);
  });

  it('strength makes the cloud larger and denser, and opacity is capped', () => {
    const at = (s: number) => buildImpactMistPuffs(ev(0.1, s));
    const light = at(0.5), full = at(1), big = at(2);
    full.forEach((p, i) => {
      expect(p.size).toBeGreaterThan(light[i]!.size);
      expect(big[i]!.size).toBeGreaterThan(p.size);
      expect(p.opacity).toBeGreaterThan(light[i]!.opacity);
    });
    for (const p of at(50)) expect(p.opacity).toBeLessThanOrEqual(IMPACT_MIST.opacityMax);
  });

  it('caps the events it draws at the newest, and skips those that asked for none', () => {
    const many = Array.from({ length: 12 }, (_, i) => ev(0.05, 1, 100 + i));
    const puffs = buildImpactMist(many);
    expect(puffs.length).toBe(IMPACT_MIST_MAX_PUFFS);
    expect(puffs.slice(-8)).toEqual(buildImpactMistPuffs(many[11]!));
    expect(buildImpactMist([ev(0.05, 0), ev(0.05, 1)])).toEqual(buildImpactMistPuffs(ev(0.05, 1)));
  });
});

describe('impact mist — the look', () => {
  it('is 1 at the middle of the quad and 0 at and beyond its edge, for any outline', () => {
    for (const seed of [0, 0.3, 0.77]) {
      expect(impactMistDensityCpu(0, 0, seed)).toBeCloseTo(1, 6);
      for (const [x, y] of [[1, 0], [0, 1], [-1, 0], [0.72, 0.72], [1, 1]] as const) expect(impactMistDensityCpu(x, y, seed)).toBe(0);
      expect(impactMistDensityCpu(0.4, 0, seed)).toBeGreaterThan(0);
    }
  });

  it('sits between the baked sheet\'s thin and deep reds, under the same ambient, so cloud and liquid agree', () => {
    const lum = (c: readonly [number, number, number]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    expect(lum(IMPACT_MIST.thin)).toBeLessThanOrEqual(lum(BLOOD_SHEET_SHADE.thin));
    expect(lum(IMPACT_MIST.dense)).toBeGreaterThanOrEqual(lum(BLOOD_SHEET_SHADE.deep));
    expect(IMPACT_MIST.ambient).toBe(BLOOD_SHEET_SHADE.ambient);
    for (const c of [IMPACT_MIST.thin, IMPACT_MIST.dense]) { expect(c[0]).toBeGreaterThan(c[1] * 8); expect(c[0]).toBeGreaterThan(c[2] * 8); }
  });
});
