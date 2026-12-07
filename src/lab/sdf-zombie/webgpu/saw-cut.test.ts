// src/lab/sdf-zombie/webgpu/saw-cut.test.ts
import { describe, expect, it } from 'vitest';
import { CUT } from '../cut-wound';
import type { Vec3 } from '../types';
import { buildBody } from '../build-body';
import { parseBlob } from '../blob-parse';
import { compileBlob, compileFace } from '../blob-compile';
import zombieSource from '../characters/zombie.blob?raw';
import {
  SAW_CUT, SAW_FLESH, SAW_THROUGH, biteSeg, cutAlong, fleshDue, fleshThickness, growBite, limbThickness, nearThrough, openBite,
  throughDue,
  type SawBite, type SawSample,
} from './saw-cut';

const BAR: Vec3 = [0, 0, -1];
const at = (x: number, y = 1.2): SawSample => ({ point: [x, y, 0], bar: BAR });
const len = (s: { a: Vec3; b: Vec3 }) => Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1], s.b[2] - s.a[2]);
/** The drag one cut has room for. */
const ROOM = CUT.maxLen - SAW_CUT.startLen;
const hold = (b: SawBite, sec: number, s: SawSample = at(0)): SawBite => {
  for (let i = 0; i < Math.round(sec * 60); i++) b = growBite(b, s, 1 / 60).bite;
  return b;
};

describe('a still bite', () => {
  it('opens at the start depth and length, level, across the bar', () => {
    const s = biteSeg(openBite(7, at(0)));
    expect(s.depth).toBe(SAW_CUT.startDepth);
    expect(len(s)).toBeCloseTo(SAW_CUT.startLen, 6);
    expect(Math.abs(s.normal[1])).toBeCloseTo(1, 6);       // a level plane
    expect(s.a[1]).toBeCloseTo(1.2, 6);
    expect(s.b[1]).toBeCloseTo(1.2, 6);
    expect(Math.abs(s.b[0] - s.a[0])).toBeCloseTo(SAW_CUT.startLen, 6);   // the slot runs across the bar
    expect(s.view).toEqual(BAR);
  });

  it('deepens at depthRate and stops at CUT.maxDepth', () => {
    const b = hold(openBite(7, at(0)), 0.2);
    expect(b.depth).toBeCloseTo(SAW_CUT.startDepth + SAW_CUT.depthRate * 0.2, 4);
    expect(hold(b, 2).depth).toBe(CUT.maxDepth);
  });

  it('jitter under minDrag stays level and the start length', () => {
    const b = growBite(openBite(7, at(0)), at(0.01, 1.21), 1 / 60).bite;
    const s = biteSeg(b);
    expect(Math.abs(s.normal[1])).toBeCloseTo(1, 6);
    expect(len(s)).toBeCloseTo(SAW_CUT.startLen, 6);
  });
});

describe('a dragged bite', () => {
  it('lengthens along the drag and tilts the plane to hold the drag and the bar', () => {
    const b = growBite(openBite(7, at(0, 1.2)), at(0, 1.35), 1 / 60).bite;   // dragged straight up
    const s = biteSeg(b);
    expect(len(s)).toBeCloseTo(0.15 + SAW_CUT.startLen, 6);
    expect(Math.abs(s.normal[0])).toBeCloseTo(1, 6);       // cross(up, bar): a vertical plane
    const d: Vec3 = [s.b[0] - s.a[0], s.b[1] - s.a[1], s.b[2] - s.a[2]];
    expect(d[0] * s.normal[0] + d[1] * s.normal[1] + d[2] * s.normal[2]).toBeCloseTo(0, 6);
  });

  it('ignores drag along the bar (pushing in is depth, not length)', () => {
    const b = growBite(openBite(7, at(0)), { point: [0, 1.2, -0.1], bar: BAR }, 1 / 60).bite;
    expect(len(biteSeg(b))).toBeCloseTo(SAW_CUT.startLen, 6);
  });

  it('closes the cut at CUT.maxLen and opens the next where it ended, fresh', () => {
    let b = hold(openBite(7, at(0)), 0.3);
    expect(growBite(b, at(ROOM - 0.01), 1 / 60).closed).toBe(false);
    const g = growBite(b, at(ROOM + 0.01), 1 / 60);         // drag + startLen > maxLen
    expect(g.closed).toBe(true);
    expect(g.strayed).toBe(false);
    expect(g.bite.closed).toBe(1);
    expect(g.bite.depth).toBe(SAW_CUT.startDepth);
    expect(g.bite.first).toEqual(at(ROOM + 0.01).point);
    expect(g.bite.lo).toBe(0);
    expect(g.bite.hi).toBe(0);
    b = g.bite;
    expect(len(biteSeg(b))).toBeCloseTo(SAW_CUT.startLen, 6);
  });

  it('the last cut of a bite stops lengthening at CUT.maxLen and keeps deepening', () => {
    let b = openBite(7, at(0));
    for (let i = 1; i < SAW_CUT.cutsPerBite; i++) b = growBite(b, at(i * CUT.maxLen), 1 / 60).bite;
    expect(b.closed).toBe(SAW_CUT.cutsPerBite - 1);
    const x0 = (SAW_CUT.cutsPerBite - 1) * CUT.maxLen, d0 = b.depth;
    // Past the cut's room, inside a start length of its end: the bar is still in the slot.
    const g = growBite(b, at(x0 + ROOM + SAW_CUT.startLen / 2), 1 / 60);
    expect(g.closed).toBe(false);
    expect(g.strayed).toBe(false);
    expect(len(biteSeg(g.bite))).toBeCloseTo(CUT.maxLen, 6);
    expect(g.bite.depth).toBeGreaterThan(d0);
  });
});

describe('the cut keeps what it has cut', () => {
  it('dragging out and back keeps the long cut', () => {
    let b = growBite(openBite(7, at(0)), at(0.15), 1 / 60).bite;
    const long = biteSeg(b);
    expect(len(long)).toBeCloseTo(0.15 + SAW_CUT.startLen, 6);
    b = growBite(b, at(0.05), 1 / 60).bite;
    b = growBite(b, at(0), 1 / 60).bite;
    const back = biteSeg(b);
    expect(len(back)).toBeCloseTo(0.15 + SAW_CUT.startLen, 6);
    expect(back.a).toEqual(long.a);
    expect(back.b).toEqual(long.b);
    // And past the start the other way, it grows at that end.
    b = growBite(b, at(-0.04), 1 / 60).bite;
    expect(b.lo).toBeCloseTo(-0.04, 6);
    expect(b.hi).toBeCloseTo(0.15, 6);
    expect(len(biteSeg(b))).toBeCloseTo(0.19 + SAW_CUT.startLen, 6);
  });

  it('the drag direction is latched at minDrag and does not turn with the drag', () => {
    let b = growBite(openBite(7, at(0)), at(0.01), 1 / 60).bite;
    expect(b.along).toBeNull();
    b = growBite(b, at(0.05), 1 / 60).bite;                       // across the bar, along +x
    expect(b.along).toEqual([1, 0, 0]);
    const n0 = biteSeg(b).normal;
    b = growBite(b, at(0.1, 1.2 + 0.1), 1 / 60).bite;             // the drag turns upward: the plane does not
    expect(b.along).toEqual([1, 0, 0]);
    expect(biteSeg(b).normal).toEqual(n0);
    expect(biteSeg(b).a[1]).toBeCloseTo(1.2, 6);
    expect(biteSeg(b).b[1]).toBeCloseTo(1.2, 6);
  });

  it('dragging left and dragging right give the same normal, and so do up and down', () => {
    const seg = (x: number, y: number) => biteSeg(growBite(openBite(7, at(0)), at(x, 1.2 + y), 1 / 60).bite);
    const l = seg(-0.1, 0), r = seg(0.1, 0);
    expect(l.normal).toEqual(r.normal);
    expect(r.normal[1]).toBeCloseTo(1, 6);                        // the level normal's side
    const u = seg(0, 0.1), d = seg(0, -0.1);
    expect(u.normal).toEqual(d.normal);
    expect(u.normal[0]).toBeCloseTo(1, 6);                        // a vertical plane: its largest component positive
    const tilt = seg(0.1, 0.1), back = seg(-0.1, -0.1);
    expect(tilt.normal).toEqual(back.normal);
    expect(tilt.normal[1]).toBeGreaterThan(0);
  });
});

describe('a bar that leaves the cut', () => {
  const lastCut = (): SawBite => {
    let b = openBite(7, at(0));
    for (let i = 1; i < SAW_CUT.cutsPerBite; i++) b = growBite(b, at(i * CUT.maxLen), 1 / 60).bite;
    return growBite(b, at((SAW_CUT.cutsPerBite - 1) * CUT.maxLen + 0.1), 1 / 60).bite;
  };

  it('strays past the end of the last cut, and gains no depth doing it', () => {
    const b = lastCut(), x0 = (SAW_CUT.cutsPerBite - 1) * CUT.maxLen;
    const g = growBite(b, at(x0 + ROOM + SAW_CUT.startLen + 0.02), 1 / 60);
    expect(g.strayed).toBe(true);
    expect(g.closed).toBe(false);
    expect(g.bite.depth).toBe(b.depth);
    expect(g.bite).toEqual(b);
    // The other end too: the last cut's extent is frozen at its room.
    const full = growBite(b, at(x0 + ROOM + 0.1), 1 / 60).bite;
    expect(full.hi - full.lo).toBeCloseTo(ROOM, 6);
    expect(growBite(full, at(x0 - SAW_CUT.startLen - 0.02), 1 / 60).strayed).toBe(true);
    expect(growBite(full, at(x0 - SAW_CUT.startLen + 0.02), 1 / 60).strayed).toBe(false);
  });

  it('strays sideways off any latched cut, and gains no depth doing it', () => {
    const b = growBite(openBite(7, at(0)), at(0.1), 1 / 60).bite;   // a level cut along x
    const near = growBite(b, at(0.1, 1.2 + SAW_CUT.startLen - 0.02), 1 / 60);
    expect(near.strayed).toBe(false);
    const far = growBite(b, at(0.1, 1.2 + SAW_CUT.startLen + 0.02), 1 / 60);
    expect(far.strayed).toBe(true);
    expect(far.bite.depth).toBe(b.depth);
    // Pushing in along the bar is not leaving the cut.
    expect(growBite(b, { point: [0.1, 1.2, -0.5], bar: BAR }, 1 / 60).strayed).toBe(false);
  });

  it('a cut that is not the last closes rather than strays along its length', () => {
    const b = growBite(openBite(7, at(0)), at(0.1), 1 / 60).bite;
    const g = growBite(b, at(2), 1 / 60);
    expect(g.closed).toBe(true);
    expect(g.strayed).toBe(false);
  });
});

describe('flesh off the saw', () => {
  it('throws on its own clock, the first bit early', () => {
    let since = SAW_FLESH.everySec - SAW_FLESH.firstSec, thrown = 0;
    for (let i = 0; i < 120; i++) { const r = fleshDue(since, 1 / 60); since = r.since; thrown += r.n; }
    // two seconds: the first at firstSec, then one every everySec
    expect(thrown).toBe(1 + Math.floor((2 - SAW_FLESH.firstSec) / SAW_FLESH.everySec));
  });
  it('a long tick throws what it owes, capped at one beat of bits', () => {
    const r = fleshDue(0, 5);
    expect(r.n).toBe(SAW_FLESH.maxPerTick);
    expect(r.since).toBeLessThan(SAW_FLESH.everySec);
  });
  it('a bad step throws nothing', () => {
    expect(fleshDue(0.1, NaN)).toEqual({ n: 0, since: 0.1 });
    expect(fleshDue(0.1, -1)).toEqual({ n: 0, since: 0.1 });
  });
});

describe('the through test', () => {
  const slab = (half: number) => (p: Vec3) => Math.abs(p[2]) - half;      // flesh between z = -half and +half
  it('measures the flesh along the bar from the skin to where it comes out', () => {
    expect(fleshThickness(slab(0.05), [0, 0, 0.05], [0, 0, -1])).toBeCloseTo(0.1, 2);
    expect(fleshThickness(slab(0.05), [0, 0, 0.2], [0, 0, -1])).toBe(0);  // not on flesh
    expect(fleshThickness(slab(1), [0, 0, 1], [0, 0, -1])).toBe(SAW_THROUGH.maxThick);
  });
  it('is due once the cut is most of the way through and the bite has lasted', () => {
    expect(throughDue(0.07, 0.08, SAW_THROUGH.minSec)).toBe(true);
    expect(throughDue(0.07, 0.08, SAW_THROUGH.minSec - 0.01)).toBe(false);
    expect(throughDue(0.05, 0.08, 9)).toBe(false);
    expect(throughDue(0.15, 0, 9)).toBe(false);                            // no thickness measured
    expect(throughDue(0.15, SAW_THROUGH.maxThick, 9)).toBe(false);        // too thick to be a limb
  });
  it('nearThrough follows the progress to the through, the slower of the depth and the bite\'s age', () => {
    const T = SAW_THROUGH, deep = 0.1 * T.frac;
    expect(nearThrough(0, 0.1, 9)).toBe(0);
    expect(nearThrough(deep, 0.1, T.minSec)).toBe(1);
    expect(nearThrough(deep * (1 - T.lastFrac / 2), 0.1, 9)).toBeCloseTo(0.5, 5);
    // A thin limb is deep enough long before the bite has lasted: the build follows the bite's age, not a step.
    expect(nearThrough(deep, 0.1, 0)).toBe(0);
    expect(nearThrough(deep, 0.1, T.minSec * (1 - T.lastFrac))).toBeCloseTo(0, 9);
    expect(nearThrough(deep, 0.1, T.minSec * (1 - T.lastFrac / 2))).toBeCloseTo(0.5, 5);
    expect(nearThrough(9, 0.1, T.minSec * (1 - T.lastFrac / 4))).toBeCloseTo(0.75, 5);
    // About a fifth of a second of build on a limb the depth is not the limit of.
    expect(T.minSec * T.lastFrac).toBeGreaterThan(0.15);
    expect(nearThrough(0.15, 0, 9)).toBe(0);
    expect(nearThrough(0.15, T.maxThick, 9)).toBe(0);
  });
  it('cutAlong finds where the blade plane crosses the limb, or the nearest point when it runs along it', () => {
    const a: Vec3 = [0, 1, 0], b: Vec3 = [0, 0, 0];                       // a limb hanging down
    expect(cutAlong(a, b, [0.3, 0.25, 0], [0, 1, 0])).toBeCloseTo(0.75, 5);   // level plane at y = 0.25
    expect(cutAlong(a, b, [0.3, 0.4, 0], [1, 0, 0])).toBeCloseTo(0.6, 5);     // plane along the limb: project the point
    expect(cutAlong(a, b, [0, 5, 0], [0, 1, 0])).toBe(0);                     // clamped
    expect(cutAlong(a, a, [0, 5, 0], [0, 1, 0])).toBe(0);                     // a prim with no length
  });
});

describe('limbThickness on the zombie', () => {
  const doc = parseBlob(zombieSource);
  const body = buildBody(compileBlob(doc, compileFace(doc)));
  const bar = (bone: string) => body.prims.findIndex(p => p.bone === bone && Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1], p.b[2] - p.a[2]) > 0.1);
  /** Through prim `i` from its front (+z) skin at `t` along it, straight back. */
  const across = (i: number, t: number): number => {
    const p = body.prims[i]!;
    const r = p.radius + ((p.radiusB ?? p.radius) - p.radius) * t;
    const m: Vec3 = [p.a[0] + (p.b[0] - p.a[0]) * t, p.a[1] + (p.b[1] - p.a[1]) * t, p.a[2] + (p.b[2] - p.a[2]) * t];
    return limbThickness(body, i, [m[0], m[1], m[2] + r], [0, 0, -1]);
  };
  it('reads a limb as about its own width, thin enough to go through inside the cut\'s depth', () => {
    for (const bone of ['foreArm.l', 'upperArm.r', 'shin.l', 'thigh.r', 'neck']) {
      const i = bar(bone), p = body.prims[i]!, thick = across(i, 0.5);
      expect(thick, bone).toBeGreaterThan(p.radius * 1.5);
      expect(thick, bone).toBeLessThan(p.radius * 2.6);
      expect(SAW_THROUGH.frac * thick, bone).toBeLessThanOrEqual(CUT.maxDepth);
    }
  });
  it('measures the limb alone: an arm prim reads the same with the torso in the way of the bar', () => {
    const i = bar('foreArm.l'), p = body.prims[i]!;
    const m: Vec3 = [(p.a[0] + p.b[0]) / 2, (p.a[1] + p.b[1]) / 2, (p.a[2] + p.b[2]) / 2];
    const side = Math.sign(m[0]) || 1;                           // from outside the arm, in toward the body
    const thick = limbThickness(body, i, [m[0] + side * p.radius, m[1], m[2]], [-side, 0, 0]);
    expect(thick).toBeGreaterThan(0);
    expect(thick).toBeLessThan(p.radius * 2.6);
  });
  it('a point off the limb, a dead limb and a prim of no cluster read 0', () => {
    const i = bar('foreArm.l'), p = body.prims[i]!;
    expect(limbThickness(body, i, [p.a[0], p.a[1], p.a[2] + 0.5], [0, 0, -1])).toBe(0);
    const dead = { ...body, clusters: body.clusters.map(c => (c.limb === 'armL' ? { ...c, alive: false } : c)) };
    expect(across(i, 0.5)).toBeGreaterThan(0);
    expect(limbThickness(dead, i, [p.a[0], p.a[1], p.a[2] + p.radius], [0, 0, -1])).toBe(0);
    expect(limbThickness(body, 9999, [0, 1, 0], [0, 0, -1])).toBe(0);
  });
});
