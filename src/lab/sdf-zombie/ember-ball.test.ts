import { describe, expect, it } from 'vitest';
import { EMBER, EMBER_KIND, chargeOf, emberLights, emberSprites, makeEmbers, playerBurst, splatBurst, stepEmbers, surfaceAhead, type EmberCharge } from './ember-ball';
import { KILN_BALL } from './kiln';
import type { Vec3 } from './types';

const NONE = new Map<number, EmberCharge>();
const DT = 1 / 60;
const ball = (x: number, age: number, size = 1) => ({ pos: [x, 1.2, 0] as Vec3, vel: [11, 0, 0] as Vec3, ageSec: age, owner: 1, size });
/** A ball flown along +x for `n` ticks. */
function flown(n: number) { const s = makeEmbers(); for (let i = 1; i <= n; i++) stepEmbers(s, DT, [ball(11 * i * DT, i * DT)], NONE); return s; }

describe('the fire building in the hand', () => {
  it('grows from nothing to full just before the ball leaves, and never shrinks on the way', () => {
    expect(chargeOf(0.05, 0.05, 0.49)).toBe(0);
    let last = 0;
    for (let p = 0.06; p < 0.49; p += 0.01) { const k = chargeOf(p, 0.05, 0.49); expect(k).toBeGreaterThanOrEqual(last); last = k; }
    expect(last).toBeCloseTo(1, 5);
    expect(chargeOf(0.49, 0.05, 0.49)).toBe(0);
  });

  it('draws motes in to the palm and lights the room by how full it is', () => {
    const at: Vec3 = [1, 2, 3], s = makeEmbers();
    const sprites = emberSprites(s, [], [{ at, k: 0.6, size: 1 }]);
    const far = sprites.filter(x => x.kind === EMBER_KIND.spark).map(x => Math.hypot(x.pos[0] - 1, x.pos[1] - 2, x.pos[2] - 3));
    expect(far.length).toBeGreaterThan(6);
    expect(Math.max(...far)).toBeLessThan(0.5);
    const lit = (k: number) => emberLights(0, [], [{ at, k, size: 1 }])[0]?.level ?? 0;
    expect(lit(0)).toBe(0);
    expect(lit(1)).toBeGreaterThan(lit(0.4));
  });

  it('goes out in smoke when he is stopped, and not when the ball leaves his hand', () => {
    const held = new Map([[7, { at: [0, 2, 0] as Vec3, k: 0.8, size: 1 }]]);
    const stopped = makeEmbers(); stepEmbers(stopped, DT, [], held); stepEmbers(stopped, DT, [], NONE);
    expect(stopped.parts.some(p => p.kind === EMBER_KIND.smoke)).toBe(true);
    const threw = makeEmbers(); stepEmbers(threw, DT, [], held); stepEmbers(threw, DT, [{ ...ball(0, 0.001), owner: 7 }], NONE);
    // Only the first puff of its trail.
    expect(threw.parts.filter(p => p.kind === EMBER_KIND.smoke).length).toBeLessThanOrEqual(1);
  });
});

describe('the ball in flight', () => {
  it('leaves flame, sparks and smoke behind it, spaced by distance and not by frame rate', () => {
    const s = flown(30), kinds = new Set(s.parts.map(p => p.kind));
    for (const k of [EMBER_KIND.flame, EMBER_KIND.spark, EMBER_KIND.smoke]) expect(kinds.has(k)).toBe(true);
    const count = (hz: number) => { const t = makeEmbers(); for (let i = 1; i <= hz / 10; i++) stepEmbers(t, 1 / hz, [ball(11 * i / hz, i / hz)], NONE); return t.parts.length; };
    expect(Math.abs(count(120) - count(30))).toBeLessThanOrEqual(2);
  });

  it('is a lump, a shell of flame behind it and a glow; the kiln\'s is bigger', () => {
    const at = (size: number) => emberSprites(makeEmbers(), [ball(2, 0.3, size)], []);
    const small = at(1), big = at(KILN_BALL.size);
    expect(small.map(s => s.kind)).toEqual([EMBER_KIND.halo, EMBER_KIND.tail, EMBER_KIND.slag]);
    expect(small[1]!.pos[0]).toBeLessThan(2);
    expect(big[2]!.w / small[2]!.w).toBeCloseTo(KILN_BALL.size, 5);
  });

  it('never holds more than its share of loose pieces, however long it goes on', () => {
    const s = makeEmbers();
    for (let i = 0; i < 40; i++) splatBurst(s, [0, 1, 0], [0, 0, 1], [0, 0, -11], 1);
    expect(s.parts.length).toBe(EMBER.parts);
    expect(s.splats.length).toBe(EMBER.splat.most);
    for (let i = 0; i < 10 * 60; i++) stepEmbers(s, DT, [], NONE);
    expect(s.parts.length + s.splats.length).toBe(0);
  });
});

describe('what it hits', () => {
  const wall = (_: Vec3, b: Vec3) => b[0] >= 3;
  it('finds the wall ahead and the way it faces', () => {
    const on = surfaceAhead(wall, [2.8, 1, 0], [9, -1, 4])!;
    expect(on.at[0]).toBeCloseTo(3, 3);
    expect(on.normal[0]).toBeCloseTo(-1, 2);
    const floor = surfaceAhead((_, b) => b[1] <= 0.02, [0, 0.2, 0], [9, -6, 0])!;
    expect(floor.normal[1]).toBeCloseTo(1, 2);
    expect(surfaceAhead(() => false, [0, 1, 0], [1, 0, 0])).toBeNull();
  });

  it('throws its sparks off the wall, never into it', () => {
    const s = makeEmbers(); splatBurst(s, [3, 1, 0], [-1, 0, 0], [11, 0, 0], 1);
    const sparks = s.parts.filter(p => p.kind === EMBER_KIND.spark);
    expect(sparks.length).toBeGreaterThan(15);
    for (const p of sparks) expect(p.vel[0]).toBeLessThan(0);
  });

  it('cools from white to char', () => {
    const s = makeEmbers(); splatBurst(s, [3, 1, 0], [-1, 0, 0], [11, 0, 0], 1);
    const heat = () => emberSprites(s, [], []).find(x => x.kind === EMBER_KIND.splat)!;
    expect(heat().heat).toBeGreaterThan(0.95);
    for (let i = 0; i < 3 * 60; i++) stepEmbers(s, DT, [], NONE);
    expect(heat().heat).toBeLessThan(0.05);
    expect(heat().alpha).toBeGreaterThan(0.95);
  });

  it('bursts round the player, leaving the middle of the view clear', () => {
    const s = makeEmbers(), eye: Vec3 = [0, 1.6, 0]; playerBurst(s, eye, [0, 0, 11], 1);
    for (const p of s.parts.filter(q => q.kind === EMBER_KIND.flame)) {
      // Outside a 25 degree cone about the line to the thrower.
      expect(Math.hypot(p.pos[0], p.pos[1] - 1.6) / -p.pos[2]).toBeGreaterThan(Math.tan(25 * Math.PI / 180));
    }
  });
});
