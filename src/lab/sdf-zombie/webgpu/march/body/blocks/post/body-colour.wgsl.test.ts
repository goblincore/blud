// src/lab/sdf-zombie/webgpu/march/body/blocks/post/body-colour.wgsl.test.ts
//
// BODY COLOUR (generated skins step 3; body-colour-flag.ts). Nothing here compiles a shader: the switch and the
// band's reads are pinned from text. The GPU proof is docs/dev-notes/2026-12-01-generated-skins/ (check-skin.mjs
// with ?bodycolour).
import { describe, expect, it } from 'vitest';
import { bodyColourEnabled } from '../../../body-colour-flag';
import { BODY_COLOUR_WGSL, BODY_NORMAL_BLOCK, bodyNormalBlock } from './body-normal.wgsl';

describe('body colour band', () => {
  it('selects the colour band for chaingunner and Mauler previews and explicit experiments', () => {
    for (const query of ['?gunnerFace=deadpan', '?gunnerFace=decayed', '?gunnerFace=four',
      '?spawn=chaingunner', '?character=chaingunner', '?bodycolour', '?dreamMauler=1', '?spawn=mauler-iron', '?character=mauler-iron']) {
      expect(bodyColourEnabled(query), query).toBe(true);
    }
    for (const query of ['', '?spawn=juggernaut', '?character=soldier', '?gunnerFace=unknown']) {
      expect(bodyColourEnabled(query), query).toBe(false);
    }
  });

  it('is left out of the default block', () => {
    expect(BODY_NORMAL_BLOCK).toBe(bodyNormalBlock(false));
    expect(BODY_NORMAL_BLOCK).not.toContain('nmapCol');
    expect(BODY_NORMAL_BLOCK).not.toContain('__BODY_COLOUR__');
  });

  it('with the flag, is the shipped block plus the band read and nothing else', () => {
    const on = bodyNormalBlock(true);
    expect(on).toContain(BODY_COLOUR_WGSL);
    expect(on.replace(BODY_COLOUR_WGSL, '')).toBe(bodyNormalBlock(false));
  });

  it('reads the band only on a version-3 atlas, half the texture down, under the normal map\'s mask', () => {
    expect(BODY_COLOUR_WGSL).toContain('round(nmapHdr.z) >= 3.0');
    expect(BODY_COLOUR_WGSL).toContain('i32(nmapDim.y) / 2');
    expect(BODY_COLOUR_WGSL).toContain('nmapCol.a * nmapMask');
    expect(BODY_COLOUR_WGSL).toContain('albedo * nmapCol.rgb * 2.0');
  });

  it('reads after the four normal taps it shares coordinates with', () => {
    const on = bodyNormalBlock(true);
    expect(on.indexOf('nmapFr.y).xyz * 2.0 - 1.0;')).toBeLessThan(on.indexOf('nmapCol'));
    expect(on.indexOf('nmapCol')).toBeLessThan(on.indexOf('let nmapRb'));
  });
});
