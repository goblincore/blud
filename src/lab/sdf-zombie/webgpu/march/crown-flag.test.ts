// src/lab/sdf-zombie/webgpu/march/crown-flag.test.ts
//
// CROWN WOUNDS SPIKE (crown-flag.ts). Text and arithmetic only; the GPU proof is
// docs/dev-notes/2026-12-03-pom-spike/wound-stills.mjs with ?crown.
import { describe, expect, it } from 'vitest';
import {
  CROWN, CROWN_MOTION, CROWN_REACH_RIM, crownColour, crownGlobals, crownGrowth, crownHitCapture, crownMask, crownMode,
  crownAgeOverride, crownReachDepths, crownReachK, crownTerm, woundReachFactorWgsl,
} from './crown-flag';
import { WOUND_LIST_BLOCK } from './body/blocks/setup/wound-list.wgsl';
import { APPLY_WOUNDS } from './fields/wounds.wgsl';
import { MARCH_TRACE_POST } from './body/trace.wgsl';
import { SHADING_NORMAL_BLOCK } from './body/blocks/post/shading-normal.wgsl';
import { WOUND_MASKS_BLOCK } from './body/blocks/post/wound-masks.wgsl';
import { WOUND_FLAG, crownGridFloors, woundFlagBits, woundReachBound } from '../zombie-gpu';
import { wallHitCapture } from './saw-walls';

describe('crown flag', () => {
  it('is the splash round by default (since 2026-12-06), off on ?crown=off, blast or every crater by value', () => {
    expect(crownMode('')).toBe('splash');
    expect(crownMode('?level=arena')).toBe('splash');
    expect(crownMode('?crown=off')).toBe('off');
    expect(crownMode('?crown')).toBe('splash');
    expect(crownMode('?crown=1')).toBe('splash');
    expect(crownMode('?crown=blast')).toBe('blast');
    expect(crownMode('?crown=all')).toBe('all');
  });

  it('is in the shipped shader text (the default), and every piece is empty with ?crown=off', () => {
    expect(APPLY_WOUNDS).toContain('crownWall');
    expect(APPLY_WOUNDS).toContain(`let reach = w.w * max(${crownReachK().toFixed(2).replace(/0+$/, '').replace(/\.$/, '.0')}, max(2.0, 2.0 * woundCfg.w + 3.0 * woundCfg2.x)) + 4.0 * woundCfg.y + slack;`);
    expect(MARCH_TRACE_POST).toContain('crwHit');
    expect(SHADING_NORMAL_BLOCK).toContain('crwHit');
    expect(WOUND_MASKS_BLOCK).toContain('crwHit');
    // The saw's walls (saw-walls.ts, on by default) share the crown's shading hooks through WALL_SHADE_MODE, and the
    // hit capture is the nearer wall of the two (wallHitCapture): the crown's test and the saw's, both.
    expect(MARCH_TRACE_POST).toContain(wallHitCapture());
    expect(MARCH_TRACE_POST).toContain('let crwAtC = crownAtHit(');
    expect(MARCH_TRACE_POST).toContain('let crwAtS = sawAtHit(');
    expect(SHADING_NORMAL_BLOCK).toContain('if (crwHit) { ngValid = false; }');
    expect(WOUND_MASKS_BLOCK).toContain('if (crwHit && dot(n, rd) > 0.0) { n = -n; }');
    // Under ?crown=off the capture is the saw's alone (the crown's own test of the hit is absent), and with
    // ?saw=plain as well it is nothing.
    expect(wallHitCapture('off', true)).toContain('let crwAt = sawAtHit(');
    expect(wallHitCapture('off', true)).not.toContain('crownAtHit');
    expect(wallHitCapture('off', false)).toBe('');
    for (const s of [crownTerm('off'), crownGlobals('off'), crownHitCapture('off'), crownMask('off'), crownColour('off')]) {
      expect(s).toBe('');
    }
    // Off, the reach is the lip's alone, in the fold and the per-ray list's preload alike.
    expect(woundReachFactorWgsl('off')).toBe('max(2.0, 2.0 * woundCfg.w + 3.0 * woundCfg2.x)');
    expect(WOUND_LIST_BLOCK).toContain(`let reach = w.w * ${woundReachFactorWgsl()} + 4.0`);
  });

  it('floors the crater grid\'s reach on the wounds that can wear a crown only', () => {
    const k = crownReachK();
    expect(crownGridFloors('off', 3, [0, 1, 2], [true, false, false])).toBeUndefined();
    expect(crownGridFloors('splash', 3, [0, 1, 2], [true, false, false])).toEqual([k, 0, 0]);
    expect(crownGridFloors('blast', 3, [0, 1, 2], [false, false, true])).toEqual([0, k, k]);
    expect(crownGridFloors('all', 2, [0, 0], undefined)).toEqual([k, k]);
  });

  it('crowns flagged (splash) wounds, blast too, or every non-burn crater, and only capped ones', () => {
    expect(crownTerm('splash')).toContain('if (!isBurn && (i32(wFlags.x) & 64) != 0 && length(wCap.xyz) > 0.5)');
    expect(crownTerm('blast')).toContain('!isBurn && ((i32(wFlags.x) & 64) != 0 || floor(wMeta.x + 0.001) == 1.0) && length(wCap.xyz) > 0.5');
    expect(crownTerm('all')).toContain('if (!isBurn && length(wCap.xyz) > 0.5)');
    // The post-hit test picks the same wounds.
    expect(crownGlobals('splash')).toContain('if (!(!isBurn && (i32(wFlags.x) & 64) != 0)) { continue; }');
  });

  it('is blended in from one wall function, near only where the wall can reach', () => {
    const t = crownTerm('splash');
    expect(t).toContain('let crwW = crownWall(p, dIn, w, wCap, wMeta, woundCfg.w, depth, d, crwK);');
    expect(t).toContain('d = smin(d, crwW.x, crwK);');
    expect(t).toContain('if (crwW.z > 0.5) { near = 1.0; }');
  });

  it('skips the wall exactly: only when its lower bound is past the blend of the field it would join', () => {
    const g = crownGlobals('splash');
    expect(g).toContain('if (crwHMax0 < 1e-5 || crwLb > dNow + 4.0 * kB) { return vec3<f32>(1e9, 0.0, 0.0); }');
    expect(g.indexOf('crwLb > dNow')).toBeLessThan(g.indexOf('atan2('));
    expect(g).toContain(`* ${CROWN.lipschitz}`);
    expect(CROWN.lipschitz).toBeLessThan(1);
  });

  it('measures height above the crater\'s own skin: never below its tangent plane, whatever part is nearer', () => {
    const g = crownGlobals('splash');
    expect(g).toContain(`let crwUp = max(dIn, crwAx - depth * ${CROWN.otherPart});`);
    expect(g).toContain('let crwS = clamp(crwUp, 0.0, crwH);');
    expect(g).not.toContain('clamp(dIn,');
  });

  it('fades the wall out toward its entry side instead of slicing it, the bound kept on the unfaded height', () => {
    const g = crownGlobals('splash');
    expect(g).toContain(`smoothstep(-${CROWN.entryFade[1]}, -${CROWN.entryFade[0]}, crwAx / max(depth, 1e-5))`);
    expect(g.indexOf('crwLb > dNow')).toBeLessThan(g.indexOf('let crwHMax = crwHMax0 * smoothstep('));
    expect(g).toContain('crwUp - crwHMax0');
  });

  it('stains only the crowned wound\'s own part', () => {
    expect(crownGlobals('splash')).toContain('let crwOwn = wFlags.y < 0.5 || (f32(prim) >= wFlags.z && f32(prim) < wFlags.w);');
  });

  it('ends in finger spikes: the top thins to nothing between them', () => {
    const g = crownGlobals('all');
    expect(g).toContain(`cos(crwTh * ${CROWN.fingers}.0`);
    expect(g).toContain('mix(1.0, crwF, smoothstep(0.35, 0.9, crwT))');
  });

  it('reads the hit off the walls themselves, then marks it wound, wet, and in the wound colour', () => {
    expect(crownHitCapture('splash')).toContain('let crwAt = crownAtHit(p, hitField.w, data, woundCfg, hitBest);');
    expect(crownHitCapture('splash')).toContain('let crwHit = crwAt.x < max(0.004, 3.0 * t * aaCfg.x);');
    expect(crownColour('splash')).toContain('else if (crwAt.z < 0.04)');
    expect(crownMask('splash')).toContain('gWoundTear = 0.5;');
    expect(crownMask('splash')).toContain('if (crwHit && dot(n, rd) > 0.0) { n = -n; }');
    expect(crownColour('splash')).toContain('if (crwHit) { albedo = deepColor');
  });

  it('rises, overshoots, rings and settles with the wound\'s age', () => {
    expect(crownGrowth(0)).toBe(0);
    const atRise = crownGrowth(CROWN_MOTION.rise);
    expect(atRise).toBeCloseTo(CROWN_MOTION.peak, 6);
    expect(crownGrowth(CROWN_MOTION.rise / 2)).toBeLessThan(atRise);
    expect(crownGrowth(5)).toBeCloseTo(1, 3);
    // The spring: below rest half a wobble after the peak, back above it a wobble after.
    expect(crownGrowth(CROWN_MOTION.rise + CROWN_MOTION.wobble / 2)).toBeLessThan(1);
    expect(crownGrowth(CROWN_MOTION.rise + CROWN_MOTION.wobble)).toBeGreaterThan(1);
    for (let a = 0; a < 3; a += 0.01) expect(crownGrowth(a)).toBeLessThanOrEqual(CROWN_MOTION.peak + 1e-9);
  });

  it('takes the live age unless ?crownage pins it', () => {
    expect(crownAgeOverride('')).toBeNull();
    expect(crownAgeOverride('?crown&crownage=0.05')).toBe(0.05);
    expect(crownAgeOverride('?crownage=-1')).toBeNull();
    expect(crownGlobals('splash')).toContain('let crwAge = max(wMeta.y, 0.0);');
  });

  it('reads the same bit the CPU writes for Wound.crown', () => {
    expect(WOUND_FLAG.crown).toBe(64);
    expect(woundFlagBits({ crown: true, tear: true })).toBe(64 + 8);
  });

  it('grows the wound reach to the crown at its peak, in the shader and on the CPU', () => {
    expect(crownReachK()).toBeGreaterThanOrEqual(crownReachDepths(CROWN_REACH_RIM));
    expect(crownReachDepths(CROWN_REACH_RIM)).toBeGreaterThan(crownReachDepths(1.15));
    expect(crownTerm('splash')).toBeTruthy();
    // CPU: the union bound takes the floor.
    const [, , , r0] = woundReachBound([[0, 0, 0]], [0.1], 1, 0.015, 1.15, 0.25);
    const [, , , r1] = woundReachBound([[0, 0, 0]], [0.1], 1, 0.015, 1.15, 0.25, crownReachK());
    expect(r1 - r0).toBeCloseTo(0.1 * (crownReachK() - 3.05), 6);
  });
});
