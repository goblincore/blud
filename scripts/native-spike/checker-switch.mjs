// Alternate the live K modes in one warmed tab so background throttling can't bias separate pages.
// Run with servers.sh node scripts/native-spike/checker-switch.mjs OUTPUT.json
import { writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { stage, damageScene } from './sampling-stage.mjs';
import { blockCosts, comparePairs } from './wound-work.mjs';
import { queries, vhsSeconds, checkModel } from './checker-modes.mjs';

if (!process.argv[2]) throw Error('provide a destination JSON path');
const ev=await stage('crowd',queries.tiered);
await ev(`__sdfGameDebug.pinComparisonTime(${vhsSeconds});1`);
const cfg=await ev(`(async()=>{
 const {w,h}=await __sdfGameDebug.readMarchTarget();
 return {w,h,info:__sdfGame.upscaleInfo()};
})()`);
if(cfg.w!==400||cfg.h!==300||!cfg.info)throw Error('config');
checkModel('tiered',cfg.info);
const wounds=await damageScene(ev,'crowd');
if(wounds.listed.reduce((a,b)=>a+b,0)!==417)throw Error('fixture');
// Each mode occupies each position once per four blocks. Reverse the order for the second pass.
const report={wounds,blocks:[],timings:{},traces:[]};
const orders=['OHAS','HSOA','SAHO','AOSH','AOSH','SAHO','HSOA','OHAS'];
const names={S:'Selective',A:'Three-tier',O:'Original',H:'Hybrid'};
for(const order of orders){
 const block={};
 let trace;
 for(const k of order){
  const mode=names[k];
  const {rows,states}=await ev(`(async()=>{
   const g=__sdfGame;
   const button=document.querySelector('#render-compare button');
   const label=()=>document.querySelector('#render-compare span').textContent;
   for(let i=0;i<6&&!label().startsWith('${mode}');i++)button.click();
   if(!label().startsWith('${mode}'))throw Error('wrong mode');
   (await import('/src/lab/sdf-zombie/webgpu/sim-clock.ts')).resetSimClock();
   if (g.temporalAccum.on)g.resetTemporalAccum();
   const rows=[],states=[],p=g.pose().pos;
   await g.resolveGpu();await g.passTimings();
   for(let f=0;f<24;f++){
    const start=performance.now();
    g.setPose(p[0],p[2],Math.PI+0.26*Math.sin((f+${report.blocks.length}*16)*2*Math.PI/60),-0.12);
    g.step(1,1/60);
    const cpu=performance.now()-start;
    await g.resolveGpu();
    const wall=performance.now()-start;
    const {samples}=await g.passTimings();
    if(f>=8){
     rows.push({wall,cpu,samples});
     const {clock,counts,...parts}=g.simState().parts;
     states.push(parts);
    }
   }
   return {rows,states};
  })()`);
  const digest=createHash('sha256').update(JSON.stringify(states)).digest('hex');
  if (trace&&trace!==digest)throw Error('simulation drift');
  trace=digest;
  const c=block[mode]=blockCosts(rows);
  console.log(order,mode,...['wall','gpu','march'].map(name=>c[name].toFixed(2)));
 }
 report.blocks.push(block);
 report.traces.push(trace);
 for(const mode of ['Selective','Three-tier','Hybrid'])report.timings[mode]=comparePairs(report.blocks.map(b=>[b.Original,b[mode]]));
 writeFileSync(process.argv[2],JSON.stringify(report,null,2)+'\n');
}
process.exit(0);
