import { describe, expect, it } from 'vitest';
import { BURROW_STRIDE, burrowAt, burrowCut, burrowMesh, burrowSamples, createBurrow, type BurrowDef } from './burrow';

const pt = (x: number, z: number, half = 1.4, height = 2.5, skin = 0) => ({ x, z, half, height, floor: 0, skin });
const def: BurrowDef = { path: [pt(0, 0), pt(0, -4), pt(2, -7, 1.9), pt(6, -8, 1.3), pt(11, -8, 3, 3.3, 1), pt(16, -8, 1.3)], ring: { every: 0.8, deep: 0.14 }, first: 0,
  cuts: [0, 3, 6, 9, 12, 15, 18], valves: [5], sacs: [{ at: [0, 2.3, -2], r: 0.2 }] };
const b = createBurrow(def), probe = { d: 0, s: 0, up: 0, skin: 0, sac: 0 };

describe('burrow', () => {
  it('walks the path in even steps, and its tangents are unit', () => {
    const s = burrowSamples(def.path);
    for (let i = 1; i < s.length; i++) expect(Math.hypot(s[i]!.x - s[i - 1]!.x, s[i]!.z - s[i - 1]!.z)).toBeCloseTo(0.2, 1);
    expect(Math.hypot(burrowAt(s, 4.3).tx, burrowAt(s, 4.3).tz)).toBeCloseTo(1, 6);
  });

  it('a body anywhere the slices allow stands clear of the skin, head to ankles', () => {
    for (let s = 0.6; s < b.length - 0.6; s += 0.25) {
      if (Math.abs(s - 5) < 0.3) continue;
      const p = burrowAt(b.samples, s), [l, r] = burrowCut(b.samples, s);
      const w = Math.hypot(l[0] - r[0], l[1] - r[1]) / 2 - 0.32;
      for (const k of [-1, -0.5, 0, 0.5, 1]) for (const y of [0.35, 1, 1.62]) {
        const d = b.at(p.x - p.tz * w * k, y, p.z + p.tx * w * k, probe).d;
        expect(d, `s ${s.toFixed(2)} across ${k} at ${y}`).toBeGreaterThan(0.02);
      }
    }
  });

  it('the skin stays where a bullet mark looks for it: within 0.3 m behind the slices at chest height', () => {
    for (let s = 1; s < b.length - 1; s += 0.3) for (const side of [0, 1]) {
      const p = burrowAt(b.samples, s), e = burrowCut(b.samples, s)[side]!, ux = (e[0] - p.x), uz = (e[1] - p.z), l = Math.hypot(ux, uz);
      expect(b.at(e[0] + (ux / l) * 0.3, 1.2, e[1] + (uz / l) * 0.3, probe).d).toBeLessThan(0.02);
    }
  });

  it('meshes an airtight skin that faces inward, a part each side of the valve', () => {
    const parts = burrowMesh(b, 0.2);
    expect(parts).toHaveLength(2);
    const edges = new Map<string, number>();
    const key = (p: number[], v: number) => p.slice(3 * v, 3 * v + 3).map(c => c.toFixed(4)).join();
    for (const m of parts) {
      expect(m.index.length).toBeGreaterThan(300);
      expect(m.data.length / BURROW_STRIDE).toBe(m.position.length / 3);
      let inward = 0;
      for (let i = 0; i < m.index.length; i += 3) {
        const [a, c, d] = [m.index[i]!, m.index[i + 1]!, m.index[i + 2]!], P = m.position;
        const u = [0, 1, 2].map(k => P[3 * c + k]! - P[3 * a + k]!), v = [0, 1, 2].map(k => P[3 * d + k]! - P[3 * a + k]!);
        const n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
        if (n[0]! * m.normal[3 * a]! + n[1]! * m.normal[3 * a + 1]! + n[2]! * m.normal[3 * a + 2]! >= 0) inward++;
        for (const [p, q] of [[a, c], [c, d], [d, a]] as const) { const k = [key(P, p), key(P, q)].sort().join('|'); edges.set(k, (edges.get(k) ?? 0) + 1); }
      }
      expect(inward / (m.index.length / 3)).toBeGreaterThan(0.98);
    }
    expect([...edges.values()].filter(n => n % 2 === 1)).toEqual([]);
  });
});
