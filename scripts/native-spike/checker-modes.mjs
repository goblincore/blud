// Shared mode URLs for the matched crowd and recorded demo comparisons.
export const vhsSeconds = 1.25;
const checker = 'accum=1&accumchecker=1&accumsplit=0&accummotion=0&accumedge=1';
const adaptive = checker + '&accumadaptive=1';
export const modelName = mode => (process.env.CHECKER_MODEL ?? 'checker-long') + '-' + mode;
const trained = mode => adaptive + '&upscale=trained&upscalemodel=' + encodeURIComponent(modelName(mode));
export const queries = {
  ship:'', two:'rendercompare=1', selective:'rendercompare=1&selective=1', budget:'rendercompare=1&selective=budget',
  tiered:'rendercompare=1&selective=tiered', hybrid:'rendercompare=1&selective=hybrid', fixed:checker, adaptive, extra:checker+'&accumadaptive=2',
  phase:trained('phase'), rgb:trained('rgb'),
};

export function checkModel(mode, info) {
  const run = ['phase','rgb'].includes(mode) ? modelName(mode) : 't16-rgb-v32';
  if (!info.on || info.run !== run || info.inputs !== (mode==='phase'?'rgbp':'rgb') ||
      info.sharpen !== 0.5 || !info.emptyTileCulling || info.inSize.width!==400 || info.inSize.height!==300) {
    throw Error('unexpected '+mode+' stage '+JSON.stringify(info));
  }
}
