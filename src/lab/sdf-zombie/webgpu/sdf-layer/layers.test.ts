import { describe, expect, it } from 'vitest';
import * as layers from './layers';
import { FLAIL_FILL_LAYER, GIB_BLUR_LAYER } from '../gib-motion-blur';
import { KIT_BEAM_LAYER } from '../kit-lights';

describe('camera layers', () => {
  it('gives every drawn layer its own bit, clear of the parked lights', () => {
    const drawn = Object.entries(layers).filter(([name]) => name.endsWith('_LAYER')).map(([, bit]) => bit as number);
    const all = [0, GIB_BLUR_LAYER, ...drawn];
    expect(new Set(all).size).toBe(all.length);
    expect(all).not.toContain(FLAIL_FILL_LAYER);
    expect(all).not.toContain(KIT_BEAM_LAYER);
  });
});
