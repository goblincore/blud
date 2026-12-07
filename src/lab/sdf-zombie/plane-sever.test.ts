// src/lab/sdf-zombie/plane-sever.test.ts
import { describe, expect, it } from 'vitest';
import { planeSever, PLANE_SEVER, woundsAfterPlane } from './plane-sever';
import { buildBody, type BuildResult } from './build-body';
import { compileBlob } from './blob-compile';
import { parseBlob } from './blob-parse';
import { chainOrder } from './connectivity';
import { sdBodyClosed } from './validate';
import { woundCarveNormal, woundFrame, woundWorldPos, type Wound } from './damage';
import { severLimb, toLocalApprox } from './sever';
import { applyRig, bindRig } from './rig-bind';
import { packBody } from './pack';
import { add, dot, len, lerp, normalize, scale, sub } from './vec';
import type { LimbId, Primitive, Vec3 } from './types';
import zombieSrc from './characters/zombie.blob?raw';

const buildZombie = (): BuildResult => buildBody(compileBlob(parseBlob(zombieSrc)));
const bar = (body: BuildResult, bone: string) => body.prims.findIndex(p => p.bone === bone && len(sub(p.b, p.a)) > 0.1);
const forearm = (body: BuildResult) => bar(body, 'foreArm.l');
const chain = (body: BuildResult, limb: LimbId) => chainOrder(body, body.clusters.find(c => c.limb === limb)!);
/** The same body with prim `i` authored the other way round (a and b swapped): the same shape, `a` the distal end. */
const flipped = (body: BuildResult, i: number): BuildResult => ({ ...body, prims: body.prims.map((p, k) => k !== i ? p
  : { ...p, a: p.b, b: p.a, radius: p.radiusB ?? p.radius, ...(p.radiusB !== undefined ? { radiusB: p.radius } : {}) }) });
/** A pellet wound on prim `i` at `point`. With `axis0`, in the transported frame a real stamp carries (damage.ts frame). */
const woundAt = (body: BuildResult, i: number, point: Vec3, axis0?: Vec3): Wound => {
  const prim = body.prims[i]!;
  if (!axis0) return { primIdx: i, local: toLocalApprox(prim, point), radius: 0.02, type: 'pellet', ageSec: 0 };
  const { u, v, w } = woundFrame(prim, 0, axis0), rel = sub(point, prim.a);
  return { primIdx: i, local: [dot(rel, u), dot(rel, v), dot(rel, w)], radius: 0.02, type: 'pellet', ageSec: 0, axis0 };
};
const piece = (prims: Primitive[], limb: LimbId, at: Vec3) =>
  ({ prims, clusters: [{ id: 0, limb, start: 0, count: prims.length, center: at, radius: 1, alive: true }] });

describe('the zombie this file cuts', () => {
  it('has `b` as the distal end of every limb bar', () => {
    const body = buildZombie();
    for (const limb of ['armL', 'armR', 'legL', 'legR', 'head'] as const) {
      const order = chain(body, limb);
      for (const [pos, i] of order.entries()) {
        const p = body.prims[i]!, next = order[pos + 1];
        if (len(sub(p.b, p.a)) < 1e-4 || next === undefined) continue;
        const m = lerp(body.prims[next]!.a, body.prims[next]!.b, 0.5);
        expect(len(sub(p.b, m)), `${limb} prim ${i}`).toBeLessThan(len(sub(p.a, m)));
      }
    }
  });
});

describe('planeSever', () => {
  it('shortens the struck prim in place and kills everything beyond it', () => {
    const body = buildZombie();
    const i = forearm(body);
    const r = planeSever(body, { limb: 'armL', primIdx: i, t: 0.5 });
    expect(r.body.prims.length).toBe(body.prims.length);
    expect(r.body.clusters).toEqual(body.clusters);                       // the arm stays alive
    const order = chain(body, 'armL');
    const pos = order.indexOf(i);
    expect(pos).toBeGreaterThan(0); expect(pos).toBeLessThan(order.length - 1);
    for (const k of order.slice(0, pos)) expect(r.body.prims[k]).toBe(body.prims[k]);
    for (const k of order.slice(pos + 1)) expect(r.body.prims[k]!.dead).toBe(true);
    body.prims.forEach((p, k) => { if (p.limb !== 'armL') expect(r.body.prims[k]).toBe(p); });
    const stub = r.body.prims[i]!;
    expect(stub.stub).toBe(true); expect(stub.dead).toBeFalsy(); expect(stub.bend).toBeUndefined();
    expect(stub.a).toEqual(body.prims[i]!.a);                             // b is the end that left
    expect(len(sub(stub.b, stub.a))).toBeLessThan(len(sub(body.prims[i]!.b, body.prims[i]!.a)) * 0.6);
    // The input is not touched: every sever returns a new body.
    expect(body.prims[i]!.stub).toBeUndefined();
  });

  it('never removes or reorders a primitive: the rows of the untouched prims pack the same bytes', () => {
    const body = buildZombie(); const i = forearm(body);
    const r = planeSever(body, { limb: 'armL', primIdx: i, t: 0.5 });
    expect(r.body.prims.map(p => p.limb)).toEqual(body.prims.map(p => p.limb));
    const a = packBody(r.body), b = packBody(body);
    expect(a.primCount).toBe(b.primCount);
    const first = body.clusters.find(c => c.limb === 'armL')!.start;
    expect(Array.from(a.primA.slice(0, first * 4))).toEqual(Array.from(b.primA.slice(0, first * 4)));
  });

  it('gives the far half and the later prims to the chunk, with their spans', () => {
    const body = buildZombie(); const i = forearm(body);
    const r = planeSever(body, { limb: 'armL', primIdx: i, t: 0.5 });
    const order = chain(body, 'armL');
    expect(r.chunk.sourceIndices).toEqual(order.slice(order.indexOf(i)));
    expect(r.chunk.prims.length).toBe(r.chunk.sourceIndices!.length);
    expect(r.chunk.sourceSpans!.length).toBe(r.chunk.prims.length);
    expect(r.chunk.sourceSpans![0]![1]).toBe(1);
    expect(r.chunk.sourceSpans![0]![0]).toBeGreaterThan(0.45);
    expect(r.chunk.sourceSpans!.slice(1).every(s => s === null)).toBe(true);
    expect(r.chunk.prims.every(p => !p.dead)).toBe(true);
    expect(r.chunk.prims[0]!.stub).toBeUndefined();
    expect(r.chunk.prims[0]!.b).toEqual(body.prims[i]!.b);
    // The far half starts where its span says it does.
    const src = body.prims[i]!;
    expect(len(sub(r.chunk.prims[0]!.a, lerp(src.a, src.b, r.chunk.sourceSpans![0]![0])))).toBeLessThan(1e-9);
    expect(r.chunk.tornAt.length).toBe(1);
    expect(len(sub(r.chunk.tornAt[0]!, lerp(src.a, src.b, 0.5)))).toBeLessThan(1e-9);
  });

  it('splits the bone at the cut: the body keeps the near piece as a stub, the piece takes the rest', () => {
    const body = buildZombie(); const i = bar(body, 'shin.l');
    const src = body.prims[i]!, at = lerp(src.a, src.b, 0.5), out = normalize(sub(src.b, src.a));
    const r = planeSever(body, { limb: 'legL', primIdx: i, t: 0.5 });
    const ci = body.clusters.findIndex(c => c.limb === 'legL');
    expect(r.body.bonePrims.length).toBe(body.bonePrims.length);
    expect(r.chunk.bones.length).toBeGreaterThan(0);
    for (const b of r.chunk.bones) for (const e of [b.a, b.b]) expect(dot(sub(e, at), out)).toBeGreaterThanOrEqual(-1e-9);
    let spanning = 0;
    r.body.bonePrims.forEach((b, k) => {
      if (b.cluster !== ci || b.dead) return;
      for (const e of [b.a, b.b]) expect(dot(sub(e, at), out)).toBeLessThanOrEqual(1e-9);
      // Only a bone the cut shortened is a stub; one wholly above it is the bone it always was.
      if (b !== body.bonePrims[k]) { spanning++; expect(b.stub).toBe(true); } else expect(b.stub).toBeUndefined();
    });
    expect(spanning).toBe(1);
  });

  it('leaves the rest of the field alone', () => {
    const body = buildZombie(); const i = forearm(body);
    const r = planeSever(body, { limb: 'armL', primIdx: i, t: 0.5 });
    const torso = body.clusters.find(c => c.limb === 'torso')!.center;
    for (const d of [[0, 0, 0], [0.05, 0.1, 0], [0, -0.2, 0.05]] as Vec3[])
      expect(sdBodyClosed(add(torso, d), r.body)).toBe(sdBodyClosed(add(torso, d), body));
    // And the arm above the cut: the upper arm's middle and the forearm 4 cm below the elbow.
    const upper = body.prims[bar(body, 'upperArm.l')]!, src = body.prims[i]!;
    for (const p of [lerp(upper.a, upper.b, 0.5), add(src.a, scale(normalize(sub(src.b, src.a)), 0.04))])
      expect(sdBodyClosed(p, r.body)).toBeCloseTo(sdBodyClosed(p, body), 6);
  });

  it('the stub ends at the cut and the piece starts there', () => {
    const body = buildZombie(); const i = forearm(body);
    const src = body.prims[i]!; const cut = lerp(src.a, src.b, 0.5);
    const r = planeSever(body, { limb: 'armL', primIdx: i, t: 0.5 });
    // 1 cm proximal of the cut is flesh on the body; 3 cm distal is air on the body and flesh on the piece.
    const ax = scale(sub(src.b, src.a), 1 / len(sub(src.b, src.a)));
    expect(sdBodyClosed(add(cut, scale(ax, -0.01)), r.body)).toBeLessThan(0);
    expect(sdBodyClosed(add(cut, scale(ax, 0.03)), r.body)).toBeGreaterThan(0);
    expect(sdBodyClosed(add(cut, scale(ax, 0.03)), piece(r.chunk.prims, 'armL', cut))).toBeLessThan(0);
    // The two round ends stand (1 - pullBack) radii past the cut, each into the other's side: on the axis the body's
    // skin is that far beyond the cut, and the piece's that far before it.
    const over = (1 - PLANE_SEVER.pullBack) * src.radius;
    expect(sdBodyClosed(add(cut, scale(ax, over)), r.body)).toBeCloseTo(0, 3);
    expect(sdBodyClosed(add(cut, scale(ax, -over)), piece(r.chunk.prims, 'armL', cut))).toBeCloseTo(0, 3);
    // The fist is gone from the body and on the piece.
    const fist = body.prims[chain(body, 'armL').at(-1)!]!.a;
    expect(sdBodyClosed(fist, r.body)).toBeGreaterThan(0.05);
    expect(sdBodyClosed(fist, piece(r.chunk.prims, 'armL', cut))).toBeLessThan(0);
  });

  it('cuts the end that leaves when a prim is authored tip-first (a is the distal end)', () => {
    const base = buildZombie(); const i = forearm(base);
    const body = flipped(base, i);
    const src = body.prims[i]!; const cut = lerp(src.a, src.b, 0.3);       // 0.3 from the wrist end
    const r = planeSever(body, { limb: 'armL', primIdx: i, t: 0.3 });
    const stub = r.body.prims[i]!, far = r.chunk.prims[0]!;
    expect(stub.b).toEqual(src.b);                                        // the elbow end stays
    expect(far.a).toEqual(src.a);                                         // the wrist end leaves
    expect(r.chunk.sourceSpans![0]![0]).toBe(0);
    expect(r.chunk.sourceSpans![0]![1]).toBeLessThan(0.3);
    expect(len(sub(far.b, lerp(src.a, src.b, r.chunk.sourceSpans![0]![1])))).toBeLessThan(1e-9);
    // The same cut as on the body authored root-first: the same two fields.
    const same = planeSever(base, { limb: 'armL', primIdx: i, t: 0.7 });
    for (const d of [-0.05, -0.01, 0.03, 0.06]) {
      const p = add(cut, scale(normalize(sub(src.a, src.b)), d));
      expect(sdBodyClosed(p, r.body)).toBeCloseTo(sdBodyClosed(p, same.body), 9);
      expect(sdBodyClosed(p, piece(r.chunk.prims, 'armL', cut))).toBeCloseTo(sdBodyClosed(p, piece(same.chunk.prims, 'armL', cut)), 9);
    }
    expect(len(sub(woundWorldPos(r.body.prims, r.stumpWound!, 0), cut))).toBeLessThan(1e-9);
    expect(dot(woundCarveNormal(r.body.prims, r.stumpWound!, 0)!, normalize(sub(src.b, src.a)))).toBeCloseTo(1, 9);
  });

  it('cuts the last bar of a chain (a foot) and the first (the neck, the thigh)', () => {
    const body = buildZombie();
    const foot = bar(body, 'foot.l');
    expect(chain(body, 'legL').at(-1)).toBe(foot);
    const f = planeSever(body, { limb: 'legL', primIdx: foot, t: 0.5 });
    expect(f.body.prims[foot]!.a).toEqual(body.prims[foot]!.a);           // the toe end leaves
    expect(f.chunk.prims.length).toBe(1);
    const neck = chain(body, 'head')[0]!;
    const n = planeSever(body, { limb: 'head', primIdx: neck, t: 0.5 });
    expect(n.body.clusters.find(c => c.limb === 'head')!.alive).toBe(true);
    expect(n.body.prims[neck]!.stub).toBe(true);
    for (const k of chain(body, 'head').slice(1)) expect(n.body.prims[k]!.dead).toBe(true);
    expect(n.chunk.prims.length).toBe(chain(body, 'head').length);
    const thigh = chain(body, 'legL')[0]!;
    const t = planeSever(body, { limb: 'legL', primIdx: thigh, t: 0.5 });
    expect(t.body.prims[thigh]!.stub).toBe(true);
    expect(t.body.prims[thigh]!.radiusB).toBeCloseTo((body.prims[thigh]!.radius + body.prims[thigh]!.radiusB!) / 2, 9);
  });

  it('clamps a cut near an end, and falls back to the joint on a point prim', () => {
    const body = buildZombie(); const i = forearm(body);
    const src = body.prims[i]!, L = len(sub(src.b, src.a));
    const hi = planeSever(body, { limb: 'armL', primIdx: i, t: 0.99 }).body.prims[i]!;
    expect(len(sub(hi.b, hi.a))).toBeLessThan(L * (1 - PLANE_SEVER.minT) + 1e-6);
    const lo = planeSever(body, { limb: 'armL', primIdx: i, t: -3 });
    expect(len(sub(lo.body.prims[i]!.b, lo.body.prims[i]!.a))).toBeGreaterThan(L * PLANE_SEVER.minT * 0.4);
    expect(len(sub(lo.chunk.tornAt[0]!, lerp(src.a, src.b, PLANE_SEVER.minT)))).toBeLessThan(1e-9);
    const order = chain(body, 'armL');
    const fist = order[order.length - 1]!;
    const f = planeSever(body, { limb: 'armL', primIdx: fist, t: 0.5 });
    expect(f.body.prims[fist]!.dead).toBe(true);
    expect(f.body.prims[i]!.dead).toBeFalsy();
    expect(f.chunk.prims.length).toBe(1);
    expect(f.chunk.sourceSpans).toBeUndefined();
    // The first prim of the arm is the shoulder ball: the whole limb, as severLimb takes it.
    const whole = planeSever(body, { limb: 'armL', primIdx: order[0]!, t: 0.5 });
    expect(whole.body.clusters.find(c => c.limb === 'armL')!.alive).toBe(false);
    expect(whole.chunk.prims).toEqual(severLimb(body, 'armL').chunk.prims);
  });

  it('refuses the torso, a dead prim, a dead cluster, a prim of another limb and a carve', () => {
    const body = buildZombie(); const i = forearm(body);
    const nothing = (r: ReturnType<typeof planeSever>, b: BuildResult) => {
      expect(r.chunk.prims.length).toBe(0); expect(r.stumpWound).toBeNull(); expect(r.body).toBe(b);
    };
    nothing(planeSever(body, { limb: 'torso', primIdx: body.prims.findIndex(p => p.limb === 'torso'), t: 0.5 }), body);
    const once = planeSever(body, { limb: 'armL', primIdx: i, t: 0.5 }).body;
    nothing(planeSever(once, { limb: 'armL', primIdx: chain(body, 'armL').at(-1)!, t: 0.5 }), once);   // the fist already left
    const gone = severLimb(body, 'armL').body;
    nothing(planeSever(gone, { limb: 'armL', primIdx: i, t: 0.5 }), gone);
    nothing(planeSever(body, { limb: 'armR', primIdx: i, t: 0.5 }), body);
    nothing(planeSever(body, { limb: 'armL', primIdx: 9999, t: 0.5 }), body);
    const carved = { ...body, prims: body.prims.map((p, k) => k === i ? { ...p, op: 'sub' as const } : p) };
    nothing(planeSever(carved, { limb: 'armL', primIdx: i, t: 0.5 }), carved);
  });

  it('a stub can be cut again, shorter', () => {
    const body = buildZombie(); const i = forearm(body);
    const once = planeSever(body, { limb: 'armL', primIdx: i, t: 0.6 });
    const twice = planeSever(once.body, { limb: 'armL', primIdx: i, t: 0.5 });
    const a = once.body.prims[i]!, b = twice.body.prims[i]!;
    expect(len(sub(b.b, b.a))).toBeLessThan(len(sub(a.b, a.a)));
    expect(twice.chunk.prims.length).toBe(1);                             // the stub's far half and nothing else
    expect(twice.chunk.sourceIndices).toEqual([i]);
  });

  it('does not slice a stub like salami: a prim too short to cut again comes off at its joint', () => {
    let body = buildZombie(); const i = forearm(body);
    const order = chain(body, 'armL'), prev = order[order.indexOf(i) - 1]!;
    let cuts = 0;
    for (; cuts < 12; cuts++) {
      const before = body.prims[i]!, L = len(sub(before.b, before.a));
      const r = planeSever(body, { limb: 'armL', primIdx: i, t: 0.5 });
      expect(r.chunk.prims.length).toBeGreaterThan(0);
      body = r.body;
      const after = body.prims[i]!;
      if (after.dead) {
        // The joint, as severDistal takes it: the whole of what was left of the forearm, no span, the elbow's stump.
        expect(L * 0.5 < PLANE_SEVER.minLen / 2 || L < PLANE_SEVER.minLen).toBe(true);
        expect(r.chunk.sourceSpans).toBeUndefined();
        expect(r.chunk.sourceIndices).toEqual([i]);
        expect(r.stumpWound?.primIdx).toBe(prev);
        break;
      }
      // A stub that was cut is never left shorter than half the least length (less its pull-back).
      expect(L).toBeGreaterThanOrEqual(PLANE_SEVER.minLen);
      expect(len(sub(after.b, after.a))).toBeGreaterThan(PLANE_SEVER.minLen / 2 * (1 - 0.5) - 1e-9);
    }
    expect(body.prims[i]!.dead).toBe(true);
    expect(cuts).toBeLessThan(4);                                          // 3 slices at most off a forearm
    expect(body.prims[prev]!.dead).toBeFalsy();
    expect(body.clusters.find(c => c.limb === 'armL')!.alive).toBe(true);
  });

  it('a short kept half at the chain\'s first bar takes the whole limb', () => {
    let body = buildZombie();
    const thigh = bar(body, 'thigh.l');
    expect(chain(body, 'legL')[0]).toBe(thigh);
    for (let k = 0; k < 12 && body.clusters.find(c => c.limb === 'legL')!.alive; k++) {
      const r = planeSever(body, { limb: 'legL', primIdx: thigh, t: 0.2 });
      expect(r.chunk.prims.length).toBeGreaterThan(0);
      body = r.body;
    }
    expect(body.clusters.find(c => c.limb === 'legL')!.alive).toBe(false);
  });

  it('the stump wound is a capped, crowned crater at the cut, facing into the stub', () => {
    const body = buildZombie(); const i = forearm(body);
    const src = body.prims[i]!; const cut = lerp(src.a, src.b, 0.5);
    const r = planeSever(body, { limb: 'armL', primIdx: i, t: 0.5 });
    const w = r.stumpWound!;
    expect(w.primIdx).toBe(i); expect(w.crown).toBe(true); expect(w.carveDepth).toBeGreaterThan(0);
    expect(w.injuryIgnored).toBe(true);
    expect(len(sub(woundWorldPos(r.body.prims, w, 0), cut))).toBeLessThan(0.02);
    // toLocalApprox is woundWorldPos's inverse here (no axis0, no orient, yaw 0): to rounding, not to 2 cm.
    expect(len(sub(woundWorldPos(r.body.prims, w, 0), cut))).toBeLessThan(1e-12);
    // The cap faces up the limb, toward the elbow.
    const inward = woundCarveNormal(r.body.prims, w, 0)!;
    expect(len(inward)).toBeCloseTo(1, 9);
    expect(dot(inward, normalize(sub(src.a, src.b)))).toBeCloseTo(1, 9);
  });

  it('the stump wound stays on the cut, facing up the limb, when the limb swings and the body turns', () => {
    const body = buildZombie(); const i = bar(body, 'shin.l');
    const r = planeSever(body, { limb: 'legL', primIdx: i, t: 0.5 });
    const bound = bindRig(r.body), bone = r.body.bones.get('shin.l')!;
    const near = (p: Vec3) => bound.rig.points.reduce((best, q, k) => len(sub(q.pos, p)) < len(sub(bound.rig.points[best]!.pos, p)) ? k : best, 0);
    const tail = near(bone.tail);
    const moved = { ...bound, rig: { ...bound.rig, points: bound.rig.points.map((p, k) => k === tail ? { ...p, pos: add(p.pos, [0.15, 0, 0.2] as Vec3) } : p) } };
    const posed = applyRig(r.body, moved, 0);
    const stub = posed.prims[i]!, up = normalize(sub(stub.a, stub.b));
    const at = woundWorldPos(posed.prims, r.stumpWound!, 0);
    // On the stub's own axis, just past its end (the pull-back), and the cap along the axis.
    const along = dot(sub(at, stub.b), scale(up, -1));
    expect(along).toBeGreaterThan(0); expect(along).toBeLessThan(stub.radiusB ?? stub.radius);
    expect(len(sub(sub(at, stub.b), scale(up, -along)))).toBeLessThan(1e-9);
    expect(dot(woundCarveNormal(posed.prims, r.stumpWound!, 0)!, up)).toBeCloseTo(1, 9);
  });
});

describe('woundsAfterPlane', () => {
  it('keeps a wound on the near half where it was and drops one on the far half', () => {
    const body = buildZombie(); const i = forearm(body);
    const src = body.prims[i]!;
    const near = woundAt(body, i, lerp(src.a, src.b, 0.2)), far = woundAt(body, i, lerp(src.a, src.b, 0.8));
    const other = woundAt(body, bar(body, 'shin.l'), [0.1, 0.4, 0.05]);
    const r = planeSever(body, { limb: 'armL', primIdx: i, t: 0.5 });
    const out = woundsAfterPlane([near, far, other], body, r.body, i, 0.5);
    expect(out.length).toBe(2);
    expect(out[0]).toBe(near);                                            // `a` did not move: nothing to re-anchor
    expect(out[1]).toBe(other);
    expect(len(sub(woundWorldPos(r.body.prims, out[0]!, 0), woundWorldPos(body.prims, near, 0)))).toBeLessThan(1e-4);
  });

  it('re-anchors the kept wounds when `a` is the end that left, with and without a stamp axis', () => {
    const base = buildZombie(); const i = forearm(base);
    const body = flipped(base, i);
    const src = body.prims[i]!;
    const off: Vec3 = [0.03, 0.01, -0.02];
    const axis0 = normalize([0.3, -0.9, 0.2]);                            // a stamp made in some other pose
    for (const ax of [undefined, axis0]) {
      const near = woundAt(body, i, add(lerp(src.a, src.b, 0.8), off), ax), far = woundAt(body, i, add(lerp(src.a, src.b, 0.1), off), ax);
      const r = planeSever(body, { limb: 'armL', primIdx: i, t: 0.4 });
      expect(r.body.prims[i]!.a).not.toEqual(src.a);
      const out = woundsAfterPlane([far, near], body, r.body, i, 0.4);
      expect(out.length).toBe(1);
      expect(out[0]!.axis0).toEqual(ax);
      expect(len(sub(woundWorldPos(r.body.prims, out[0]!, 0), woundWorldPos(body.prims, near, 0)))).toBeLessThan(1e-9);
      // And it is where the test put it.
      expect(len(sub(woundWorldPos(body.prims, near, 0), add(lerp(src.a, src.b, 0.8), off)))).toBeLessThan(1e-9);
    }
  });

  it('sorts by the clamped cut, as planeSever placed it', () => {
    const body = buildZombie(); const i = forearm(body);
    const src = body.prims[i]!;
    const w = woundAt(body, i, lerp(src.a, src.b, 0.9));                  // past the clamped cut at 0.85
    const r = planeSever(body, { limb: 'armL', primIdx: i, t: 0.99 });
    expect(woundsAfterPlane([w], body, r.body, i, 0.99)).toEqual([]);
  });
});
