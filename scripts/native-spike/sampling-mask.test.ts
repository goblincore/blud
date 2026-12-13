import { expect, it } from 'vitest';
import { classify, score, pilotCheck } from './sampling-mask.mjs';
import { MARCH_BODY } from '../../src/lab/sdf-zombie/webgpu/march/body/entry.wgsl';
import { instrumentSampling, SAMPLING_PROBE } from '../../src/lab/sdf-zombie/webgpu/march/sampling-probe.wgsl';

const frame = { width: 8, height: 8, rect: [0, 0, 8, 8] };
const flat = () => new Float32Array(Array(64).fill([1, 2, 1.4, 64]).flat());

it('only instruments the opted-in kernel and samples after the gates, before the walk', () => {
  expect(SAMPLING_PROBE).toBeFalsy();
  const code = instrumentSampling(MARCH_BODY);
  expect(code.indexOf('gSamplingProbe =')).toBeGreaterThan(code.indexOf('if (shellOut <= 0.0)'));
  expect(code.indexOf('gSamplingProbe =')).toBeLessThan(code.indexOf('gWalkStep = 1.0;'));
  expect(() => instrumentSampling('')).toThrow();
});

it('excludes existing misses and partial cells, even with stale values outside the rect', () => {
  const evidence = flat();
  evidence[3] = 0;
  const crop = { ...frame, rect: [0, 0, 7, 7] };
  const mask = classify(crop, evidence, { guard: 0 });
  const { stats } = score(crop, evidence, flat(), mask);
  expect(stats).toMatchObject({ walks: 48, outsideWalk: 16, full: 16, quarter: 32, candidates: 24 });
  expect(mask.omit[1]).toBe(0);
});

it('protects wounds and boundaries, expands by guard pixels, and ignores post-hit evidence', () => {
  const evidence = flat();
  const normal = classify(frame, evidence);
  expect(normal.rate.filter((v: number) => v === 3)).toHaveLength(16);
  evidence[4*27+2] *= -1;
  expect(classify(frame, evidence)).toEqual(normal);
  for (const code of [65, 68, 72, 80, 128, 0]) {
    evidence[4*27+3] = code;
    expect(classify(frame, evidence).omit.some(Boolean)).toBe(false);
  }
  evidence[4*27+3] = 65;
  expect(classify(frame, evidence, { wounds: 'tight' })).toEqual(normal);
});

it('counts half density and reports hidden coverage differences without changing choices', () => {
  const evidence = flat(), pixels = flat();
  const mask = classify(frame, evidence, { guard: 0, quarter: false });
  pixels[7] = 2;
  expect(score(frame, evidence, pixels, mask).stats).toMatchObject({
    half: 64, candidates: 32, mixedCoverage: 2, sparseGroups: 1,
  });
  expect(mask.omit.slice(0, 2)).toEqual(new Uint8Array([0, 1]));
});

it('consults only retained corners and scores a hidden error without changing the decision', () => {
  const evidence = flat(), pixels = new Float32Array(8*8*4);
  const initial = classify(frame, evidence);
  const before = pilotCheck(frame, evidence, pixels, initial);
  expect(before.omit[19]).toBe(1);
  pixels[4*19] = 0.9;
  expect(pilotCheck(frame, evidence, pixels, initial)).toEqual(before);
  expect(score(frame, evidence, pixels, before).stats.colourRisk).toBe(1);
  pixels[4*20] = 0.09;
  const after = pilotCheck(frame, evidence, pixels, initial);
  expect(after.omit[19]).toBe(0);
  expect(initial.omit[19]).toBe(1);
  expect(after.reasons.pilot).toBe(8);
});
