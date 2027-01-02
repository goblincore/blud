// src/lab/sdf-zombie/wound-rip.test.ts
import { describe, expect, it } from 'vitest';
import type { Primitive, Vec3 } from './types';
import type { Wound } from './damage';
import { RIP, RIP_LOOKS, RIP_MOTION, ripAxis, ripChoice, ripCode, ripField, ripGrowth, ripKind, ripLookFor, ripLookNamed, ripOutline, ripPeak, ripSeed, ripShape, ripSide, rippable } from './wound-rip';
import { crownReachK } from './webgpu/march/crown-flag';

const wound = (over: Partial<Wound> = {}): Wound => ({ primIdx: 3, local: [0.01, 0.02, 0.03], radius: 0.09, type: 'pellet' as Wound['type'], ageSec: 0, carveN: [0, 0, 1], carveDepth: 0.06, ...over });
const shot = (shotId: number, over: Partial<Wound> = {}) => wound({ shot: { weapon: 'slug', shotId }, ...over });
const SHAPES = (['torn', 'burst', 'gash', 'mixed'] as const).flatMap(look => [0.055, 0.09, 0.15].flatMap(radius =>
  Array.from({ length: 12 }, (_, i) => ({ look, radius, s: ripShape(shot(i, { radius, crown: radius === 0.09 }), look, i % 2 ? 'torso' : 'armL')! })))).filter(x => x.s);

describe('which wounds rip', () => {
  it('today changes nothing, and an unknown name is today', () => {
    expect(ripShape(wound(), 'today', 'torso')).toBeNull();
    expect(ripLookNamed('nope')).toBe('today'); expect(ripLookNamed(null)).toBe('today');
    for (const l of RIP_LOOKS) expect(ripLookNamed(l)).toBe(l);
  });
  it('leaves cuts, burns, cloth, decals, stumps, lipless and uncapped craters alone', () => {
    for (const w of [wound({ shape: 'cut' }), wound({ type: 'burn' }), wound({ cloth: 'hole' } as Partial<Wound>), wound({ decal: true } as unknown as Partial<Wound>),
      wound({ injuryIgnored: true }), wound({ rimScale: 0 }), wound({ carveN: undefined })]) expect(rippable(w)).toBe(false);
    expect(rippable(wound())).toBe(true);
  });
});

describe('ten hits, ten wounds', () => {
  it('the same shot always deals the same wound, whatever its age', () => {
    expect(ripShape(shot(4, { ageSec: 0 }), 'mixed', 'torso')).toEqual(ripShape(shot(4, { ageSec: 8 }), 'mixed', 'torso'));
  });
  it('ten shots on one spot give ten seeds, and no two holes drawn on the skin match to 10% of the radius', () => {
    for (const look of ['torn', 'burst', 'gash', 'mixed'] as const) {
      const all = Array.from({ length: 10 }, (_, i) => ripShape(shot(i), look, 'torso')!);
      expect(new Set(all.map(s => ripSeed(shot(all.indexOf(s))))).size).toBe(10);
      // The hole as it lies on the skin: turned to its own long axis and stretched along it.
      const line = (s: typeof all[number]) => {
        const ax = ripAxis(s, [0, 0, -1], v => v), q = Math.sqrt(s.stretch), pts = Array.from({ length: 360 }, (_, k) => {
          const c = Math.cos(k * Math.PI / 180), d = Math.sin(k * Math.PI / 180), r = ripOutline(c, d, s, 0.09)[0], u = c * r * q, v = d * r / q;
          return [u * ax[0] - v * ax[1], u * ax[1] + v * ax[0]] as const;
        });
        return Array.from({ length: 24 }, (_, k) => { const t = k * Math.PI / 12; return Math.max(...pts.map(p => p[0] * Math.cos(t) + p[1] * Math.sin(t))); });
      };
      for (let i = 0; i < 10; i++) for (let j = 0; j < i; j++) {
        const a = line(all[i]!), b = line(all[j]!);
        expect(Math.max(...a.map((v, k) => Math.abs(v - b[k]!))), `${look} ${i}/${j}`).toBeGreaterThan(0.1);
      }
    }
  });
});

describe('the shape stays where the march looks for it', () => {
  it('no flap, strand or hole passes the reach every crater already has', () => {
    const reach = crownReachK() * 0.92;
    for (const { look, radius, s } of SHAPES) {
      const far = radius * reach;
      for (let i = 0; i < 400; i++) {
        // A shell at the reach's edge, all of the outer side.
        const t = i * 2.399963, up = i / 400, r = Math.sqrt(1 - up * up), p = ripField(far * r * Math.cos(t), far * r * Math.sin(t), far * up, radius, s, RIP_MOTION.rise);
        expect(p.wall, `${look} ${radius}`).toBeGreaterThan(0);
        expect(p.carve, `${look} ${radius}`).toBeLessThan(0);
      }
    }
  });
  it('no flap passes ripPeak', () => {
    for (const { radius, s } of SHAPES) for (let i = 0; i < 300; i++) {
      const t = i * 2.4, r = radius * (0.4 + 2 * (i / 300));
      expect(ripField(r * Math.cos(t), r * Math.sin(t), ripPeak(radius, s.height) + RIP.thickRoot + 1e-4, radius, s, RIP_MOTION.rise).wall).toBeGreaterThan(0);
    }
  });
  it('a march by the flaps\' own distance meets the flaps a fine walk meets', () => {
    let met = 0, missed = 0;
    for (const { radius, s } of SHAPES) for (let i = 0; i < 14; i++) {
      // Rays from a ring round the wound, down across it: the side views, where a flap is edge-on.
      const t = i * 2.4, o: Vec3 = [Math.cos(t) * radius * 3.5, Math.sin(t) * radius * 3.5, radius * (0.3 + 0.1 * i)];
      const to: Vec3 = [Math.cos(t * 1.7) * radius, Math.sin(t * 1.7) * radius, radius * 0.15], d = to.map((v, k) => v - o[k]!), l = Math.hypot(...d);
      const at = (x: number) => ripField(o[0] + d[0]! / l * x, o[1] + d[1]! / l * x, o[2] + d[2]! / l * x, radius, s).wall;
      let fine = -1; for (let x = 0; x < l; x += 0.0005) if (at(x) < 0) { fine = x; break; }
      if (fine < 0) continue;
      met++;
      let x = 0, hit = false; for (let k = 0; k < 400 && x < l + 0.01; k++) { const e = at(x); if (e < 0.0005) { hit = true; break; } x += e; }
      if (!hit || x > fine + 0.004) missed++;
    }
    expect(met).toBeGreaterThan(300);
    expect(missed / met).toBeLessThan(0.01);
  });
});

describe('the upload', () => {
  it('ripCode unpacks to splits, strands and seed', () => {
    for (const { s } of SHAPES) {
      const c = Math.fround(ripCode(s));
      expect(Math.trunc(c) % 8).toBe(s.splits); expect(Math.trunc(Math.trunc(c) / 8)).toBe(s.strands);
      expect(c - Math.trunc(c)).toBeCloseTo(s.seed * 0.999, 4);
    }
  });
  it('the long axis lies in the skin, and follows a slanting shot', () => {
    const s = ripShape(shot(1), 'gash', 'torso')!, n: Vec3 = [0, 0, -1];
    const a = ripAxis(s, n, v => v), g = ripAxis(s, n, v => v, [0.95, 0, -0.3]);
    expect(Math.hypot(...a)).toBeCloseTo(1, 6); expect(a[2]).toBeCloseTo(0, 6);
    expect(Math.abs(g[0])).toBeGreaterThan(0.85);
  });
  it('mixed leaves about one splash crown in four as shipped, and never another wound', () => {
    const plain = (crown: boolean) => Array.from({ length: 200 }, (_, i) => ripShape(shot(i, { radius: 0.09, crown }), 'mixed', 'torso')).filter(x => !x).length;
    expect(plain(false)).toBe(0); expect(plain(true)).toBeGreaterThan(25); expect(plain(true)).toBeLessThan(80);
  });
  it('a weapon can keep a look of its own', () => {
    const c = ripChoice('mixed,pellet:today,slug:burst,junk:torn'), slug = shot(1, { shot: { weapon: 'slug' } });
    expect(c).toEqual({ all: 'mixed', pellet: 'today', slug: 'burst' });
    expect([ripKind(slug), ripKind(shot(1, { type: 'pellet', shot: undefined, crown: false })), ripKind(shot(1, { crown: true }))]).toEqual(['slug', 'pellet', 'splash']);
    expect(ripLookFor(slug, c)).toBe('burst'); expect(ripLookFor(shot(1, { crown: true }), c)).toBe('mixed');
  });
  it('calm lowers a pellet and leaves the big wounds as mixed has them', () => {
    const at = (look: 'mixed' | 'calm', radius: number, i: number) => ripShape(shot(i, { radius }), look, 'torso')!;
    for (let i = 0; i < 20; i++) {
      expect(at('calm', 0.055, i).height).toBeLessThan(at('mixed', 0.055, i).height * 0.5); expect(at('calm', 0.15, i)).toEqual(at('mixed', 0.15, i));
    }
  });
  it('ripSide finds the arm beside a chest wound, and the other arm', () => {
    const limb = (x: number, l: string, cluster: number) => ({ a: [x, 0.3, 0], b: [x, -0.3, 0], radius: 0.04, scale: [1, 1, 1], limb: l, cluster, blendK: 0 }) as unknown as Primitive;
    const chest = limb(0, 'torso', 1), prims = [chest, limb(0.2, 'armL', 2), limb(-0.25, 'armR', 3), limb(0.01, 'legL', 4)];
    const c = ripSide(prims, chest, [0, 0, 0.1], [0, 0, -1], [1, 0, 0], 0.09), code = Math.floor(c) - 1;
    expect(code % 64).toBe(0);
    expect(c % 1).toBeCloseTo(0.14, 5);
    expect(Math.floor(code / 64) * RIP.gapStep).toBeCloseTo(0.19, 1);
    expect(ripSide([chest], chest, [0, 0, 0.1], [0, 0, -1], [1, 0, 0], 0.09)).toBe(0);
  });
  it('rises from nothing and settles at 1', () => { expect(ripGrowth(0)).toBe(0); expect(ripGrowth(4)).toBeCloseTo(1, 3); });
});
