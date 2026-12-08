// src/lab/sdf-zombie/blood-mix-hit.test.ts
import { describe, expect, it } from 'vitest';
import { BLOOD_MIX_RECIPES, bloodMixRecipe } from './blood-mix';
import {
  BLOOD_MARK_BUDGET, bloodMarkBudget, bloodMarkBudgetLeft, bloodMarkDrop, bloodMarksDue, bloodMarksOwed, bloodMixForHit,
  bloodMixGout, bloodMixMarksDue, bloodMixNameForHit, makeBloodMarkClock, makeBloodMixSwitch, resolveBloodMixSwitch,
  stepBloodMarkClock, thinBloodMarks,
} from './blood-mix-hit';
import type { BloodSheetLanding } from './blood-sheet-cards';

const landing = (time: number, size: number, x = 0): BloodSheetLanding => ({ time, pos: [x, 0, 0], size, yaw: 0 });
/** Forty landings over 0.3..0.9 s with sizes that are all different. */
const burst = (): BloodSheetLanding[] => Array.from({ length: 40 }, (_, i) => landing(0.3 + i * 0.015, 0.05 + ((i * 7) % 40) * 0.005, i));

describe('the switch', () => {
  it('is off by default, and off gives no recipe for any hit', () => {
    const sw = makeBloodMixSwitch();
    expect(sw).toEqual({ enabled: false, override: null });
    for (const kind of ['pellet', 'slug', 'stump'] as const) expect(bloodMixForHit(sw, kind)).toBeNull();
  });

  it('on, picks the recipe by the hit: pellet, slug, stump', () => {
    const sw = resolveBloodMixSwitch(true);
    expect(bloodMixNameForHit('pellet')).toBe('pellet');
    expect(bloodMixNameForHit('slug')).toBe('slug');
    expect(bloodMixNameForHit('stump')).toBe('stump');
    expect(bloodMixForHit(sw, 'pellet')).toEqual(BLOOD_MIX_RECIPES.pellet);
    expect(bloodMixForHit(sw, 'slug')).toEqual(BLOOD_MIX_RECIPES.slug);
    expect(bloodMixForHit(sw, 'stump')).toEqual(BLOOD_MIX_RECIPES.stump);
  });

  it('reads on, off, a name, an object and JSON', () => {
    expect(resolveBloodMixSwitch('1')).toEqual({ enabled: true, override: null });
    for (const off of [false, null, undefined, 'off', '0', '']) expect(resolveBloodMixSwitch(off)).toEqual({ enabled: false, override: null });
    for (const on of [1, 'true', 'on', ' ON ', {}]) expect(resolveBloodMixSwitch(on)).toEqual({ enabled: true, override: null });
    for (const off of [0, 'false', 'False']) expect(resolveBloodMixSwitch(off)).toEqual({ enabled: false, override: null });
    const named = resolveBloodMixSwitch('stump');
    expect(named.override).toEqual(BLOOD_MIX_RECIPES.stump);
    expect(bloodMixForHit(named, 'pellet')).toEqual(BLOOD_MIX_RECIPES.stump);
    expect(resolveBloodMixSwitch({ base: 'slug', mist: 0 }).override).toEqual({ ...BLOOD_MIX_RECIPES.slug, mist: 0 });
    expect(resolveBloodMixSwitch('{"base":"pellet","marks":true}').override?.marks).toBe(true);
    expect(() => resolveBloodMixSwitch('nonsense')).toThrow();
  });
});

describe('the gout', () => {
  it('is the recipe spray: its kind, and its amount on the droplet count', () => {
    expect(bloodMixGout(BLOOD_MIX_RECIPES.pellet, () => undefined)).toEqual({ kind: 'pellet', pack: { countMul: 0.6 } });
    // the slug recipe fires the pellet gout, whole: the character's own pack goes through untouched
    const pack = { countMul: 2, sizeMul: 1.5 };
    const slug = bloodMixGout(BLOOD_MIX_RECIPES.slug, k => (k === 'pellet' ? pack : undefined));
    expect(slug).toEqual({ kind: 'pellet', pack });
    expect(slug!.pack).toBe(pack);
    expect(bloodMixGout(BLOOD_MIX_RECIPES.stump, () => ({ countMul: 2, coneScale: 0.5 }))).toEqual({ kind: 'stump', pack: { countMul: 1.2, coneScale: 0.5 } });
  });

  it('is nothing for a recipe without spray', () => {
    expect(bloodMixGout(BLOOD_MIX_RECIPES['sheets-only'], () => undefined)).toBeNull();
    expect(bloodMixGout({ ...bloodMixRecipe('slug'), spray: { kind: 'slug', amount: 0 } }, () => undefined)).toBeNull();
  });
});

describe('the mark budget', () => {
  it('follows the recipe: pellet 0, slug 8, stump 16', () => {
    expect(bloodMarkBudget(BLOOD_MIX_RECIPES.pellet)).toBe(0);
    expect(bloodMarkBudget(BLOOD_MIX_RECIPES.slug)).toBe(8);
    expect(bloodMarkBudget(BLOOD_MIX_RECIPES.stump)).toBe(16);
    expect(bloodMarkBudget(BLOOD_MIX_RECIPES['sheets-only'])).toBe(8);
    // a small burst with its marks switched on leaves a few
    expect(bloodMarkBudget({ ...bloodMixRecipe('pellet'), marks: true })).toBe(3);
    expect(bloodMarkBudget({ ...bloodMixRecipe('stump'), sheets: { kind: 'off', size: 1 } })).toBe(0);
  });

  it('shrinks to what the hits in flight leave', () => {
    expect(bloodMarkBudgetLeft(16, 0)).toBe(16);
    expect(bloodMarkBudgetLeft(16, BLOOD_MARK_BUDGET.inFlight - 5)).toBe(5);
    expect(bloodMarkBudgetLeft(16, BLOOD_MARK_BUDGET.inFlight + 9)).toBe(0);
  });
});

describe('thinBloodMarks', () => {
  it('keeps the largest, earliest first, and never more than the budget', () => {
    const all = burst();
    const kept = thinBloodMarks(all, 8, 1234);
    expect(kept).toHaveLength(8);
    const smallestKept = Math.min(...kept.map(m => m.size));
    const dropped = all.filter(m => !kept.includes(m));
    expect(Math.max(...dropped.map(m => m.size))).toBeLessThanOrEqual(smallestKept);
    for (let i = 1; i < kept.length; i++) expect(kept[i]!.time).toBeGreaterThanOrEqual(kept[i - 1]!.time);
    expect(thinBloodMarks(all, 0, 1)).toEqual([]);
    expect(thinBloodMarks(all, 100, 1)).toHaveLength(40);
    expect(thinBloodMarks([], 8, 1)).toEqual([]);
  });

  it('is deterministic, and the seed orders equal sizes', () => {
    const same = Array.from({ length: 20 }, (_, i) => landing(0.1 * i, 0.1, i));
    expect(thinBloodMarks(same, 5, 7)).toEqual(thinBloodMarks(same, 5, 7));
    const picks = new Set([1, 2, 3, 4, 5, 6].map(seed => thinBloodMarks(same, 5, seed).map(m => m.pos[0]).join()));
    expect(picks.size).toBeGreaterThan(1);
  });
});

describe('the marks due between two times', () => {
  it('lays each mark exactly once however the time is cut up', () => {
    const all = burst();
    const whole = thinBloodMarks(all, 8, 9);
    for (const dt of [1 / 60, 1 / 240, 0.25, 1 / 31]) {
      const seen: BloodSheetLanding[] = [];
      let t = -1;
      for (let now = 0; now <= 1.2; now += dt) { seen.push(...bloodMixMarksDue(all, 8, 9, t, now)); t = now; }
      expect(seen).toEqual(whole);
    }
  });

  it('gives nothing while time stands still, and a mark at time 0 on the first call', () => {
    const marks = [landing(0, 0.1), landing(0.5, 0.1)];
    expect(bloodMarksDue(marks, -1, 0)).toEqual([marks[0]]);
    expect(bloodMarksDue(marks, 0.5, 0.5)).toEqual([]);
    expect(bloodMarksDue(marks, 0.2, 0.2)).toEqual([]);
    expect(bloodMarksDue(marks, 0, 0.5)).toEqual([marks[1]]);
  });
});

describe('a hit\'s mark clock', () => {
  it('paused (dt 0) lays nothing; bullet time lays the same marks, later', () => {
    const all = burst();
    const run = (dts: number[]): { marks: BloodSheetLanding[]; ticks: number } => {
      const clock = makeBloodMarkClock(5, 8, 1.15);
      const marks: BloodSheetLanding[] = [];
      let ticks = 0;
      for (const dt of dts) {
        const r = stepBloodMarkClock(clock, dt, () => all);
        marks.push(...r.due); ticks++;
        if (r.done) break;
      }
      return { marks, ticks };
    };
    const real = run(Array(200).fill(1 / 60));
    const slow = run(Array(2000).fill(1 / 600));
    expect(real.marks).toEqual(thinBloodMarks(all, 8, 5));
    expect(slow.marks).toEqual(real.marks);
    expect(slow.ticks).toBeGreaterThan(real.ticks * 9);

    const clock = makeBloodMarkClock(5, 8, 1.15);
    stepBloodMarkClock(clock, 0.5, () => all);
    const laidTo = clock.laidTo;
    for (let i = 0; i < 100; i++) {
      const r = stepBloodMarkClock(clock, 0, () => all);
      expect(r.due).toEqual([]);
      expect(r.done).toBe(false);
    }
    expect(clock.time).toBe(0.5);
    expect(clock.laidTo).toBe(laidTo);
  });

  it('lays the marks already past when the landings arrive late, and is done at the lifetime', () => {
    const all = burst();
    const clock = makeBloodMarkClock(5, 8, 1.15);
    let loaded = false;
    const landings = () => (loaded ? all : []);
    expect(stepBloodMarkClock(clock, 0.6, landings).due).toEqual([]);
    expect(bloodMarksOwed([clock])).toBe(8);
    loaded = true;
    const late = stepBloodMarkClock(clock, 1 / 60, landings).due;
    const kept = thinBloodMarks(all, 8, 5);
    expect(late).toEqual(kept.filter(m => m.time <= clock.time));
    expect(bloodMarksOwed([clock])).toBe(kept.length - late.length);
    const rest = stepBloodMarkClock(clock, 5, landings);
    expect(rest.done).toBe(true);
    expect([...late, ...rest.due]).toEqual(kept);
    expect(clock.time).toBe(1.15);
    expect(bloodMarksOwed([clock])).toBe(0);
  });
});

describe('bloodMarkDrop', () => {
  it('rays from the wound and straight down, a fall speed, and a run that makes far pieces fast', () => {
    const origin: [number, number, number] = [1, 1.4, 2];
    const near = bloodMarkDrop(origin, { time: 0.8, pos: [1.05, 0, 2], size: 0.28, yaw: 0 });
    const far = bloodMarkDrop(origin, { time: 0.8, pos: [3, 0, 2], size: 0.28, yaw: 0 });
    expect(near.flight.from).toEqual(origin);
    expect(near.flight.to[1]).toBeLessThan(0);
    expect(near.fall.from[1]).toBeGreaterThan(0);
    expect(near.fall.to[1]).toBeLessThan(-1);
    expect(near.fall.from[0]).toBe(1.05);
    expect(near.vel[1]).toBeCloseTo(-5 * 0.74, 5);
    expect(Math.hypot(far.vel[0], far.vel[2])).toBeCloseTo(2.5, 5);
    expect(Math.hypot(near.vel[0], near.vel[2])).toBeLessThan(0.1);
    // 2.8 x size is the stain's radius: half the mark's edge
    expect(near.size * 2.8).toBeCloseTo(0.14, 5);
  });
});
