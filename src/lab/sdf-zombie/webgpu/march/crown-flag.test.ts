// src/lab/sdf-zombie/webgpu/march/crown-flag.test.ts
//
// CROWN WOUNDS SPIKE (crown-flag.ts). Text and arithmetic only; the GPU proof is
// docs/dev-notes/2026-12-03-pom-spike/wound-stills.mjs with ?crown.
import { describe, expect, it } from 'vitest';
import { CROWN, crownColour, crownGlobals, crownHitCapture, crownMode, crownReachDepths, crownTerm } from './crown-flag';
import { APPLY_WOUNDS } from './fields/wounds.wgsl';
import { MARCH_TRACE_LOOP, MARCH_TRACE_POST } from './body/trace.wgsl';
import { REFINE_LOOP } from './body/entry.wgsl';
import { SHADING_NORMAL_BLOCK } from './body/blocks/post/shading-normal.wgsl';
import { WOUND_FLAG, woundFlagBits } from '../zombie-gpu';

describe('crown flag', () => {
  it('is off unless ?crown; the splash round by default, blast or every crater by value', () => {
    expect(crownMode('')).toBe('off');
    expect(crownMode('?crown')).toBe('splash');
    expect(crownMode('?crown=1')).toBe('splash');
    expect(crownMode('?crown=blast')).toBe('blast');
    expect(crownMode('?crown=all')).toBe('all');
  });

  it('leaves the shipped shader text alone', () => {
    expect(APPLY_WOUNDS).not.toContain('crw');
    expect(APPLY_WOUNDS).not.toContain('gCrownTouch');
    expect(MARCH_TRACE_LOOP).not.toContain('gCrownTouch');
    expect(REFINE_LOOP).not.toContain('gCrownTouch');
    expect(SHADING_NORMAL_BLOCK).not.toContain('crwHit');
    expect(MARCH_TRACE_POST).not.toContain('crwHit');
    expect(crownTerm('off')).toBe('');
    expect(crownGlobals('off')).toBe('');
  });

  it('crowns flagged (splash) wounds, blast too, or every non-burn crater, and only capped ones', () => {
    expect(crownTerm('splash')).toContain('if (!isBurn && (i32(wFlags.x) & 64) != 0 && length(wCap.xyz) > 0.5)');
    expect(crownTerm('blast')).toContain('!isBurn && ((i32(wFlags.x) & 64) != 0 || floor(wMeta.x + 0.001) == 1.0) && length(wCap.xyz) > 0.5');
    expect(crownTerm('all')).toContain('if (!isBurn && length(wCap.xyz) > 0.5)');
  });

  it('is unioned in as a scaled bound, marks the near zone and the normal cue', () => {
    const t = crownTerm('blast');
    expect(t).toContain('d = smin(d, crwD,');
    expect(t).toContain(`* ${CROWN.lipschitz}`);
    expect(CROWN.lipschitz).toBeLessThan(1);
    expect(t).toContain('near = 1.0;');
    expect(t).toContain('gCrownTouch = 1.0;');
    const lets = [...t.matchAll(/\b(?:let|var) (\w+)/g)].map(m => m[1]!);
    for (const l of lets) expect(l.startsWith('crw')).toBe(true);
  });

  it('captures the hit cue once, before the normal, and colours only a crown hit', () => {
    expect(crownHitCapture('blast')).toContain('let crwHit = gCrownTouch > 0.5;');
    expect(crownColour('blast')).toContain('if (crwHit) { albedo = deepColor');
    expect(crownHitCapture('off') + crownColour('off')).toBe('');
  });

  it('ends in finger spikes: the top thins to nothing between them', () => {
    expect(crownTerm('all')).toContain(`cos(crwTh * ${CROWN.fingers}.0`);
    expect(crownTerm('all')).toContain('mix(1.0, crwF, smoothstep(0.35, 0.9, crwT))');
  });

  it('reads the same bit the CPU writes for Wound.crown', () => {
    expect(WOUND_FLAG.crown).toBe(64);
    expect(woundFlagBits({ crown: true, tear: true })).toBe(64 + 8);
  });

  it('stays inside the per-wound reach the game already uses (2 x rimOffset + 3 x rimWidth depths)', () => {
    // zombie-gpu.ts: rimOffset 1.15, rimWidth 0.25. Grow the reach (applyWounds, woundReachBound) before this fails.
    expect(crownReachDepths(1.15)).toBeLessThan(Math.max(2, 2 * 1.15 + 3 * 0.25));
  });
});
