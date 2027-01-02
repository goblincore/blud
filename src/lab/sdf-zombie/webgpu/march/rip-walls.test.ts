// src/lab/sdf-zombie/webgpu/march/rip-walls.test.ts
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RIP_ON, ripColour, ripGlobals, ripLook, ripMask, ripTerm, setRipLook } from './rip-walls';
import { APPLY_WOUNDS, MARCH_TRACE_POST } from '../march.wgsl';
import { WOUND_MASK } from './fields/wounds.wgsl';
import { woundProud } from './cross-bound.wgsl';
import { WOUND_FLAG, woundFlagBits, writeWounds } from '../zombie-gpu/wound-packing';
import { ROW_WOUND_CUT, ROW_WOUND_FLAGS, ROW_WOUND_META } from './layout';

describe('without ?woundlook', () => {
  it('compiles nothing, and no look can be put on', () => {
    expect(RIP_ON).toBe(false);
    expect([ripGlobals(), ripTerm(), ripMask(), ripColour('x')]).toEqual(['', '', '', 'x']);
    for (const text of [APPLY_WOUNDS, WOUND_MASK, MARCH_TRACE_POST]) expect(text).not.toMatch(/ripPlace|ripWall|gRipIn|crwAtR/);
    expect(setRipLook('burst')).toBe('today'); expect(ripLook()).toBe('today');
  });
});

describe('with it', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });
  it('the branch runs before the plain crater and leaves the loop', async () => {
    vi.stubGlobal('location', { search: '?woundlook=burst' }); vi.resetModules();
    const m = await import('../march.wgsl'), r = await import('./rip-walls');
    expect(r.ripLook()).toBe('burst'); expect(r.setRipLook('gash')).toBe('gash');
    const at = m.APPLY_WOUNDS.indexOf('let rAt = ripPlace'), crater = m.APPLY_WOUNDS.indexOf('let isBurn = wMeta.x > 1.5;');
    expect(at).toBeGreaterThan(0); expect(at).toBeLessThan(crater);
    expect(m.APPLY_WOUNDS.slice(at, crater)).toContain('continue;');
    expect(m.MARCH_TRACE_POST).toContain('ripAtHit('); expect(m.MARCH_TRACE_POST).toContain('max(0.004, 3.0 * t * aaCfg.x)');
  });
});

describe('the rows', () => {
  it('bit 9 with the cut row and META.w; a cut row keeps its own', () => {
    expect(woundFlagBits({ rip: true, tear: true })).toBe(WOUND_FLAG.rip + WOUND_FLAG.tear);
    const S = 64, t = new Float32Array(S * 4 * 40), rip = { axis: [1.5, 0, 0] as [number, number, number], code: 12.25, side: 5.125 };
    writeWounds(t, [[0, 0, 0], [0, 0, 0]], [0.1, 0.1], [0, 0], [0, 0], [0.5, 1], [1, 0], { stride: S }, undefined, undefined, undefined, [511, 0], undefined, undefined, undefined, undefined,
      [null, { dir: [0, 1, 0], kerf: 0.02 }], undefined, [rip, rip]);
    const o = (r: number, i: number) => (r * S + i) * 4;
    expect([...t.slice(o(ROW_WOUND_CUT, 0), o(ROW_WOUND_CUT, 0) + 4)]).toEqual([1.5, 0, 0, 12.25]);
    expect(t[o(ROW_WOUND_META, 0) + 3]).toBe(5.125);
    expect(Math.floor(t[o(ROW_WOUND_FLAGS, 0)]!)).toBe(512); expect(t[o(ROW_WOUND_FLAGS, 0)]! % 1).toBeCloseTo(511 / 1024, 6);
    expect([...t.slice(o(ROW_WOUND_CUT, 1), o(ROW_WOUND_CUT, 1) + 3)]).toEqual([0, 1, 0]);
    expect(Math.floor(t[o(ROW_WOUND_FLAGS, 1)]!)).toBe(32);
  });
  it('the cull margin covers the flaps at their tallest', () => {
    const p = woundProud({ radii: [0.09], splayScales: [0.7], rips: [{}] }, 1, 0.35);
    expect(p.margin).toBeGreaterThan(0.09 * 0.7 * 1.35 * 1.3); expect(p.scale).toBe(2);
  });
});
