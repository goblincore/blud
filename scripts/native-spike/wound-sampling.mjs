// Frozen crowd control. Rotate all six combinations across two live pages
// to price the interaction with sampling without comparing different sessions.
import { writeFileSync } from 'node:fs';
import { stage, damageScene } from './sampling-stage.mjs';
import { blockCosts, comparePairs } from './wound-work.mjs';
import { checkModel, detailMask, woundSampling, vhsSeconds } from './checker-modes.mjs';

const out = process.argv[2];
if (!out) throw Error('expected output JSON filename');
const modes = ['Original','Selective','Hybrid'];
const pages = [];
const report = { frames:24, warm:12, blocks:[], comparisons:{} };
let reference, mask;
for (const lean of [false,true]) {
  const ev = await stage('crowd', woundSampling('selective')+(lean?'&woundedlean=1':''));
  pages.push(ev);
  if (await ev("import('/src/lab/sdf-zombie/webgpu/march/wound-work.wgsl.ts').then(m=>!!m.WOUNDED_LEAN)")!==lean) {
    throw Error('wrong wounded evaluator');
  }
  await ev(`__sdfGameDebug.pinComparisonTime(${vhsSeconds})`);
  const wounds = await damageScene(ev,'crowd');
  if (wounds.listed.reduce((a,b)=>a+b,0)!==417) throw Error('wrong wound count');
  await ev("import('/src/lab/sdf-zombie/webgpu/sim-clock.ts').then(m=>m.resetSimClock())");
  await ev('__sdfGame.step(12);__sdfGame.resolveGpu().then(()=>1)');
  const state = await ev('(()=>{const {clock,counts,...rest}=__sdfGame.simState().parts;return rest})()');
  const key = JSON.stringify({wounds,state});
  if (reference && reference!==key) throw Error('different frozen scene');
  reference=key;
}

async function select(ev,mode) {
  await ev.activate();
  const config = await ev(`(async()=>{
    const g=__sdfGame, button=document.querySelector('#render-compare button');
    const label=()=>document.querySelector('#render-compare span')?.textContent;
    const goal='${mode} · Target 30 FPS';
    for(let i=0;i<6 && label()!==goal;i++) button.click();
    if(label()!==goal || g.temporalAccum.on!==${mode!=='Original'}) throw Error('unexpected mode '+label());
    if(g.temporalAccum.on)g.resetTemporalAccum();
    g.step(${report.warm}); await g.resolveGpu(); await g.passTimings();
    return g.upscaleInfo();
  })()`,180000);
  checkModel('ship',config);
  if (mode!=='Original') {
    const current = await detailMask(ev);
    if (mask && current!==mask) throw Error('full-resolution mask drifted');
    report.maskTiles=current.split('1').length-1;
    if (!report.maskTiles) throw Error('missing full-resolution tiles');
    mask=current;
  }
}

// Exercise each pipeline before the measured rotations.
for (const ev of pages) for (const mode of modes) await select(ev,mode);
// Balanced Latin square. Each condition occupies each position once.
for (let round=0;round<6;round++) {
  const block={};
  for (const slot of [0,1,5,2,4,3]) {
    const index=(slot+round)%6, mode=modes[index%3], lean=index>=3;
    const ev=pages[Number(lean)];
    await select(ev,mode);
    const frames=await ev(`(async()=>{
      const g=__sdfGame, frames=[];
      for(let f=0;f<${report.frames};f++){
        const start=performance.now();
        g.step(1,1/60);
        const cpu=performance.now()-start;
        await g.resolveGpu();
        const wall=performance.now()-start;
        const trace=await g.passTimings();
        if(!trace?.installed)throw Error('missing timestamps');
        frames.push({cpu,wall,samples:trace.samples});
      }
      return frames;
    })()`,120000);
    block[mode+(lean?'Lean':'')]=blockCosts(frames);
  }
  report.blocks.push(block);
  console.log(round,modes.map(m=>[block[m].march,block[m+'Lean'].march].map(t=>t.toFixed(2)).join('/')).join(' '));
}
for(const mode of modes) {
  report.comparisons[mode]=comparePairs(report.blocks.map(b=>[b[mode],b[mode+'Lean']]));
  if(mode!=='Original') report.comparisons[mode+'VsOriginal']=comparePairs(report.blocks.map(b=>[b.Original,b[mode+'Lean']]));
}
writeFileSync(out,JSON.stringify(report,null,2)+'\n');
process.exit(0);
