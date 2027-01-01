// Compare Wounded Lean on identical replay frames. Run under native-spike/servers.sh.
// All pages replay from boot. Never re-render or advance the simulation to read a target.
import {createHash} from 'node:crypto';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {connectGame, sleep} from '../lib/sdf-closeup-stage.mjs';
import {frameCost,leanPaths} from './wound-work.mjs';
import {checkModel, vhsSeconds, woundSampling, verifyWoundSampling, detailMask} from './checker-modes.mjs';

const root = process.argv[2];
const file = JSON.parse(readFileSync(process.argv[3] ??
  'docs/dev-notes/demos/2026-12-16T14-21-31-290Z-room1.dem.json', 'utf8'));
const starts = [119,208,348,446,820];
const lastFrame = 1040;
if (!file.meta?.fromBoot || file.frames.length <= lastFrame) throw Error('need full from-boot replay');
const vite = Number(process.env.LAB_VITE_PORT), cdp = Number(process.env.LAB_CDP_PORT);
mkdirSync(root,{recursive:true});
const sampling=process.env.WOUND_SAMPLING;
if (sampling!==undefined && process.env.LEAN_CENSUS) throw Error('sampling requires the paired wounded lean replay');
const samplingQuery=woundSampling(sampling);
async function open(mode) {
  const {send,evaluate:ev} = await connectGame({vite,cdp,width:800,height:600});
  const q = new URLSearchParams(file.query); if (!q.has('enemySkins')) q.set('enemySkins', 'original'); // recorded before SD skins were the default
  q.set('demo','replay');
  q.delete('woundedlean');
  if (mode==='on') q.set('woundedlean','1');
  for(const [k,v] of new URLSearchParams(samplingQuery)) q.set(k,v);
  console.log('opening',mode,new Date());
  await send('Page.navigate',{url:`http://localhost:${vite}/sdf-game.html?${q}`});
  for(let i=0;i<900;i++) {
    await sleep(500);
    const ready=await ev('window.__warmGate?.phase==="ready" && __sdfGame.warmBackground().crowd').catch(()=>null);
    if (ready==='ready') break;
    if (ready==='failed'||i===899) throw Error('warmup '+ready);
  }
  await sleep(1200);
  checkModel('ship',await ev('window.g=__sdfGame;g.installDebugProbe();g.upscaleInfo()'));
  if (sampling) await verifyWoundSampling(ev,sampling);
  await ev(`g.demoReplayOpen(${JSON.stringify(file)})`,120000);
  await ev(`window.d=__sdfGameDebug;d.pinComparisonTime(${vhsSeconds});1`);
  if (await ev("import('/src/lab/sdf-zombie/webgpu/march/wound-work.wgsl.ts').then(m=>!!m.WOUNDED_LEAN)") !== (mode==='on')) throw Error('wrong wounded walk');
  if (!await ev('g.temporalStart.on')) throw Error('wrong replay mode');
  return {send,ev,timings:[]};
}

async function timeBlock(ev, timings, count) {
  const batch=await ev(`(async()=>{
    await g.passTimings();const rows=[];
    for (let i=0;i<${count};i++){
      const t=performance.now();
      const r=await g.demoReplayStep();
      const wall=performance.now()-t;
      rows.push([r.frame,wall,(await g.passTimings()).samples]);
    }
    return rows;
  })()`,120000);
  for (const [frame,wall,samples] of batch){
    const {march,upscale,gpu}=frameCost({samples,wall,cpu:0});
    timings.push({frame,march,upscale,gpu,wall});
  }
  return batch.at(-1)[0];
}

async function finish(ev) {
  const {stateTrace,eventMisses,firstDivergence}=await ev('g.demoReplayClose({resume:false})');
  if(stateTrace.length!==lastFrame+1||!stateTrace.every(Boolean)||eventMisses)throw Error('invalid trace '+JSON.stringify({length:stateTrace.length,expected:lastFrame+1,empty:stateTrace.filter(t=>!t).length,eventMisses,firstDivergence}));
  const hash=createHash('sha256').update(JSON.stringify(stateTrace)).digest('hex');
  return {hash,eventMisses,firstDivergence};
}

// Separate untimed run with one diagnostic frame per 12-tick timing block.
// Restore normal output immediately so the next sample has warm history.
if (process.env.LEAN_CENSUS==='1') {
  const {send,ev}=await open('on');
  await send('Page.bringToFront');
  const samples=[];
  let last=-1;
  for (const start of starts) for (const offset of [37,25,13,1]) {
    const frame=start-offset;
    await ev(`g.demoReplayStep(${frame-last-1})`,180000);
    const tick=await ev('g.setMarchDebugMode(23);g.demoReplayStep()');
    if (tick.frame!==frame) throw Error('wrong census tick');
    // readMarchTarget calls step(0), adding a spurious trace entry. The
    // current pre-upscale input on Original is the same target without a draw.
    const target=await ev('d.readCheckerInput()');
    if (target.w!==400 || target.h!==300) throw Error('wrong census size');
    samples.push({frame,...leanPaths(target)});
    await ev('g.setMarchDebugMode(0)');
    last=frame;
  }
  await ev(`g.demoReplayStep(${lastFrame-last})`,180000);
  const trace=await finish(ev);
  await send('Page.close');
  if (!samples.some(s=>s.wounded)) throw Error('no visible wounded walk');
  writeFileSync(root+'/lean-census.json',JSON.stringify({...trace,samples},null,2)+'\n');
  process.exit(0);
}

// Alternate which tab goes first. Both histories stay warm in their own page.
async function compare() {
  const order = process.env.REVERSE_BOOT === '1' ? ['off','on'] : ['on','off'];
  const pages = {};
  for (const mode of order) pages[mode] = await open(mode);
  const masks=new Map();
  let last=-1;
  for(const start of starts){
    for (const {send,ev} of Object.values(pages)){
      await send('Page.bringToFront');
      await ev(`g.demoReplayStep(${start-last-49})`,180000);
    }
    for(let block=0;block<4;block++){
      for(const mode of (block%2 ? [...order].reverse() : order)){
        const {send,ev,timings}=pages[mode];
        await send('Page.bringToFront');
        last=await timeBlock(ev,timings,12);
        if(last!==start-49+12*(block+1))throw Error('different replay frames');
      }
    }
    // Read only after timing each window. Match the twelve image ticks from the resolution trial.
    for(const [mode,{send,ev}] of Object.entries(pages)){
      await send('Page.bringToFront');
      for (let f=start; f<start+12; f++) {
        if ((await ev('g.demoReplayStep()')).frame!==f) throw Error('wrong capture tick');
        if (sampling) {
          const mask=await detailMask(ev);
          if (masks.has(f) && masks.get(f)!==mask) throw Error('different masks on frame '+f);
          masks.set(f,mask);
        }
        const {w,h,rgba32f}=await ev('d.readUpscaledCharacters()');
        const buf=Buffer.from(rgba32f,'base64');
        if(w!==800||h!==600||buf.length!==w*h*16) throw Error('bad upscaled frame');
        writeFileSync(root+'/'+mode+'-'+f+'.bin',buf);
      }
    }
    last=start+11;
    console.log('paired through',last);
  }
  const result={};
  if (sampling) {
    if (masks.size!==60) throw Error('incomplete mask comparison');
    result.sampling=sampling;
    result.masksHash=createHash('sha256').update([...masks.values()].join('')).digest('hex');
    result.maskTiles=[...masks.values()].map(mask=>mask.split('1').length-1);
  }
  for(const [mode,{send,ev,timings}] of Object.entries(pages)){
    await send('Page.bringToFront');
    await ev(`g.demoReplayStep(${lastFrame-last})`,180000);
    const trace=await finish(ev);
    result[mode]={...trace,timings};
    await send('Page.close');
  }
  if (result.off.hash!==result.on.hash) throw Error('simulation drift');
  writeFileSync(root+'/wound-lean.json',JSON.stringify(result,null,2)+'\n');
}
await compare();
process.exit(0);
