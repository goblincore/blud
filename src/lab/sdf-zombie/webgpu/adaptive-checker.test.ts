import { describe, expect, it } from 'vitest';
// @ts-expect-error Three doesn't export declarations for the internal WGSL parser.
import WGSLNodeFunction from 'three/src/renderers/webgpu/nodes/WGSLNodeFunction.js';
import { adaptiveCheckerMode, CHECKER_REFRESH_WGSL } from './adaptive-checker.wgsl';
import { CHECKER_ACCUM_WGSL } from './sdf-layer';

describe('adaptive checkerboard', () => {
  const flags = '?accum=1&accumchecker=1&accummotion=0&accumsplit=0';
  it.each(['', flags, '?accumadaptive=1', '?accumchecker=1&accumadaptive=1',
    '?accum=0&accumchecker=1&accumadaptive=1', flags + '&accumadaptive=3'])('preserves the ordinary path on %s', query => {
    expect(adaptiveCheckerMode(query)).toBe(0);
  });
  it('enables adaptive reconstruction independently of a second march', () => {
    expect(adaptiveCheckerMode(flags + '&accumadaptive=1')).toBe(1);
    expect(adaptiveCheckerMode(flags + '&accumadaptive=2')).toBe(2);
  });
  it.each(['accummotion=0', 'accumsplit=0', 'accumchecker=1'])('requires %s for extra rays', flag => {
    expect(adaptiveCheckerMode(flags.replace(flag, '') + '&accumadaptive=2')).toBe(0);
  });
  it('avoids the fragment fallback for the extra pass', () => {
    expect(adaptiveCheckerMode(flags + '&accumadaptive=2&marchcompute=0')).toBe(0);
  });
  it('uses the same cell test on the compute and resolve sides', () => {
    expect(CHECKER_ACCUM_WGSL).toContain(CHECKER_REFRESH_WGSL);
    const params = (src: string) => new WGSLNodeFunction(src).inputs.map((i: { name: string }) => i.name);
    expect(params(CHECKER_REFRESH_WGSL)).toEqual(['primary','cell','offset']);
    expect(params(CHECKER_ACCUM_WGSL)).toEqual(['curTex','motionTex','histTex','sdHist','texCoord',
      'flipY','curInvVp','prevVp','nearFar','phase','cfg','edge','edgeT']);
  });
});
