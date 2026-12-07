// src/lab/sdf-zombie/webgpu/march/body/blocks/post/body-pom.wgsl.test.ts
//
// POM SPIKE (march/pom-flag.ts, body-pom.wgsl.ts). Nothing here compiles a shader: the switch, the splice and the
// trace's contract are pinned from text. The GPU proof is docs/dev-notes/2026-12-03-pom-spike/ (pom-stills.mjs).
import { describe, expect, it } from 'vitest';
import { BODY_NORMAL_BLOCK, bodyNormalBlock } from './body-normal.wgsl';
import { POM_PROBE_STEPS, POM_STEPS, pomBlock } from './body-pom.wgsl';
import { pomAtlasUrl, pomMode } from '../../../pom-flag';

describe('pom flag', () => {
  it('is the crater-wall relief by default, off on ?pom=off, carve on a bare ?pom, flat on ?pom=flat', () => {
    expect(pomMode('')).toBe('wound');
    expect(pomMode('?level=arena&spawn=zombie')).toBe('wound');
    expect(pomMode('?pom=off')).toBe('off');
    expect(pomMode('?pom')).toBe('carve');
    expect(pomMode('?spawn=zombie&pom=1')).toBe('carve');
    expect(pomMode('?pom=flat')).toBe('flat');
  });

  it('swaps a shipped atlas for its pom-spike copy only when on (an explicit pomatlas always)', () => {
    expect(pomAtlasUrl('/assets/lab/zombie-body-n.png', 'off', '')).toBe('/assets/lab/zombie-body-n.png');
    expect(pomAtlasUrl('/assets/lab/zombie-body-n.png', 'off', '?pomatlas=/x.png')).toBe('/x.png');
    expect(pomAtlasUrl('/assets/lab/zombie-body-n.png', 'carve', '')).toBe('/assets/lab/pom-spike/zombie-body-nh.png');
    expect(pomAtlasUrl('/assets/lab/butcher-body-n.png', 'flat', '')).toBe('/assets/lab/pom-spike/butcher-body-nh.png');
    expect(pomAtlasUrl('/assets/lab/zombie-body-n.png', 'carve', '?pom&pomatlas=/.lab-tmp/a.png')).toBe('/.lab-tmp/a.png');
  });
});

describe('pom block', () => {
  it('is left out of the shipped block (the default is the crater-wall relief, which has no body trace)', () => {
    expect(BODY_NORMAL_BLOCK).toBe(bodyNormalBlock(false, 'off'));
    expect(BODY_NORMAL_BLOCK).not.toContain('pom');
    expect(BODY_NORMAL_BLOCK).not.toContain('__POM__');
  });

  it('with the flag, is the shipped block plus the trace and nothing else', () => {
    for (const mode of ['carve', 'flat'] as const) {
      const on = bodyNormalBlock(false, mode);
      expect(on).toContain(pomBlock(mode));
      expect(on.replace(pomBlock(mode), '')).toBe(bodyNormalBlock(false, 'off'));
    }
  });

  it('sits inside the region branch, before the region point is turned into the taps\' u and row', () => {
    const on = bodyNormalBlock(false, 'carve');
    const branch = on.indexOf('if (nmapBestD < 1e8 && nmapBestD > 1e-4 && nmapBRows > 0.0) {');
    expect(branch).toBeGreaterThan(0);
    expect(on.indexOf('POM SPIKE')).toBeGreaterThan(branch);
    expect(on.indexOf('POM SPIKE')).toBeLessThan(on.indexOf('let nmapRn = nmapBRad / nmapBestD;'));
  });

  it('runs only on an atlas with the PH header, moves the region point and pushes t', () => {
    const b = pomBlock('carve');
    expect(b).toContain('round(pomHdr.x) == 80.0 && round(pomHdr.y) == 72.0');
    expect(b).toContain('nmapBRad = pomX - pomA * pomWx;');
    expect(b).toContain('nmapBT = clamp(nmapBT + pomWx / pomL, 0.0, 1.0);');
    expect(b).toContain('t = t + pomHitS;');
    expect(b).toContain(`pomI <= ${POM_STEPS}`);
  });

  it('carve drops a ray that leaves the shell; flat measures from the tangent plane and never drops', () => {
    const carve = pomBlock('carve'), flat = pomBlock('flat');
    expect(carve).toContain('nmapBestD + pomK * pomWa - length(pomRv)');
    expect(carve).toContain('if (!pomBehind) { discard;');
    // ...only after the probe past the exit found nothing of the body behind it.
    expect(carve.indexOf('pomBehind = true')).toBeLessThan(carve.indexOf('if (!pomBehind) { discard;'));
    expect(carve).toContain(`pomJ < ${POM_PROBE_STEPS}`);
    expect(flat).toContain('let pomDepth = pomSs * pomCos;');
    expect(flat).not.toContain('discard');
    expect(flat).not.toContain('mapBody(');
    expect(pomBlock('off')).toBe('');
  });
});
