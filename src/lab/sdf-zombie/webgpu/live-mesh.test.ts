import { describe, expect, it } from 'vitest';
import { len, qFromAxisAngle, qRotate, sub, type Quat } from '../vec';
import type { Vec3 } from '../types';
import { type CorpseState, createCorpseQueue } from './corpse-mesh-queue';
import { BIND_ROWS, mayShare, openPose, primPose, shapeOf, MARCH_SLACK, MARCH_WITHIN, wantsMarch, writeBindTable, writeMoves } from './live-mesh-plan';
import { LIVE_BIND, liveBendText } from './live-mesh.wgsl';
import { ROW_PRIM_A, ROW_PRIM_B, ROW_PRIM_QUAT, ROW_PRIM_SHAPE, ROW_REST_A, ROW_REST_B } from './march/layout';

const STRIDE = 4, ROWS = 26;
/** One capsule from a to b in primitive slot 1, at rest between ra and rb. */
function packed(a: Vec3, b: Vec3, ra: Vec3, rb: Vec3, q: Quat = [0, 0, 0, 1]) {
  const t = new Float32Array(STRIDE * ROWS * 4);
  const put = (row: number, v: ArrayLike<number>) => t.set(v, (row * STRIDE + 1) * 4);
  put(ROW_PRIM_A, [...a, 0.1]); put(ROW_PRIM_B, [...b, 0.05]); put(ROW_PRIM_QUAT, q);
  put(ROW_REST_A, [...ra, 0.1]); put(ROW_REST_B, [...rb, 0.05]); put(ROW_PRIM_SHAPE, [-1, 0, 0, 0]);
  return t;
}
const close = (a: ArrayLike<number>, b: ArrayLike<number>) => { for (let i = 0; i < 3; i++) expect(a[i]).toBeCloseTo(b[i]!, 5); };

describe('how a living mesh follows its body', () => {
  it('turns with the body, roll included, though a limb carries no turn of its own', () => {
    const yaw = 1.1, pose = primPose(packed([0, 1, 0], [0, 0, 0], [0, 1, 0], [0, 0, 0]), STRIDE, 0, 1, yaw);
    // The axis did not move, so only the yaw can tell the front of the leg from its side.
    close(qRotate(pose.q, [0, 0, 1]), [Math.sin(yaw), 0, Math.cos(yaw)]);
  });

  it('carries a point of the bind pose to the new pose', () => {
    const rest: [Vec3, Vec3] = [[0, 1, 0], [0, 0, 0]];
    const bind = primPose(packed([2, 1, 0], [2, 0, 0], ...rest), STRIDE, 0, 1, 0);
    const now = primPose(packed([5, 1, 0], [5, 1, 1], ...rest), STRIDE, 0, 1, 0);
    const out = new Float32Array(8);
    writeMoves(out, 0, [bind], () => now);
    const move = (p: Vec3) => { const r = qRotate([...out.subarray(0, 4)] as Quat, p); return [r[0] + out[4]!, r[1] + out[5]!, r[2] + out[6]!]; };
    close(move([2, 1, 0]), [5, 1, 0]);
    close(move([2, 0, 0]), [5, 1, 1]);
  });

  it('uses the turn a primitive does carry', () => {
    const q = qFromAxisAngle([1, 0, 0], 0.6), p: Vec3 = [0, 1, 0];
    close(primPose(packed(p, p, p, p, q), STRIDE, 0, 1, 2).q, q);
  });

  it('keeps one leg from pulling on the other', () => {
    const l = { bone: 'thigh.L', cluster: 1 }, r = { bone: 'thigh.R', cluster: 2 }, hip = { bone: 'pelvis', cluster: 0 };
    expect(mayShare(l, r)).toBe(false);
    expect(mayShare(l, hip) && mayShare(hip, r)).toBe(true);
    const parts = [hip, l, r], out = new Float32Array(3 * BIND_ROWS * 4);
    writeBindTable(out, new Float32Array(STRIDE * ROWS * 4), STRIDE, 0, ROW_PRIM_SHAPE, parts);
    const bits = new Uint32Array(out.buffer);
    expect([0, 1, 2].map(i => bits[(i * BIND_ROWS + 4) * 4])).toEqual([0b111, 0b011, 0b101]);
  });

  it('builds its shader text without parameters it works out itself', () => {
    const head = liveBendText().slice(0, liveBendText().indexOf('let lmBody'));
    expect(head).not.toContain('worldPos');
    expect(head).toContain('camPos');
    expect(LIVE_BIND).toContain('lmUnoct');
    // Words WGSL reserves: the browser rejects the shader, and every body silently marches.
    expect(LIVE_BIND.replace(/\/\/.*/g, '')).not.toMatch(/\b(shared|common|active|filter|target|smooth|sample|patch)\b/);
  });
});

describe('the pose a living mesh is made in', () => {
  const names = ['hips', 'shoulderL', 'elbowL', 'handL', 'hipR', 'kneeR', 'footR'];
  const rest: Vec3[] = [[0, 1, 0], [0.2, 1.4, 0], [0.22, 1.1, 0], [0.22, 0.8, 0.05], [-0.1, 0.9, 0], [-0.1, 0.5, 0], [-0.1, 0.1, 0]];
  it('holds arms and legs out to their own side without changing their length', () => {
    const open = openPose(names, rest);
    expect(open[3]![0]).toBeGreaterThan(0.6);
    expect(open[6]![0]).toBeLessThan(-0.3);
    for (const [a, b] of [[1, 2], [2, 3], [4, 5], [5, 6]] as const) expect(len(sub(open[a]!, open[b]!))).toBeCloseTo(len(sub(rest[a]!, rest[b]!)), 6);
    expect(open[0]).toEqual(rest[0]);
  });
  it('tells left from right wherever the body was built', () => {
    const away = openPose(names, rest.map(p => [p[0] - 9, p[1], p[2]] as Vec3));
    openPose(names, rest).forEach((p, i) => close(away[i]!, [p[0] - 9, p[1], p[2]]));
  });
  it('leaves a limb that is already clear alone', () => {
    const wide = rest.map(p => [...p] as Vec3);
    wide[2] = [0.5, 1.4, 0]; wide[3] = [0.8, 1.4, 0];
    expect(openPose(names, wide)[3]).toEqual(wide[3]);
  });
});

describe('when a living body is hit', () => {
  const body = (o: Partial<CorpseState> = {}): CorpseState => ({ id: 1, key: 'up/0', eligible: true, ready: true, distance: 1, calm: 0.05, ...o });
  const hit = (n: number) => body({ key: `up/${n}`, calm: 0.7 });
  const meshed = () => {
    const q = createCorpseQueue();
    q.update([body()], 0.1);
    expect(q.update([body()], 0.1).next).toBe(1);
    q.start(1); q.finish(true);
    return q;
  };
  it('drops the mesh in that very frame and waits for the wound to settle', () => {
    const q = meshed();
    expect(q.update([hit(1)], 0.1)).toEqual({ drop: [1], next: null });
    expect(q.update([hit(1)], 0.6).next).toBe(null);
    expect(q.update([hit(1)], 0.2).next).toBe(1);
  });
  it('starts the wait again on every further hit, also during a conversion', () => {
    const q = meshed();
    q.update([hit(1)], 0.1);
    expect(q.update([hit(1)], 0.8).next).toBe(1);
    q.start(1);
    expect(q.update([hit(2)], 0.1)).toEqual({ drop: [1], next: null });
    expect(q.update([hit(2)], 0.6).next).toBe(null);
  });
  it('does not retry a failed conversion until something changes', () => {
    const q = meshed();
    q.update([hit(1)], 0.1); q.update([hit(1)], 0.8); q.start(1); q.finish(false);
    expect(q.update([hit(1)], 9).next).toBe(null);
  });
  it('leaves the others a turn when it could not start', () => {
    const q = createCorpseQueue();
    q.update([body()], 0.1); q.later(1);
    expect(q.update([body()], 0.1).next).toBe(null);
    expect(q.update([body()], 0.3).next).toBe(1);
  });
});

describe('the shape a living mesh was made of', () => {
  const wounds = { maxWounds: 3, woundRow: 26, metaRow: 27, capRow: 28 };
  const texels = () => { const t = new Float32Array(STRIDE * 29 * 4); t.fill(0.1, 0, STRIDE * 26 * 4); t[26 * STRIDE * 4 + 3] = 0.09; return t; };
  const at = (row: number, i: number, k: number) => (row * STRIDE + i) * 4 + k;
  it('stays the same while the body moves and its wounds age', () => {
    const a = texels(), b = texels();
    b[at(ROW_PRIM_A, 0, 0)] = 7; b[at(26, 0, 1)] = 7; b[at(27, 0, 1)] = 7;
    expect(shapeOf(b, STRIDE, 0, 2, wounds)).toBe(shapeOf(a, STRIDE, 0, 2, wounds));
  });
  it('changes when a part swells or a wound grows', () => {
    const base = shapeOf(texels(), STRIDE, 0, 2, wounds);
    for (const i of [at(ROW_PRIM_A, 1, 3), at(26, 0, 3)]) { const t = texels(); t[i]! += 0.02; expect(shapeOf(t, STRIDE, 0, 2, wounds)).not.toBe(base); }
  });
});

describe('which living bodies keep their true shape', () => {
  const b = (o: Partial<Parameters<typeof wantsMarch>[0]> = {}) => ({ distance: 1, wounds: 0, sawn: false, cutting: false, sawOut: false, marched: false, ...o });
  it('meshes an unhurt body however near, and a wounded one only from afar', () => {
    expect(wantsMarch(b({ distance: 0.5 }))).toBe(false);
    expect(wantsMarch(b({ wounds: 1 }))).toBe(true);
    expect(wantsMarch(b({ wounds: 9, distance: MARCH_WITHIN.wounded + 0.1 }))).toBe(false);
  });
  it('marches a body with a saw in it at any distance, a sawn one from farther off, and any within reach of a drawn saw', () => {
    expect(wantsMarch(b({ cutting: true, distance: 50 }))).toBe(true);
    expect(wantsMarch(b({ wounds: 1, sawn: true, distance: MARCH_WITHIN.sawn - 0.1 }))).toBe(true);
    expect(wantsMarch(b({ sawOut: true, distance: MARCH_WITHIN.sawOut - 0.1 }))).toBe(true);
  });
  it('does not flicker at the limit', () => {
    const distance = MARCH_WITHIN.wounded + MARCH_SLACK / 2;
    expect(wantsMarch(b({ wounds: 1, distance }))).toBe(false);
    expect(wantsMarch(b({ wounds: 1, distance, marched: true }))).toBe(true);
  });
});
