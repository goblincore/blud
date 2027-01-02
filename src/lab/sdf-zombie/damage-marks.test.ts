import { describe, expect, it } from 'vitest';
import { indexTriangles } from './blood-surface';
import { MARKS, MARK_STRIDE, bites, blastMarks, createMarkRing, projectMark, shotMark, sightLimits } from './damage-marks';
import { TILE_COLS } from './mark-atlas';
import { sweepSurfaces, worldBounds, type MarkSurface } from './mark-surfaces';
import type { Vec3 } from './types';
import { add, cross, len, normalize, scale, sub } from './vec';

const ID = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
/** A rectangle corner + a + b, facing `n`. */
function quad(corner: Vec3, a: Vec3, b: Vec3, n: Vec3, over: Partial<MarkSurface> = {}): MarkSurface {
  const c = cross(a, b), flip = c[0] * n[0] + c[1] * n[1] + c[2] * n[2] < 0;
  const [p, q] = flip ? [b, a] : [a, b];
  const tris = [corner, add(corner, p), add(corner, add(p, q)), corner, add(corner, add(p, q)), add(corner, q)];
  const index = indexTriangles(Float32Array.from(tris.flat()));
  return { index, toWorld: ID, toLocal: ID, ...worldBounds(index, ID), own: false, slide: [0, 0, 0], amount: 0, gone: false, ...over };
}
const UP: Vec3 = [0, 1, 0], X: Vec3 = [1, 0, 0], Z: Vec3 = [0, 0, 1];
const floor = () => quad([-5, 0, -5], [10, 0, 0], [0, 0, 10], UP);
/** A wall in the plane z = `z`, x from x0 to x1, 3 m high, facing +z. */
const wall = (z: number, x0: number, x1: number, over?: Partial<MarkSurface>) => quad([x0, 0, z], [x1 - x0, 0, 0], [0, 3, 0], Z, over);
const points = (packed: readonly number[]): Vec3[] => {
  const out: Vec3[] = [];
  for (let i = 0; i < packed.length; i += MARK_STRIDE) out.push([packed[i]!, packed[i + 1]!, packed[i + 2]!]);
  return out;
};
const shoot = (s: readonly MarkSurface[], from: Vec3, to: Vec3, kind: 'pellet' | 'slug' | 'round' = 'pellet') =>
  shotMark(s, sweepSurfaces(s, from, to)!, sub(to, from), kind, 1);

it('takes a bite out of stone and wood when many rounds land together, never out of steel or flesh', () => {
  const s = [wall(0, -2, 2)], hit = sweepSurfaces(s, [0, 1, 2], [0, 1, -1])!, n = Array.from({ length: 20 }, (_, i) => i + 1);
  expect(['stone', 'wood', 'metal', 'soft'].map(w => n.filter(i => bites(i, w as 'stone')).length)).toEqual([3, 3, 0, 0]);
  const hole = shotMark(s, hit, [0, 0, -1], 'pellet', 1), bite = shotMark(s, hit, [0, 0, -1], 'pellet', 1, 'stone', true);
  expect(bite.width / hole.width).toBeCloseTo(MARKS.bite / MARKS.pellet); expect(bite.tile).not.toBe(hole.tile);
});

describe('sweepSurfaces', () => {
  it('meets the nearest front face, in world space under a moved mesh', () => {
    const moved = wall(0, -1, 1);
    moved.toWorld = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -2, 1]; moved.toLocal = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 2, 1];
    Object.assign(moved, worldBounds(moved.index, moved.toWorld));
    const hit = sweepSurfaces([wall(-4, -5, 5), moved], [0, 1, 0], [0, 1, -6])!;
    expect(hit.surface).toBe(1); expect(hit.pos[2]).toBeCloseTo(-2); expect(hit.normal).toEqual([0, 0, 1]);
    expect(sweepSurfaces([moved], [0, 1, -6], [0, 1, 0])).toBeNull(); // from behind
  });
  it('sweeps a sliding surface where it stands now and skips one that is gone', () => {
    const leaf = wall(-2, 0, 1, { own: true, slide: [1, 0, 0], amount: 0 });
    expect(sweepSurfaces([leaf], [0.5, 1, 0], [0.5, 1, -3])).not.toBeNull();
    leaf.amount = 1;
    expect(sweepSurfaces([leaf], [0.5, 1, 0], [0.5, 1, -3])).toBeNull();
    expect(sweepSurfaces([leaf], [1.5, 1, 0], [1.5, 1, -3])).not.toBeNull();
    leaf.gone = true;
    expect(sweepSurfaces([leaf], [1.5, 1, 0], [1.5, 1, -3])).toBeNull();
  });
});

describe('shot marks', () => {
  it('sizes a slug well above a pellet and an enemy round', () => {
    const s = [wall(-2, -5, 5)];
    const h = (k: 'pellet' | 'slug' | 'round') => shoot(s, [0, 1, 0], [0, 1, -3], k).height;
    expect(h('slug')).toBeGreaterThan(h('pellet') * 2.5); expect(h('round')).toBeLessThan(h('pellet'));
  });
  it('stretches along the path of a shallow hit, up to the limit', () => {
    const s = [wall(-2, -50, 50)], m = shoot(s, [-20, 1, 0], [5, 1, -2.5]);
    expect(m.width / m.height).toBeCloseTo(MARKS.maxStretch); expect(Math.abs(m.tangent[0])).toBeCloseTo(1);
    const head = shoot(s, [0, 1, 0], [0, 1, -3]); expect(head.width).toBeCloseTo(head.height);
  });
  it('takes its picture from what the wall is made of, and packs it with its stretch', () => {
    const s = [wall(-2, -50, 50)], of = (w?: 'metal' | 'soft') => shotMark(s, sweepSurfaces(s, [0, 1, 0], [0, 1, -3])!, [0, 0, -1], 'slug', 1, w);
    expect(Math.floor(of().tile / TILE_COLS)).toBe(0); expect(Math.floor(of('metal').tile / TILE_COLS)).toBe(1); expect(of('soft').tile % TILE_COLS).toBeGreaterThanOrEqual(4);
    const m = shoot(s, [-20, 1, 0], [5, 1, -2.5]), p = projectMark(s, m);
    expect(p[5]).toBe(m.tile); expect(p[7]).toBeCloseTo(MARKS.maxStretch);
    const soot = blastMarks([floor()], [0, 0.1, 0], 1)[0]!; expect(projectMark([floor()], soot)[5]).toBe(-1); expect(projectMark([floor()], soot)[7]).toBe(soot.strength);
  });
  it('splits wood along its grain, upright on a wall, whichever way the round came', () => {
    const s = [wall(-2, -50, 50)];
    for (const from of [[0, 1, 0], [-20, 1, 0]] as Vec3[]) {
      const to: Vec3 = [0, 1, -2.5], m = shotMark(s, sweepSurfaces(s, from, to)!, sub(to, from), 'pellet', 1, 'wood');
      expect(m.tangent).toEqual([0, 1, 0]); expect(m.width).toBe(m.height);
    }
  });
  it('is clipped at the edge of the wall it is on', () => {
    const s = [wall(-2, -5, 1)], m = shoot(s, [0.98, 1, 0], [0.98, 1, -3], 'slug'), p = points(projectMark(s, m));
    expect(p.length).toBeGreaterThan(0);
    expect(Math.max(...p.map(q => q[0]))).toBeLessThanOrEqual(1 + 1e-5);
    for (const q of p) expect(q[2]).toBeCloseTo(-2, 2);
  });
  it('does not wrap round a corner onto the next wall', () => {
    const side = quad([1, 0, -2], [0, 0, 4], [0, 3, 0], [-1, 0, 0]), s = [wall(-2, -5, 1), side];
    for (const q of points(projectMark(s, shoot(s, [0.95, 1, 0], [0.95, 1, -3], 'slug')))) expect(q[2]).toBeCloseTo(-2, 2);
  });
  it('crosses the seam between two fixed meshes in one plane, but not onto a door flush with them', () => {
    const fixed = [wall(-2, -5, 0), wall(-2, 0, 5)];
    const right = (s: MarkSurface[]) => Math.max(...points(projectMark(s, shoot(s, [-0.02, 1, 0], [-0.02, 1, -3], 'slug'))).map(q => q[0]));
    expect(right(fixed)).toBeGreaterThan(0.1);
    expect(right([fixed[0]!, wall(-2, 0, 5, { own: true })])).toBeLessThan(1e-5);
  });
});

describe('blast marks', () => {
  const room = () => [floor(), wall(-1, -5, 5)];
  it('marks the floor and the near wall, strongest and widest on the nearer', () => {
    const marks = blastMarks(room(), [0, 0.1, 0], 1);
    expect(marks.map(m => m.normal)).toEqual([UP, Z]);
    expect(marks[0]!.strength).toBeGreaterThan(marks[1]!.strength); expect(marks[0]!.width).toBeGreaterThan(marks[1]!.width);
    expect(marks[1]!.pos[0]).toBeCloseTo(0);
  });
  it('leaves nothing out of reach', () => {
    expect(blastMarks(room(), [0, 2.9, 3], 1)).toEqual([]);
  });
  it('marks both leaves of a shut door, each in its own rest frame', () => {
    const leaf = (x0: number, dx: number) => wall(-1, x0, x0 + 1, { own: true, slide: [dx, 0, 0], amount: 0.1 });
    const s = [leaf(-0.9, -1), leaf(-0.1, 1)];
    const marks = blastMarks(s, [0.3, 1, 0], 1);
    expect(new Set(marks.map(m => m.surface))).toEqual(new Set([0, 1]));
    expect(marks[0]!.pos[0]).not.toBeCloseTo(marks[1]!.pos[0]);
  });
  it('stops at a wall: no soot on the same floor in the next room', () => {
    const s = room(), m = blastMarks(s, [0, 0.1, 0], 1)[0]!, limits = sightLimits(s, m)!;
    expect(limits).not.toBeNull();
    const p = points(projectMark(s, m, limits));
    expect(Math.min(...p.map(q => q[2]))).toBeGreaterThan(-1.03);
    expect(Math.min(...points(projectMark(s, m)).map(q => q[2]))).toBeLessThan(-1.2); // uncut, it would leak
    expect(Math.max(...p.map(q => q[2]))).toBeGreaterThan(1);
  });
  it('covers the ribs and the panels between them on a built-up wall, as one mark', () => {
    // A 10 cm deep rib, its two sides and the panel behind it: one wall to a blast.
    const s = [wall(-1, -3, 3), quad([-0.1, 0, -0.9], [0.2, 0, 0], [0, 3, 0], Z),
      quad([-0.1, 0, -1], [0, 0, 0.1], [0, 3, 0], [-1, 0, 0]), quad([0.1, 0, -1], [0, 0, 0.1], [0, 3, 0], X)];
    const marks = blastMarks(s, [0, 1, 0], 1);
    expect(marks).toHaveLength(1);
    const p = points(projectMark(s, marks[0]!, sightLimits(s, marks[0]!)));
    for (const z of [-1, -0.9]) expect(p.some(q => Math.abs(q[2] - z) < 0.01)).toBe(true);
    expect(Math.min(...p.map(q => q[0]))).toBeLessThan(-0.8); expect(Math.max(...p.map(q => q[0]))).toBeGreaterThan(0.8);
  });
  it('finds a rib that starts above a blast on the floor', () => {
    const s = [wall(-1, -3, 3), quad([-0.2, 0.5, -0.7], [0.4, 0, 0], [0, 2.5, 0], Z)];
    expect(new Set(blastMarks(s, [0, 0.3, 0], 1).map(m => +m.pos[2].toFixed(2)))).toEqual(new Set([-1, -0.7]));
  });
  it('needs no cut on an open floor', () => {
    const s = [floor()]; expect(sightLimits(s, blastMarks(s, [0, 0.1, 0], 1)[0]!)).toBeNull();
  });
  it('covers the same area cut into a fan as whole, inside the disc', () => {
    const s = [floor()], m = blastMarks(s, [0, 0.1, 0], 1)[0]!;
    const area = (packed: number[]) => { const p = points(packed); let a = 0;
      for (let i = 0; i < p.length; i += 3) a += len(cross(sub(p[i + 1]!, p[i]!), sub(p[i + 2]!, p[i]!))) / 2; return a; };
    const fan = area(projectMark(s, m, new Array<number>(32).fill(1)));
    expect(fan).toBeGreaterThan(Math.PI * m.width * m.width); expect(fan).toBeLessThan(Math.PI * m.width * m.width * 1.02);
    expect(area(projectMark(s, m))).toBeCloseTo(4 * m.width * m.width, 4);
  });
  it('faces every triangle it emits outward', () => {
    const s = room();
    for (const m of blastMarks(s, [0, 0.1, 0], 1)) { const p = points(projectMark(s, m, sightLimits(s, m)));
      for (let i = 0; i < p.length; i += 3) {
        const c = cross(sub(p[i + 1]!, p[i]!), sub(p[i + 2]!, p[i]!)); if (len(c) < 1e-9) continue;
        const d = normalize(c); expect(d[0] * m.normal[0] + d[1] * m.normal[1] + d[2] * m.normal[2]).toBeGreaterThan(0.99);
      } }
  });
});

describe('the mark ring', () => {
  const mark = (verts: number, x: number) => Array.from({ length: verts * MARK_STRIDE }, (_, i) => (i % MARK_STRIDE === 0 ? x : 1));
  const xs = (r: ReturnType<typeof createMarkRing>) => new Set(Array.from({ length: r.data.length / MARK_STRIDE }, (_, i) => r.data[i * MARK_STRIDE]!).filter(x => x !== 0));
  it('drops the oldest past the mark cap', () => {
    const r = createMarkRing(3, 100);
    for (let i = 1; i <= 5; i++) expect(r.add(mark(3, i), 0, null, 0)).toBe(true);
    expect(r.live()).toBe(3); expect(r.dropped()).toBe(2); expect(xs(r)).toEqual(new Set([3, 4, 5]));
  });
  it('drops the oldest to make room, whatever the sizes, and never overruns', () => {
    const r = createMarkRing(50, 30); let seed = 7;
    for (let i = 1; i <= 400; i++) {
      seed = (seed * 16807) % 2147483647; const n = 3 * (1 + (seed % 4));
      expect(r.add(mark(n, i), 0, null, 0)).toBe(true);
      const live = xs(r); expect(live.has(i)).toBe(true); expect(live.size).toBe(r.live());
      // what is left is the newest run of marks, whole
      expect(Math.min(...live)).toBe(i - live.size + 1);
    }
    expect(r.high).toBeLessThanOrEqual(30);
    expect(r.add(mark(31, 9), 0, null, 0)).toBe(false); expect(r.add([], 0, null, 0)).toBe(false);
  });
  it('moves the marks on a sliding surface from rest, exactly back again, and only those', () => {
    const r = createMarkRing(5, 30);
    r.add(mark(3, 2), 4, [1, 0, 0], 0.5); r.add(mark(3, 7), 1, null, 0);
    expect(r.data[0]).toBe(2.5);
    r.dirty = []; r.move(4, [1, 0, 0], 1); expect(r.data[0]).toBe(3); expect(r.dirty).toEqual([[0, 3]]);
    r.move(4, [1, 0, 0], 0); expect(r.data[0]).toBe(2); expect(r.data[3 * MARK_STRIDE]).toBe(7);
    r.dirty = []; r.move(4, [1, 0, 0], 0); expect(r.dirty).toEqual([]);
  });
  it('clears one surface, or everything', () => {
    const r = createMarkRing(5, 30);
    r.add(mark(3, 2), 4, null, 0); r.add(mark(3, 7), 1, null, 0);
    r.clearSurface(4); expect(xs(r)).toEqual(new Set([7])); expect(r.live()).toBe(1);
    r.clear(); expect(xs(r).size).toBe(0); expect(r.live()).toBe(0);
  });
  it('a mark off every surface packs nothing', () => {
    const s = [wall(-2, -1, 1)], m = shoot(s, [0, 1, 0], [0, 1, -3]);
    expect(projectMark(s, { ...m, pos: add(m.pos, scale(X, 3)) })).toEqual([]);
  });
});
