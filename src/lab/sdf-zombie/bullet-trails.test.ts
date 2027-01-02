import { describe, expect, it } from 'vitest';
import type { Vec3 } from './types';
import { applyBulletTrailTuning, BULLET_TRAILS_DEFAULTS, createBulletTrails, OWN_START_M, TRAIL_CAP, TRAIL_NODES, TRAIL_TEXELS, type TrailRound } from './bullet-trails';

const EYE: Vec3 = [0, 0, 0], FAR: Vec3 = [0, 50, 0];
const table = () => new Float32Array(TRAIL_CAP * TRAIL_TEXELS * 4);
const round = (x = 0, y = 0, z = 0): TrailRound => ({ pos: [x, y, z] });
/** Moves `r` along +x in `n` steps of `dx`, one every `dt`. Returns the time after. */
function fly(t: ReturnType<typeof createBulletTrails>, r: TrailRound, n: number, dx: number, { own = false, dt = 0.01, from = 0, eye = FAR }: { own?: boolean; dt?: number; from?: number; eye?: Vec3 } = {}): number {
  const a = own ? [r] : [], b = own ? [] : [r];
  let now = from;
  for (let i = 0; i < n; i++) { t.begin(a, b, now); now += dt; r.pos = [r.pos[0] + dx, r.pos[1], r.pos[2]]; t.end(a, b, now, eye); }
  return now;
}
const nodes = (out: Float32Array, row = 0) => Array.from({ length: out[(row * TRAIL_TEXELS + TRAIL_NODES) * 4]! }, (_, k) => [...out.slice((row * TRAIL_TEXELS + k) * 4, (row * TRAIL_TEXELS + k) * 4 + 4)]);

describe('bullet trails', () => {
  it('runs from where the round started to where it is, oldest first', () => {
    const t = createBulletTrails({ ...BULLET_TRAILS_DEFAULTS }), out = table(), now = fly(t, round(), 10, 0.5);
    expect(t.pack(out, now)).toBe(1);
    const n = nodes(out);
    expect(n[0]![0]).toBe(0); expect(n.at(-1)![0]).toBeCloseTo(5);
    expect(n.at(-1)![3]).toBe(0); expect(n[0]![3]).toBeCloseTo(0.1 / BULLET_TRAILS_DEFAULTS.lifeSec);
    for (let i = 1; i < n.length; i++) expect(n[i]![3]).toBeLessThan(n[i - 1]![3]!);
  });
  it('thins a long path instead of losing either end', () => {
    const t = createBulletTrails({ ...BULLET_TRAILS_DEFAULTS, lifeSec: 3 }), out = table(), now = fly(t, round(), 120, 0.7);
    t.pack(out, now);
    const n = nodes(out);
    expect(n.length).toBeLessThanOrEqual(TRAIL_NODES);
    expect(n[0]![0]).toBe(0); expect(n.at(-1)![0]).toBeCloseTo(84, 3);
  });
  it('ends where the round stopped, then fades away', () => {
    const t = createBulletTrails({ ...BULLET_TRAILS_DEFAULTS }), r = round(), now = fly(t, r, 4, 1), out = table();
    t.begin([], [r], now); r.pos = [4.5, 0, 0]; t.end([], [], now + 0.01, FAR);
    t.pack(out, now + 0.01);
    expect(nodes(out).at(-1)![0]).toBeCloseTo(4.5);
    expect(t.stats()).toMatchObject({ live: 1, flying: 0 });
    t.end([], [], now + BULLET_TRAILS_DEFAULTS.lifeSec * 0.8, FAR); expect(t.stats().live).toBe(1);
    t.end([], [], now + BULLET_TRAILS_DEFAULTS.lifeSec * 1.04, FAR); expect(t.stats().live).toBe(0);
  });
  it('drops spent air behind a round still flying, and keeps the ripples\' origin', () => {
    const t = createBulletTrails({ ...BULLET_TRAILS_DEFAULTS, lifeSec: 0.1 }), out = table(), now = fly(t, round(), 30, 1);
    t.pack(out, now);
    expect(nodes(out)[0]![0]).toBeGreaterThan(10);
    expect(out[(TRAIL_NODES + 1) * 4]).toBe(0);
  });
  it('starts the player\'s trail a little way from the eye', () => {
    const t = createBulletTrails({ ...BULLET_TRAILS_DEFAULTS }), out = table(), now = fly(t, round(0.2), 5, 0.7, { own: true, eye: EYE });
    t.pack(out, now);
    expect(nodes(out)[0]![0]).toBeCloseTo(OWN_START_M, 3);
    expect(out[TRAIL_NODES * 4 + 1]).toBeCloseTo(BULLET_TRAILS_DEFAULTS.ownMul);
  });
  it('lays the whole path of a round that lands in its first step', () => {
    const t = createBulletTrails({ ...BULLET_TRAILS_DEFAULTS }), r = round(0.2), out = table();
    t.begin([r], [], 1); r.pos = [9, 0, 0]; t.end([], [], 1.01, EYE);
    expect(t.pack(out, 1.01)).toBe(1);
    expect(nodes(out).map(n => n[0])).toEqual([expect.closeTo(OWN_START_M, 3), 9]);
  });
  it('gives up the player\'s oldest trail first, and never an enemy\'s for a player round', () => {
    const t = createBulletTrails({ ...BULLET_TRAILS_DEFAULTS }, 2), a = round(), b = round(), c = round();
    t.begin([a], [b], 0); t.begin([a], [b, c], 0);
    expect(t.stats()).toMatchObject({ live: 2, own: 0, dropped: 1 });
    t.begin([round()], [b, c], 0);
    expect(t.stats()).toMatchObject({ live: 2, own: 0, dropped: 2 });
  });
  it('draws nothing when only the player\'s trails live and they are turned off', () => {
    const t = createBulletTrails({ ...BULLET_TRAILS_DEFAULTS, ownMul: 0 }), now = fly(t, round(2), 5, 1, { own: true, eye: EYE });
    expect(t.pack(table(), now)).toBe(0);
  });
  it('forgets everything on clear', () => {
    const t = createBulletTrails({ ...BULLET_TRAILS_DEFAULTS }), now = fly(t, round(), 5, 1); t.clear();
    expect(t.pack(table(), now)).toBe(0); expect(t.stats().live).toBe(0);
  });
  it('refuses a bad tuning value and says so', () => {
    const T = { ...BULLET_TRAILS_DEFAULTS };
    const r = applyBulletTrailTuning({ bendM: 0.1, lifeSec: 99, ownMul: NaN, colour: 1 }, T);
    expect(T).toEqual({ ...BULLET_TRAILS_DEFAULTS, bendM: 0.1 });
    expect(r.rejected).toHaveLength(3);
    expect(applyBulletTrailTuning({ reset: true }, T).tuning).toEqual(BULLET_TRAILS_DEFAULTS);
  });
});
