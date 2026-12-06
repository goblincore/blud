// src/lab/sdf-zombie/webgpu/march/body/blocks/post/wound-pom.wgsl.test.ts
//
// POM SPIKE, WOUNDS (wound-pom.wgsl.ts, ?pom=wound). Text only; the GPU proof is
// docs/dev-notes/2026-12-03-pom-spike/wound-stills.mjs.
import { describe, expect, it } from 'vitest';
import { MARCH_TRACE_POST } from '../../trace.wgsl';
import { WOUND_POM_STEPS, woundPomBlock } from './wound-pom.wgsl';
import { pomBlock } from './body-pom.wgsl';
import { pomAtlasUrl, pomMode } from '../../../pom-flag';
import { WOUND_RELIEF, woundReliefName } from '../../../wound-relief';

describe('wound pom', () => {
  it('is ?pom=wound only, and turns the body trace and the atlas swap off', () => {
    expect(pomMode('?pom=wound')).toBe('wound');
    for (const m of ['off', 'carve', 'flat'] as const) expect(woundPomBlock(m)).toBe('');
    expect(pomBlock('wound')).toBe('');
    expect(pomAtlasUrl('/assets/lab/zombie-body-n.png', 'wound', '')).toBe('/assets/lab/zombie-body-n.png');
  });

  it('is in the shipped trace (on by default since 2026-12-06), at the layered preset', () => {
    expect(MARCH_TRACE_POST).toContain(woundPomBlock('wound', 'layered'));
  });

  it('runs only on wound pixels off a cut face, and pushes t', () => {
    const b = woundPomBlock('wound');
    expect(b).toContain('if (wm > 0.05 && cutFace < 0.5 && hitBest >= 0) {');
    expect(b).toContain(`wpomI <= ${WOUND_POM_STEPS}`);
    expect(b).toContain('t = t + wpomHitS;');
    // ...and only below the pre-wound skin, not on the lip or the stained skin the mask also covers.
    expect(b).toContain('-hitField.w');
    expect(b).not.toContain('discard');
    expect(b).not.toContain('mapBody(');
  });

  it('with crowns on, the flaps take the relief too: half depth, no fat, the shade kept for the crown colour', () => {
    const b = woundPomBlock('wound', 'layered', true);
    expect(b).toContain('(-hitField.w > 0.003 || crwHit)');
    expect(b).toContain('select(1.0, 0.5, crwHit)');
    expect(b).toContain(', 0.0, crwHit)');
    expect(b).toContain('wpomShade = mix(');
    expect(woundPomBlock('wound', 'layered', false)).not.toContain('crwHit');
  });

  it('every local of every preset carries the wpom prefix', () => {
    for (const name of Object.keys(WOUND_RELIEF) as (keyof typeof WOUND_RELIEF)[]) {
      const lets = [...woundPomBlock('wound', name).matchAll(/\b(?:let|var) (\w+)/g)].map(m => m[1]!);
      expect(lets.length).toBeGreaterThan(10);
      for (const l of lets) expect(l.startsWith('wpom')).toBe(true);
    }
  });

  it('picks the preset from ?wpom, layered by default, and writes its numbers into the block', () => {
    expect(woundReliefName('')).toBe('layered');
    expect(woundReliefName('?pom=wound&wpom=shred')).toBe('shred');
    expect(woundReliefName('?wpom=nonsense')).toBe('layered');
    expect(woundPomBlock('wound', 'shred')).toContain(`* ${WOUND_RELIEF.shred.across}.0`);
    expect(woundPomBlock('wound', 'layered')).toContain('wpomHM');
    expect(woundPomBlock('wound', 'fibre')).not.toContain('wpomHM');
    expect(woundPomBlock('wound', 'fibre')).toContain('let wpomFat = 0.0;');
  });
});
