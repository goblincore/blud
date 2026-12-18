// src/lab/sdf-zombie/webgpu/march/compute-flag.test.ts
import { describe, expect, it } from 'vitest';
import { REC_COUNTS2, REC_HEAD_WCOUNT, REC_MELT, REC_SPLIT_N, REC_VEC4S, REC_VOL_POSE0 } from '../crowd-records';
import { meshGradientHelpers, NG_BODY } from '../normal-gradient.wgsl';
import { MAP_BODY, meshShadeBody, meshSurfaceReads } from './map-body.wgsl';
import { APPLY_BONES, MESH_APPLY_BONES } from './fields/bones.wgsl';
import { meshWalkEligible } from './lean-walk.wgsl';
import { MARCH_BODY } from '../march.wgsl';
import { splitMarchEntries, SPLIT_INFO_READ } from './body/entry.wgsl';
import { SPLIT_MARCH, MARCH_COMPUTE, MARCH_COMPUTE_BLOCK, MARCH_DISCARD_READ, marchBodyForCompute } from './compute-flag';

const code = (s: string) => s.replace(/\/\/[^\n]*/g, '');

describe('the compute march flag', () => {
  it('is on unless the page says ?marchcompute=0', () => {
    expect(MARCH_COMPUTE).toBe(true);
  });

  it('is a block the measurement supports: a multiple of 8 invocations a side', () => {
    expect(MARCH_COMPUTE_BLOCK % 8).toBe(0);
  });

  it('turns every discard of the shipped march entry into the flag, and keeps its return', () => {
    const out = marchBodyForCompute(MARCH_BODY);
    expect(code(out)).not.toMatch(/\bdiscard\b/);
    const discards = code(MARCH_BODY).match(/\bdiscard\s*;/g)!.length;
    expect(discards).toBeGreaterThan(0);
    expect(code(out).match(/gCmpDiscard = 1\.0; return vec4<f32>\(0\.0, 0\.0, 0\.0, 0\.0\);/g)!.length).toBe(discards);
    // Nothing else moved: the two texts differ only where a discard stood.
    expect(out.split('gCmpDiscard = 1.0;').join('discard;')).toBe(MARCH_BODY);
  });

  it('refuses an entry whose discard does not return at once', () => {
    expect(() => marchBodyForCompute('fn f() -> vec4<f32> { discard; }')).toThrow(/no discard-and-return/);
    expect(() => marchBodyForCompute('fn f() -> vec4<f32> { discard; return vec4<f32>(0.0, 0.0, 0.0, 0.0); }\nfn g() { discard; }')).toThrow(/without its return/);
  });

  it('declares the flag it reads', () => {
    expect(MARCH_DISCARD_READ).toMatch(/var<private> gCmpDiscard: f32 = 0\.0;/);
    expect(MARCH_DISCARD_READ).toMatch(/fn readMarchDiscard\(dep: vec4<f32>\) -> f32/);
  });
});

describe('split march handoff', () => {
  it('keeps the walk and post-hit shader in separate entries', () => {
    expect(SPLIT_MARCH).toBe(false);
    const parts = splitMarchEntries();
    const geometry = code(marchBodyForCompute(parts.geometry));
    const shading = code(marchBodyForCompute(parts.shading));
    expect(geometry).toContain('var t = clamp(');
    expect(geometry).not.toContain('let anchor = restPoint(');
    expect(geometry).not.toContain('return vec4<f32>(lit, t)');
    expect(shading).not.toContain('var t = clamp(');
    expect(shading).toContain('let anchor = restPoint(');
    expect(shading).toContain('return vec4<f32>(lit, t)');
    expect(shading).toContain('var t = splitRay.w;');
    expect(shading).toContain('gPinSlot = gHitSlot;');
    expect(shading).toContain('let hitNearWound = (packedHit & (1u << 17u)) != 0u;');
    expect(shading).toContain('let hitBest = i32((packedHit >> 8u) & 511u) - 1;');
    expect(geometry + shading).not.toMatch(/\bdiscard\b/);
  });

  it('distinguishes a discarded ray, a writing miss and a normal hit', () => {
    const { geometry, shading } = splitMarchEntries();
    expect(SPLIT_INFO_READ).toContain('-1.0), gCmpDiscard > 0.5');
    expect(geometry.indexOf('return vec4<f32>(missNear, -7.0')).toBeGreaterThan(0);
    expect(geometry.indexOf('gSplitInfo = vec4')).toBeGreaterThan(geometry.indexOf('return vec4<f32>(missNear, -7.0'));
    expect(geometry).toContain('f32(packedHit + 1u)');
    expect(shading).toContain('if (splitInfo.w <= 0.0)');
    expect(shading.indexOf('return splitRay;')).toBeLessThan(shading.indexOf('loadInstance('));
  });
});

describe('compact split march storage', () => {
  it('keeps the no-primitive sentinel, extreme IDs, flags and distances lossless', () => {
    const { geometry, shading } = splitMarchEntries();
    expect(geometry).toContain('u32(hitBest + 1) << 8u');
    expect(geometry).toContain('return vec4<f32>(hitField.x, hitField.w, hitSplitF, t);');
    expect(shading).toContain('i32((packedHit >> 8u) & 511u) - 1');
    for (const slot of [0, 63]) for (const piece of [0, 1, 2]) for (const best of [-1, 0, 255, 510]) {
      for (const near of [0, 1]) for (const refold of [0, 6, 15]) {
        const stored = Math.fround(1 + (slot | (piece << 6) | ((best + 1) << 8) | (near << 17) | (refold << 18)));
        expect(stored).toBeGreaterThan(0);
        const id = stored - 1;
        expect([id & 63, (id >> 6) & 3, ((id >> 8) & 511) - 1, (id >> 17) & 1, id >> 18])
          .toEqual([slot, piece, best, near, refold]);
      }
    }
  });

  it('retains ordered references across mask boundaries and rebuilds debug lists', () => {
    const { geometry, shading } = splitMarchEntries();
    expect(geometry).toContain('splitKeep[u32(e) / 22u] |= 1u << (u32(e) % 22u)');
    expect(geometry.indexOf('splitKeep[')).toBeGreaterThan(geometry.indexOf('if (rayCull)'));
    expect(shading).toContain('let index = lane * 22u + countTrailingZeros(bits);');
    expect(shading).toContain('if (slot != prevSlot) { gPixN++; prevSlot = slot; }');
    expect(shading).toContain('gDebugWoundRows = splitInfo.z;');
    const full = Array.from({length: 64}, (_, i) => i);
    for (const indices of [[], [0, 21, 22, 43, 44, 63], full]) {
      const masks = new Float32Array(3);
      for (const i of indices) {
        const lane = Math.floor(i / 22);
        masks[lane] = masks[lane]! | (1 << (i % 22));
      }
      const kept: number[] = [];
      masks.forEach((bits, lane) => {
        for (; bits; bits &= bits - 1) kept.push(lane * 22 + 31 - Math.clz32(bits & -bits));
      });
      expect(kept).toEqual(indices);
    }
  });
});

describe('mesh geometry specialization', () => {
  it('removes the general field from both geometry call sites and preserves the complete shade entry', () => {
    const reference = splitMarchEntries();
    const mesh = splitMarchEntries(true);
    const geometry = code(marchBodyForCompute(mesh.geometry));
    expect(geometry).not.toMatch(/\bmapBody\(/);
    expect(geometry).toContain('dres0 = mapWoundedLean(camPos + rd * s,');
    expect(geometry).toContain('dres = mapWoundedLean(camPos + rd * t,');
    expect(geometry).toContain('dres = mapLean(camPos + rd * t,');
    expect(code(reference.geometry)).toContain('dres0 = mapBody(');
    expect(mesh.shading).toBe(reference.shading);
  });

  it('checks just the drawn slots and the shared slot-zero list gate on each dispatch', () => {
    const data = new Float32Array(3 * REC_VEC4S * 4);
    const base = 2 * REC_VEC4S * 4;
    data[base + REC_HEAD_WCOUNT * 4 + 3] = 70;
    data[REC_COUNTS2 * 4] = 4; // undrawn slot
    expect(meshWalkEligible(data, [])).toBe(false);
    expect(meshWalkEligible(data, [1, 2])).toBe(true);
    expect(meshWalkEligible(data, [0, 2])).toBe(false);
    for (const index of [REC_COUNTS2 * 4 + 3, base + REC_COUNTS2 * 4, base + REC_MELT * 4,
      base + REC_SPLIT_N * 4 + 2, base + REC_VOL_POSE0 * 4 + 3]) {
      data[index] = 1;
      expect(meshWalkEligible(data, [1, 2])).toBe(false);
      data[index] = 0;
      expect(meshWalkEligible(data, [1, 2])).toBe(true);
    }
    data[base + REC_HEAD_WCOUNT * 4 + 3] = NaN;
    expect(meshWalkEligible(data, [1, 2])).toBe(false);
  });
});

describe('mesh surface specialization', () => {
  it('keeps wound and rest noise samples per slot, then restores the pinned hit', () => {
    const shader = code(meshShadeBody());
    const field = shader.slice(0, shader.indexOf('var<private> gCullUB'));
    expect(field.split('\n')[0]).toBe(MAP_BODY.split('\n')[0]);
    expect(field).toContain('tileRunEnd(rFirst)');
    expect(field).toContain('applyWounds(carved, pIn,');
    expect(field).toContain('noiseLocal(pIn, shift), band)');
    const noise = field.indexOf('fbm(anchor * 3.0) * noiseCfg.x');
    expect(noise).toBeGreaterThan(field.indexOf('applyWounds('));
    expect(field.indexOf('if (result.x < dUnion)')).toBeGreaterThan(noise);
    expect(field).toContain('select(bestSlot, gPinSlot, gPinSlot >= 0)');
    expect(field).toContain('loadInstance(inst, wantSlot)');
    expect(field).not.toMatch(/applyBones\(|sampleHandVolume\(|splitMoveBack\(|limbSwitch\(/);
    expect(shader).toContain('fn mapLean(');
    expect(MAP_BODY).toContain('applyBones(');
  });

  it('keeps the burn probe signature and returns its input for zero SDF bone rows', () => {
    const header = APPLY_BONES.split('\n')[0];
    expect(MESH_APPLY_BONES).toBe(header + ' return dIn; }');
  });
});

it('specializes only the guaranteed mesh lanes in surface and gradient reads', () => {
  const surface = splitMarchEntries().shading;
  const mesh = code(meshSurfaceReads(surface));
  const gradient = code(meshSurfaceReads(NG_BODY));
  expect(mesh).not.toMatch(/gInstSplitOpen|gInstMelt\.x|gInstCounts2\.x/);
  expect(mesh).toContain('gInstMelt.w');
  expect(mesh).toContain('gInstCounts2.y');
  expect(gradient).not.toMatch(/gInstVolPose0\.w|gInstCounts2\.x/);
  expect(gradient).toContain('ngWounds(');
  expect(gradient).toContain('ngExcluded(');
  expect(NG_BODY).toContain('gInstCounts2.x');
  expect(surface).toContain('gInstSplitOpen');
});

describe('mesh normal scan', () => {
  it('uses the surviving tiles and still differentiates blends, carves and wounds', () => {
    const source = meshGradientHelpers(meshSurfaceReads);
    const group = code(source.find(src => src.startsWith('fn ngGroup('))!);
    const body = code(source.find(src => src.startsWith('fn ngBody('))!);
    expect(group).toContain('(d.x + counts.w * 4.0) * grp.z');
    expect(group).toContain('ngSmin(d, dg, B.w)');
    expect(body).toContain('ngGroup(d, p, data, gInstCounts, gBand, tileBounds');
    expect(body).toContain('ngSmax(d, -cutter, B.w)');
    expect(body).toContain('ngWounds(d, p, data');
    expect(body + group).not.toMatch(/ngExcluded\(|clusterSkipped/);
    const base = splitMarchEntries(true);
    expect(base.geometry).toContain('hitField.x, hitField.w, hitSplitF, t');
    expect(base.shading).toContain('let hitSplitF = splitRay.z;');
    expect(base.shading).toContain('mapLean(probeP, data, inst, instCfg).x');
  });
});
