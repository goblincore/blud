import { describe, expect, it } from 'vitest';
import { FLESH_PRESETS } from '../material';
import { FLESH_LOOKS, fleshLookFromQuery, withFleshLook } from './flesh-look';

describe('flesh looks (?fleshlook)', () => {
  it('is off unless the query names a look', () => {
    expect(fleshLookFromQuery('')).toBeNull();
    expect(fleshLookFromQuery('?fleshlook=0')).toBeNull();
    expect(fleshLookFromQuery('?fleshlook=nope')).toBeNull();
    expect(fleshLookFromQuery('?fleshlook=toString')).toBeNull();
    expect(fleshLookFromQuery('?level=arena&fleshlook=pale')).toBe('pale');
  });

  it('no look hands the body its own material back, untouched', () => {
    const base = FLESH_PRESETS['wet-meat'];
    expect(withFleshLook(base, null)).toBe(base);
  });

  it('a look overrides only the values it names', () => {
    const base = FLESH_PRESETS['wet-meat'];
    const out = withFleshLook(base, FLESH_LOOKS.pale);
    expect(out.baseColor).toEqual(FLESH_LOOKS.pale.baseColor);
    expect(out.boneColor).toEqual(base.boneColor);
    expect(out.silhouetteNoiseAmp).toBe(base.silhouetteNoiseAmp);
    expect(base.baseColor).toEqual([0.48, 0.24, 0.22]);
  });

  it('a look never changes the field, only how it is shaded', () => {
    for (const look of Object.values(FLESH_LOOKS)) {
      expect(look).not.toHaveProperty('silhouetteNoiseAmp');
      expect(look).not.toHaveProperty('surfaceNoiseAmp');
    }
  });
});
