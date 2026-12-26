import { expect, it } from 'vitest';
import { heartBeat, heartSpurt, REST_HZ } from './pump-heart';

it('beats twice per cycle with a stronger and faster first beat after firing', () => {
  function peaks(start: number) {
    return Array.from({ length: 1000 }, (_, i) => start + i / 1000)
      .filter((t) => heartBeat(t) > heartBeat(t - 0.001) && heartBeat(t) > heartBeat(t + 0.001))
      .map(heartBeat);
  }
  const hot = peaks(0);
  const resting = peaks(30);
  expect(hot.length).toBeGreaterThan(resting.length);
  expect(hot[0]).toBeGreaterThan(1.4);
  expect(hot[1]).toBeLessThan(hot[0]!);
  expect(Math.max(...resting)).toBeCloseTo(1, 2);
  expect(heartBeat(30)).toBeCloseTo(heartBeat(30 + 1 / REST_HZ), 5);
});

it('delays the fluid until contraction, then lets the droplets fall and expire', () => {
  expect(heartSpurt(0.04, 0, 1)).toBeNull();
  expect(heartSpurt(0.08, 0, 1)!.vy).toBeGreaterThan(0);
  expect(heartSpurt(0.08, 12, 1)).toBeNull();
  expect(heartSpurt(0.23, 0, 1)!.vy).toBeLessThan(0);
  expect(heartSpurt(0.23, 0, 1)).not.toEqual(heartSpurt(0.23, 0, 2));
  expect(heartSpurt(0.5, 16, 1)).toBeNull();
});
