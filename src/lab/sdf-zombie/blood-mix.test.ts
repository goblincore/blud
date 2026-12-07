// src/lab/sdf-zombie/blood-mix.test.ts
import { describe, it, expect } from 'vitest';
import {
  BLOOD_MIX_LIMITS, BLOOD_MIX_NAMES, BLOOD_MIX_RECIPES, bloodMixHasSpray, bloodMixNameOf, bloodMixRecipe,
  bloodMixSplashLayers, parseBloodMix, resolveBloodMix,
} from './blood-mix';

describe('blood mix — the named recipes', () => {
  it('has one recipe per situation, each already inside the limits', () => {
    expect([...BLOOD_MIX_NAMES]).toEqual(['pellet', 'slug', 'stump', 'sheets-only']);
    for (const name of BLOOD_MIX_NAMES) {
      const r = BLOOD_MIX_RECIPES[name];
      expect(resolveBloodMix(r, r)).toEqual(r);
      expect(bloodMixNameOf(r)).toBe(name);
    }
  });

  it('orders the situations: the light hit is lighter than the solid hit, which is lighter than the stump', () => {
    const { pellet, slug, stump } = BLOOD_MIX_RECIPES;
    expect(pellet.mist).toBeLessThan(slug.mist);
    expect(slug.mist).toBeLessThan(stump.mist);
    const card = (m: typeof pellet) => (m.sheets.kind === 'off' ? 0 : m.sheets.size * (m.sheets.kind === 'heavy' ? 2 : 1));
    expect(card(pellet)).toBeLessThan(card(slug));
    expect(card(slug)).toBeLessThan(card(stump));
    expect(stump.sheets.kind).toBe('heavy');
    expect(stump.spray.kind).toBe('stump');
    expect(stump.marks).toBe(true);
    expect(slug.sheets.kind).toBe('single');
  });

  it('keeps sheets-only as the baseline: one card at its own size, nothing else added', () => {
    expect(BLOOD_MIX_RECIPES['sheets-only']).toEqual({
      sheets: { kind: 'single', size: 1 }, spray: { kind: 'off', amount: 1 }, mist: 0, droplets: true, marks: true,
    });
    expect(bloodMixSplashLayers(BLOOD_MIX_RECIPES['sheets-only'])).toEqual({ sheets: 'single', sheetScale: 1, droplets: true, mist: 0, marks: true });
  });

  it('hands out copies, so editing one never changes the table', () => {
    const a = bloodMixRecipe('slug');
    a.sheets.size = 2.5; a.mist = 0;
    expect(bloodMixRecipe('slug')).toEqual(BLOOD_MIX_RECIPES.slug);
    expect(bloodMixNameOf(a)).toBe('custom');
  });
});

describe('blood mix — resolve and clamp', () => {
  it('fills what is missing from the base and clamps numbers to the limits', () => {
    expect(resolveBloodMix({})).toEqual(BLOOD_MIX_RECIPES['sheets-only']);
    expect(resolveBloodMix(null)).toEqual(BLOOD_MIX_RECIPES['sheets-only']);
    const m = resolveBloodMix({ base: 'stump', mist: 99, sheets: { size: -4 }, spray: { amount: 50 } });
    expect(m.mist).toBe(BLOOD_MIX_LIMITS.mist[1]);
    expect(m.sheets).toEqual({ kind: 'heavy', size: BLOOD_MIX_LIMITS.sheetSize[0] });
    expect(m.spray).toEqual({ kind: 'stump', amount: BLOOD_MIX_LIMITS.sprayAmount[1] });
    expect(m.marks).toBe(true);
  });

  it('takes sheets and spray as just their kind', () => {
    const m = resolveBloodMix({ sheets: 'heavy', spray: 'pellet' });
    expect(m.sheets).toEqual({ kind: 'heavy', size: 1 });
    expect(m.spray).toEqual({ kind: 'pellet', amount: 1 });
  });

  it('ignores what it cannot read instead of throwing', () => {
    const junk = { sheets: { kind: 'triple', size: NaN }, spray: 7, mist: 'lots', droplets: 'yes', marks: null, base: 'nope' };
    expect(resolveBloodMix(junk as never)).toEqual(BLOOD_MIX_RECIPES['sheets-only']);
    expect(resolveBloodMix({ mist: Infinity }, BLOOD_MIX_RECIPES.slug).mist).toBe(BLOOD_MIX_RECIPES.slug.mist);
  });

  it('edits a live recipe one field at a time when given it as the base', () => {
    const live = bloodMixRecipe('slug');
    const edited = resolveBloodMix({ sheets: { size: 1.5 } }, live);
    expect(edited).toEqual({ ...live, sheets: { kind: 'single', size: 1.5 } });
  });

  it('knows when a recipe fires the spray, and never asks for marks without a burst', () => {
    expect(bloodMixHasSpray(BLOOD_MIX_RECIPES['sheets-only'])).toBe(false);
    expect(bloodMixHasSpray(BLOOD_MIX_RECIPES.stump)).toBe(true);
    expect(bloodMixHasSpray(resolveBloodMix({ spray: { kind: 'slug', amount: 0 } }))).toBe(false);
    expect(bloodMixSplashLayers(resolveBloodMix({ sheets: 'off', marks: true })).marks).toBe(false);
    expect(bloodMixSplashLayers(BLOOD_MIX_RECIPES.stump)).toMatchObject({ sheets: 'heavy', sheetScale: BLOOD_MIX_RECIPES.stump.sheets.size, marks: true });
  });
});

describe('blood mix — the parser', () => {
  it('reads a name, an object, and either as JSON text', () => {
    expect(parseBloodMix('stump')).toEqual(BLOOD_MIX_RECIPES.stump);
    expect(parseBloodMix('"pellet"')).toEqual(BLOOD_MIX_RECIPES.pellet);
    expect(parseBloodMix({ base: 'slug', mist: 0.2 })).toEqual({ ...BLOOD_MIX_RECIPES.slug, mist: 0.2 });
    expect(parseBloodMix('{"base":"slug","spray":"off","sheets":{"kind":"heavy","size":2}}'))
      .toEqual({ ...BLOOD_MIX_RECIPES.slug, spray: { kind: 'off', amount: BLOOD_MIX_RECIPES.slug.spray.amount }, sheets: { kind: 'heavy', size: 2 } });
    expect(parseBloodMix(JSON.stringify(BLOOD_MIX_RECIPES.stump))).toEqual(BLOOD_MIX_RECIPES.stump);
  });

  it('throws on a string that is neither, and on anything that is not a recipe', () => {
    expect(() => parseBloodMix('splatter')).toThrow(/not a recipe name/);
    expect(() => parseBloodMix('"splatter"')).toThrow(/no recipe named/);
    for (const bad of [null, undefined, 3, true, [1, 2], '[1]', '3']) expect(() => parseBloodMix(bad)).toThrow(/blood mix/);
  });
});
