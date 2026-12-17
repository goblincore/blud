// On stock shaders, separate the cost of losing the lean walk from the added
// work up to the hit and the added work after it. Run under servers.sh.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { stage, damageScene } from './sampling-stage.mjs';
import { blockCosts, leanPaths } from './wound-work.mjs';

const out = process.argv[2];
if (!out) throw Error('expected output JSON filename');
// WOUNDED_LEAN=1 holds damage fixed instead. Compare two builds and the
// runtime fallback within the specialized build to expose compilation costs.
const compareLean = process.env.WOUNDED_LEAN === '1';
const names = compareLean
  ? ['stock','fallback','specialized','stockFlat','fallbackFlat','specializedFlat']
  : ['clean','general','wounded','cleanFlat','generalFlat','woundedFlat'];
const pages = [];
const relief = process.env.POM_OFF !== '1';
const report = { query:relief ? 'accum=0' : 'accum=0&pom=off', frames:16, warm:6, checks:{}, blocks:[] };
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const reset = async ev => {
  await ev("import('/src/lab/sdf-zombie/webgpu/sim-clock.ts').then(m=>m.resetSimClock())");
  await ev('(async()=>{ __sdfGame.step(12); await __sdfGame.resolveGpu(); })()',300000);
};
for (let i=0; i<2; i++) {
  const query=report.query+(compareLean && i ? '&woundedlean=1' : '');
  const ev = await stage('crowd',query);
  if (compareLean) {
    const enabled=await ev("import('/src/lab/sdf-zombie/webgpu/march/wound-work.wgsl.ts').then(m=>!!m.WOUNDED_LEAN)");
    if (enabled!==Boolean(i)) throw Error('wrong wounded evaluator');
    (report.queries??=[]).push(query);
  }
  pages.push(ev);
  await ev('__sdfGame.installDebugProbe(); __sdfGameDebug.pinComparisonTime(1.25)');
  await reset(ev);
  if (i || compareLean) {
    report.wounds = await damageScene(ev,'crowd');
    if (report.wounds.listed.reduce((a,b)=>a+b,0)!==417) throw Error('wrong damage fixture');
    await reset(ev);
  }
}
async function select(index) {
  const ev = pages[Number(compareLean ? index%3!==0 : index%3===2)];
  const lean = index%3!==1;
  const state = await ev(`(async()=>{
    const g=__sdfGame;
    g.setLeanWalk(${lean});
    g.setFlatAlbedo(${index>=3});
    g.step(${report.warm}); await g.resolveGpu(); await g.passTimings();
    return g.leanWalkState();
  })()`,120000);
  if (!state.compiled || state.enabled!==lean) throw Error('lean mode unavailable');
  return ev;
}
// Compare raw depth, including misses, before collecting timings.
const depths=[];
for (const [i,name] of names.entries()) {
  const ev = await select(i);
  await ev('__sdfGameDebug.readMarchTarget().then(()=>1)');
  const {w,h,rgba32f} = await ev('__sdfGameDebug.readMarchTarget()');
  const bytes = Buffer.from(rgba32f,'base64');
  if (w!==400 || h!==300 || bytes.length!==w*h*16) throw Error('invalid target');
  const depth = new Float32Array(w*h);
  for (let p=0;p<depth.length;p++) depth[p]=bytes.readFloatLE(16*p+12);
  const check = { colorDepth:hash(bytes), depth:hash(depth), hits:depth.filter(t=>t<1).length };
  if (!check.hits || check.hits===depth.length) throw Error('empty hit mask');
  report.checks[name]=check;
  depths.push(depth);
  if (i>=3) {
    const full=report.checks[names[i-3]];
    // Wound relief traces into the crater *after* the flat return and writes
    // its new depth. Require identical coverage and check raw depths with
    // that feature disabled as a separate control.
    const ref=depths[i-3];
    check.changedDepths=depth.filter((t,p)=>t!==ref[p]).length;
    check.changedCoverage=depth.filter((t,p)=>(t<1)!==(ref[p]<1)).length;
    check.maxDepthDelta=depth.reduce((v,t,p)=>Math.max(v,Math.abs(t-ref[p])),0);
    check.flatDeeper=depth.filter((t,p)=>t>ref[p]).length;
    console.log(name,check);
    if (((!relief || (!compareLean && name!=='woundedFlat')) && check.changedDepths>0) || check.changedCoverage>0 ||
        full.colorDepth===check.colorDepth) throw Error('invalid flat pass for '+name);
  }
}
if (compareLean) {
  // Mode 23 returns 2 for specialized rays. This reads the composed march
  // target, so count only visible pixels reporting the diagnostic.
  report.census=[];
  for (const [i,ev] of pages.entries()) {
    await ev(`(async()=>{
      const g=__sdfGame;
      g.setFlatAlbedo(false);
      g.setMarchDebugMode(23);
      g.step(6); await g.resolveGpu();
    })()`);
    const paths=leanPaths(await ev('__sdfGameDebug.readMarchTarget()'));
    console.log('walk census',i,paths);
    report.census.push(paths);
    await ev('__sdfGame.setMarchDebugMode(0)');
  }
  if (!report.census[1].wounded || report.census[0].wounded) throw Error('missing wounded walk');
} else if (report.checks.clean.depth!==report.checks.general.depth) throw Error('clean geometry changed');
// Balanced Latin square, repeated in reverse row order. Each condition
// appears twice in each slot and follows every other condition twice.
for (let round=0;round<12;round++) {
  const offset=round<6 ? round : 11-round;
  const block={};
  for (const slot of [0,1,5,2,4,3]) {
    const index=(slot+offset)%6;
    const ev=await select(index);
    const frames=await ev(`(async()=>{
      const g=__sdfGame, frames=[];
      for (let f=0;f<${report.frames};f++) {
        const t=performance.now();
        g.step(1,1/60);
        const cpu=performance.now()-t;
        await g.resolveGpu();
        const wall=performance.now()-t;
        const trace=await g.passTimings();
        if (!trace?.installed) throw Error('timestamps unavailable');
        frames.push({cpu,wall,samples:trace.samples});
      }
      return frames;
    })()`,120000);
    block[names[index]]=blockCosts(frames).march;
  }
  report.blocks.push(block);
  console.log(round,names.map(k=>block[k].toFixed(2)).join(' '));
}
const mean = fn=>report.blocks.reduce((sum,b)=>sum+fn(b),0)/report.blocks.length;
report.meanMarchMs=Object.fromEntries(names.map(k=>[k,mean(b=>b[k])]));
report.deltaMs=compareLean ? {
  fullSaving:mean(b=>b.stock-b.specialized),
  walkSaving:mean(b=>b.stockFlat-b.specializedFlat),
  sameShaderFullSaving:mean(b=>b.fallback-b.specialized),
  sameShaderWalkSaving:mean(b=>b.fallbackFlat-b.specializedFlat),
} : {
  total:mean(b=>b.wounded-b.clean),
  cleanGeneralPenalty:mean(b=>b.generalFlat-b.cleanFlat),
  remainingWalk:mean(b=>b.woundedFlat-b.generalFlat),
  postHit:mean(b=>(b.wounded-b.woundedFlat)-(b.clean-b.cleanFlat)),
};
console.log(report.deltaMs);
writeFileSync(out,JSON.stringify(report,null,2)+'\n');
process.exit(0);
