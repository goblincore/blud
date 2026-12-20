// src/lab/sdf-zombie/webgpu/march/saw-walls.test.ts
//
// THE SAW'S WALLS (saw-walls.ts). Text and arithmetic only; the GPU proof is scripts/chainsaw-gate.mjs.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CUT, CUT_SHADE } from '../../cut-wound';
import { SAW_CALIBRE, SAW_CUT } from '../chainsaw/cut';
import { SAW_MULCH, SAW_WALL, SAW_WALL_MOTION, sawWetCalm, sawAgeOverride, sawGlobals, sawMaskGlobals, sawMaskReset, sawMaskWrite, sawTerm, sawWallField, sawWallGrowth, sawWallPeakHeight, sawWallReach, sawWallsOn, wallHitCapture, type SawWallCut } from './saw-walls';
import { smin } from '../../validate';
import type { Vec3 } from '../../types';
import { ROW_WOUND_CUT, ROW_WOUND_FLAGS } from './layout';
import { crownHitCapture } from './crown-flag';
import { APPLY_WOUNDS, MARCH_TRACE_POST } from '../march.wgsl';
import { WOUND_MASK } from './fields/wounds.wgsl';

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

// THE FIELD ITSELF, through sawWallField (the WGSL's arithmetic on the CPU). The cut lies along x on skin whose outward
// normal is +y at the anchor; a seeded sampler, so a failure repeats.
describe('the wall\'s field', () => {
  const KERF = SAW_CALIBRE.kerf;
  const BODIES: Record<string, (p: Vec3) => number> = {
    'flat skin': p => p[1],
    'a limb along the cut (radius 0.06)': p => Math.hypot(p[1] + 0.06, p[2]) - 0.06,
  };
  // The still slot's half-length (the shortest a saw cut has) and a dragged one's.
  const HALVES = [SAW_CUT.startLen / 2, 0.19];
  // Near the rise's overshoot with the saw in it, and settled.
  const AGES: [age: number, live: number][] = [[0.14, 1], [2, 0]];
  const cases = Object.entries(BODIES).flatMap(([name, body]) => HALVES.flatMap(half => AGES.map(([age, live]) => ({ name, body, half, age, live }))));
  const sampler = (seed: number) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const setup = (c: (typeof cases)[number]) => {
    const cut: SawWallCut = { mid: [0, 0, 0], halfLen: c.half, along: [1, 0, 0], inward: [0, -1, 0], kerf: KERF, sag: 0, seed: 12 };
    const k = KERF * SAW_WALL.blend;
    const wall = (p: Vec3) => sawWallField(p, c.body(p), cut, c.age, c.live);
    const field = (p: Vec3) => { const b = c.body(p); return smin(b, sawWallField(p, b, cut, c.age, c.live).d, k); };
    return { wall, field };
  };
  const label = (c: (typeof cases)[number]) => `${c.name}, half ${c.half}, age ${c.age}`;

  it('the cheap bound never exceeds the distance (the early-out cannot drop a wall the smin would have used)', () => {
    for (const c of cases) {
      const { wall } = setup(c), rnd = sampler(12345);
      expect(wall([0, 0, 0]).hMax, label(c)).toBeGreaterThan(0);   // risen: the bound is not the trivial one
      let seen = 0;
      for (let i = 0; i < 12000; i++) {
        // Half the samples close round the walls, half over the whole reach.
        const wide = i % 2 === 1, r = wide ? c.half * 2.6 : 0;
        const p: Vec3 = wide ? [(rnd() * 2 - 1) * r, (rnd() * 2 - 1) * r, (rnd() * 2 - 1) * r]
          : [(rnd() * 2 - 1) * c.half * 1.1, rnd() * 0.12 - 0.02, (rnd() * 2 - 1) * 0.14];
        const w = wall(p);
        if (w.bound > w.d + 1e-9) throw new Error(`${label(c)}: bound ${w.bound} > d ${w.d} at ${p.join(', ')}`);
        if (w.d < 0) seen++;
      }
      expect(seen, label(c)).toBeGreaterThan(20);   // the samples did find the wall
    }
  });

  it('the wall\'s surface stays inside the cut\'s reach in the march, 2 half-lengths from the anchor', () => {
    // "The wall" here is where it lowers the field to within 4 mm of a surface (the post-hit test's footprint floor).
    // Far out in open air the scaled distance (x lipschitz) also reads below the body's; that is not a surface.
    for (const c of cases) {
      const { field } = setup(c), rnd = sampler(777);
      let seen = 0, far = 0;
      for (let i = 0; i < 12000; i++) {
        const r = c.half * 2.6;
        const p: Vec3 = [(rnd() * 2 - 1) * r, rnd() * 0.24 - 0.04, (rnd() * 2 - 1) * r];
        const b = c.body(p);
        if (b <= 0) continue;
        const v = field(p);
        if (!(v < b - 1e-7 && v < 0.004)) continue;
        seen++;
        far = Math.max(far, Math.hypot(p[0], p[1], p[2]));
      }
      expect(seen, label(c)).toBeGreaterThan(20);
      expect(far, label(c)).toBeLessThan(2 * c.half);
    }
  });

  it('where the wall is the nearer surface the field\'s slope is under 1.3 at the 99th percentile', () => {
    // Central differences of the blended field (body smin wall). The few steeper samples sit on the wall's own seams
    // (the centre line, where the two sides' noise differs, and the end clip): the lipschitz factor is a margin, not
    // a derivation.
    for (const c of cases) {
      const { wall, field } = setup(c), rnd = sampler(4242);
      const e = 1e-4, gs: number[] = [];
      for (let i = 0; i < 12000; i++) {
        const p: Vec3 = [(rnd() * 2 - 1) * c.half * 1.1, rnd() * 0.12 - 0.02, (rnd() * 2 - 1) * 0.14];
        const b = c.body(p);
        if (b < 0) continue;
        const v = field(p);
        if (!(wall(p).d < b) || v < 0 || v > 0.06) continue;
        const g = ([0, 1, 2] as const).map(j => {
          const q: [number, number, number] = [p[0], p[1], p[2]], r: [number, number, number] = [p[0], p[1], p[2]];
          q[j] += e; r[j] -= e;
          return (field(q) - field(r)) / (2 * e);
        });
        gs.push(Math.hypot(g[0]!, g[1]!, g[2]!));
      }
      gs.sort((x, y) => x - y);
      expect(gs.length, label(c)).toBeGreaterThan(2000);
      expect(gs[Math.floor(gs.length * 0.99)]!, label(c)).toBeLessThan(1.3);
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
    // A SOFT near (cut-wound.ts CUT_NEAR), never a crater's 1.
    expect(t).toContain('near = max(near, 0.75)');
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

describe('a ?crown page without the walls keeps its old text', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });
  const OLD = '  // CROWN (crown-flag.ts): ngBody knows nothing of a crown; on one, the taps (mapBody, the real field) give the normal.\n  if (crwHit) { ngValid = false; }';
  it('?saw=plain&crown: the shading normal\'s crown comment is the one it had before the walls', async () => {
    vi.resetModules();
    vi.stubGlobal('location', { search: '?saw=plain&crown' });
    const { SHADING_NORMAL_BLOCK } = await import('./body/blocks/post/shading-normal.wgsl');
    expect(SHADING_NORMAL_BLOCK).toContain(OLD);
    expect(SHADING_NORMAL_BLOCK).not.toContain('SAW WALLS');
  });
  it('?crown with the walls names both', async () => {
    vi.resetModules();
    vi.stubGlobal('location', { search: '?crown' });
    const { SHADING_NORMAL_BLOCK } = await import('./body/blocks/post/shading-normal.wgsl');
    expect(SHADING_NORMAL_BLOCK).toContain('CROWN / SAW WALLS');
    expect(SHADING_NORMAL_BLOCK).not.toContain(OLD);
  });
});

describe('the sawn cut at the shaded pixel', () => {
  it('off: nothing', () => {
    expect(sawMaskGlobals(false)).toBe('');
    expect(sawMaskReset(false)).toBe('');
    expect(sawMaskWrite(false)).toBe('');
  });
  it('declares, resets and writes the two globals', () => {
    expect(sawMaskGlobals(true)).toContain('var<private> gSawCut: f32 = 0.0;');
    expect(sawMaskGlobals(true)).toContain('var<private> gSawAlong: vec3<f32>');
    expect(sawMaskReset(true)).toContain('gSawCut = 0.0;');
    // Sawn only (bit 7), and the strongest cut at the pixel wins the axis.
    expect(sawMaskWrite(true)).toContain('(fBits & 128) != 0 && cC > gSawCut');
    expect(sawMaskWrite(true)).toContain('gSawAlong = cAlong;');
  });
  it('sits in woundMask: reset with the tear globals, written in the cut branch before its continue', () => {
    const src = WOUND_MASK;
    expect(src.indexOf('gSawCut = 0.0;')).toBeGreaterThan(src.indexOf('gWoundWetOnly = 0.0;'));
    expect(src.indexOf('gSawCut = 0.0;')).toBeLessThan(src.indexOf('gClothMark = 0.0;'));
    const write = src.indexOf('gSawAlong = cAlong;');
    expect(write).toBeGreaterThan(src.indexOf('if ((fBits & 24) == 16) { gWoundWetOnly = max(gWoundWetOnly, cC); }'));
    expect(src.slice(write, write + 60)).toContain('continue;');
    expect(src).toContain('var<private> gWoundWetOnly: f32 = 0.0;\nvar<private> gSawCut: f32 = 0.0;');
  });
});

describe('a sawn cut is not a calm wet lip', () => {
  it('off: nothing', () => expect(sawWetCalm(false)).toBe(''));
  it('takes most of the wet-lip share off a sawn pixel', () => {
    expect(SAW_MULCH.raw).toBeGreaterThan(0.5);
    expect(SAW_MULCH.raw).toBeLessThanOrEqual(1);
    expect(sawWetCalm(true)).toBe(` * (1.0 - ${SAW_MULCH.raw} * smoothstep(0.1, 0.5, gSawCut))`);
  });
  it('sits on wetOnly in the meat block', () => {
    expect(MARCH_TRACE_POST).toContain(`let wetOnly = clamp(gWoundWetOnly / max(gWoundTear, 1e-4), 0.0, 1.0)${sawWetCalm(true)};`);
  });
});
