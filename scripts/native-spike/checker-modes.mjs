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

// Replay does not install the graphics menu. Use its budgeted equivalents on
// both fixtures, with the same live pipelines and no camera reprojection.
export function woundSampling(mode) {
  if (mode===undefined) return '';
  if (mode==='selective') return queries.budget;
  if (mode==='hybrid') return queries.hybrid;
  throw Error('WOUND_SAMPLING must be selective or hybrid');
}

export async function verifyWoundSampling(ev,mode) {
  const config=await ev(`({
    label:document.querySelector('#render-compare span')?.textContent,
    active:__sdfGame.temporalAccum.on,
    info:__sdfGame.upscaleInfo()
  })`);
  checkModel(mode,config.info);
  const expected=mode==='selective'?'Selective':'Hybrid';
  if(!config.active || config.label!==expected+' · Target 30 FPS') throw Error('wrong sampling '+JSON.stringify(config));
}

// Read only after timing. A mask change invalidates an evaluator-only pair.
export async function detailMask(ev) {
  const map=await ev("import('/src/lab/sdf-zombie/webgpu/selective-march.ts').then(m=>m.readDetailMap(400,300))");
  if(map?.length!==38 || map.some(row=>row.length!==50) || map.flat().filter(Boolean).length>187) {
    throw Error('missing or unbudgeted detail map');
  }
  return map.flat().join('');
}
