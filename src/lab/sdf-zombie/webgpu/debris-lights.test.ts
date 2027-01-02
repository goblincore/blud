import { describe, expect, it } from 'vitest';
import { buildLightList, type LightSource } from './light-list';
import { DEBRIS_LIGHTS, DEBRIS_LIGHT_FLOATS, packDebrisLights } from './debris-lights';

const lamp = (x: number, intensity: number, rooms?: number[]): LightSource => ({ kind: 'point', profile: 'lamp', pos: [x, 2, 0], color: [1, 0.5, 0.25], intensity, range: 12, rooms });
const torch: LightSource = { kind: 'spot', profile: 'flashlight', pos: [9, 1, 0], color: [1, 1, 1], intensity: 50, range: 16, axis: [1, 0, 0], cosOuter: 0.9, cosInner: 0.95 };
const pack = (src: LightSource[], room = 0) => {
  const out = new Float32Array(DEBRIS_LIGHTS * DEBRIS_LIGHT_FLOATS).fill(7), n = packDebrisLights(buildLightList(src), [0, 1, 0], room, 1.6, out);
  return { n, at: (i: number) => [...out.subarray(i * DEBRIS_LIGHT_FLOATS, (i + 1) * DEBRIS_LIGHT_FLOATS)] };
};

describe('the light on debris', () => {
  it('takes the torch first, aimed away or not, then the strongest lights at the hit', () => {
    const { n, at } = pack([lamp(20, 30), lamp(1, 4), lamp(5, 10), lamp(-2, 9), lamp(30, 1), torch]);
    expect(n).toBe(5); expect(at(0).slice(0, 4)).toEqual([9, 1, 0, Math.fround(1.6)]);
    expect([1, 2, 3, 4].map(i => at(i)[0])).toEqual([1, -2, 5, 20]);
  });
  it('leaves out other rooms and blackens empty slots', () => {
    const { n, at } = pack([lamp(1, 4, [3]), lamp(2, 4, [0])]);
    expect(n).toBe(1); expect(at(0).slice(0, 8)).toEqual([2, 2, 0, 2, 4, 2, 1, 0]); expect(at(1).every(v => v === 0)).toBe(true);
  });
  it('marks a directional light with no decay', () => {
    const { at } = pack([{ kind: 'directional', profile: 'window', pos: [0, 3, 4], color: [1, 1, 1], intensity: 2, range: 0 }]);
    expect(at(0)[3]).toBe(0); expect(at(0)[2]).toBeCloseTo(0.8);
  });
});
