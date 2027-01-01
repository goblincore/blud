import { describe, expect, it } from 'vitest';
import { SKULL_FIRE, fireAxis, fireLights, fireQuads, stepBursts, type SkullBurst } from './skull-fire';
import { dot, len } from './vec';

const skull = (id: number, glow = 0.5, vel: [number, number, number] = [0, 0, 0], x = 0) => ({ id, at: [x, 1.5, 0] as [number, number, number], vel, glow });
const eye: [number, number, number] = [0, 1.6, 6];

describe('the homunculus’s fire', () => {
  it('rises from a still skull and streams back from a charging one', () => {
    expect(fireAxis([0, 0, 0])[1]).toBe(1);
    const axis = fireAxis([0, 0, 10.5]);
    expect(axis[2]).toBeLessThan(-0.9);
    expect(len(axis)).toBeCloseTo(1);
  });

  it('is longer and hotter the harder it burns, so the windup shows', () => {
    const size = (glow: number) => len(fireQuads([skull(1, glow)], [], eye)[0]!.along);
    expect(size(1)).toBeGreaterThan(size(0.14) * 1.4);
  });

  it('turns its quads to the eye, and stays finite when it comes straight at it', () => {
    for (const q of fireQuads([skull(1, 1, [0, 0, 10.5])], [{ at: [0, 1, 0], age: 0.1, seed: 0.2 }], [0, 1.5, 6])) {
      for (const v of [...q.at, ...q.across, ...q.along]) expect(Number.isFinite(v)).toBe(true);
      expect(Math.abs(dot(q.across, q.along))).toBeLessThan(1e-6);
      expect(len(q.across)).toBeGreaterThan(0.1);
    }
  });

  it('draws no more than its share, the nearest first', () => {
    const many = Array.from({ length: 40 }, (_, i) => skull(i, 0.5, [0, 0, 0], i));
    expect(fireQuads(many, [], eye)).toHaveLength(SKULL_FIRE.maxSkulls * 3);
    expect(fireLights(many, [], eye, 0).map(l => l.pos[0])).toEqual([0, 1, 2]);
  });

  it('thins out at the eye, so a hit does not blind', () => {
    expect(fireQuads([skull(1)], [], [0, 1.5, 0.5])[0]!.show).toBe(0);
    expect(fireQuads([skull(1)], [], eye)[0]!.show).toBe(1);
  });

  it('a burst goes out', () => {
    let b: readonly SkullBurst[] = [{ at: [0, 1, 0] as [number, number, number], age: 0, seed: 0 }];
    for (let i = 0; i < 60; i++) b = stepBursts(b, 1 / 60);
    expect(b).toEqual([]);
  });
});
