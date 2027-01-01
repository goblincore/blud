// Compare sampling modes and trained weights during recorded motion. Run under native-spike/servers.sh.
// Usage: node scripts/native-spike/checker-replay.mjs OUT [from-boot.dem.json]
// Readbacks are outside timing experiments. Refuse comparisons if any simulation tick differs.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { connectGame, sleep } from '../lib/sdf-closeup-stage.mjs';
import { queries, checkModel, vhsSeconds } from './checker-modes.mjs';

const out = process.argv[2];
const file = JSON.parse(readFileSync(process.argv[3] ??
  'docs/dev-notes/demos/2026-11-30T19-50-28-942Z-room5.dem.json','utf8'));
if (!file.meta?.fromBoot) throw Error('need a from-boot demo');
const starts = (process.env.STARTS ?? '98,119,144,224').split(',').map(Number);
const frames = starts.flatMap(start=>Array.from({length:12},(_,i)=>start+i));
if (frames.some((f,i)=>!Number.isInteger(f)||f<0||f>=file.frames.length||(i && f<=frames[i-1]))) throw Error('bad demo frame range');
const modes = (process.env.MODES ?? 'ship,adaptive,phase,rgb,two').split(',');
const report = {frames,starts,query:file.query,recorded:file.startedAt,vhsSeconds,modes:{}};
const vite = Number(process.env.LAB_VITE_PORT), cdp = Number(process.env.LAB_CDP_PORT);
mkdirSync(out,{recursive:true});
let reference;
const cappedMasks = new Map();
for (const mode of modes) {
  if (!Object.hasOwn(queries,mode)) throw Error(mode);
  const {send,evaluate:ev} = await connectGame({vite,cdp,width:800,height:600});
  const q = new URLSearchParams(file.query); if (!q.has('enemySkins')) q.set('enemySkins', 'original'); // recorded before SD skins were the default
  q.set('demo','replay');
  for(const [k,v] of new URLSearchParams(queries[mode])) q.set(k,v);
  console.log('opening', mode);
  await send('Page.navigate',{url:`http://localhost:${vite}/sdf-game.html?${q}`});
  for (let i=0;i<480;i++) {
    await sleep(500);
    if(await ev('window.__warmGate?.phase').catch(()=>null)==='ready') break;
    if(i===479)throw Error('boot');
  }
  // The loader can finish before the crowd compute pipelines. A cold replay
  // would briefly use the fragment fallback and invalidate the sampling test.
  for (let i=0; i<600; i++) {
    const crowd=await ev('__sdfGame.warmBackground().crowd');
    if (crowd==='ready') break;
    if (crowd==='failed' || i===599) throw Error('crowd warmup '+crowd);
    await sleep(500);
  }
  await sleep(1500);
  const info = await ev(`(() => {
    __sdfGame.installDebugProbe();
    if (__sdfGame.temporalAccum.on !== ${mode!=='ship'}) throw Error('incorrect sampling');
    document.querySelector('#render-compare')?.remove();
    return __sdfGame.upscaleInfo();
  })()`);
  checkModel(mode,info);
  await ev(`__sdfGame.demoReplayOpen(${JSON.stringify(file)})`,120000);
  await ev(`__sdfGameDebug.pinComparisonTime(${vhsSeconds});1`);
  let last=-1;
  const hits=[];
  for(const f of frames) {
    const step=await ev(`__sdfGame.demoReplayStep(${f-last})`,180000);
    if(step.frame!==f) throw Error('wrong frame');
    last=f;
    if (['selective','budget','hybrid','tiered'].includes(mode)) {
      const map=await ev("import('/src/lab/sdf-zombie/webgpu/selective-march.ts').then(m=>m.readDetailMap(400,300))");
      if (!map) throw Error('selective mask missing');
      if (mode==='tiered') {
        const edges=await ev("import('/src/lab/sdf-zombie/webgpu/selective-march.ts').then(m=>m.readDetailMap(400,300,true))");
        writeFileSync(out+'/tiered-edges-'+f+'.json', JSON.stringify(edges));
      }
      const encoded=JSON.stringify(map);
      if (mode!=='selective') {
        if (map.flat().filter(Boolean).length>187) throw Error('mask exceeds 10% of T16 input');
        if (cappedMasks.has(f) && cappedMasks.get(f)!==encoded) throw Error('different full-rate tiles on frame '+f);
        cappedMasks.set(f,encoded);
      }
      writeFileSync(out+'/'+mode+'-mask-'+f+'.json',encoded);
    }
    const {w,h,rgba32f}=await ev('__sdfGameDebug.readUpscaledCharacters()');
    const raw=Buffer.from(rgba32f,'base64');
    if(w!==800||h!==600||raw.length!==w*h*16) throw Error('unexpected upscaled size '+w+'x'+h);
    let n=0;
    for(let i=12;i<raw.length;i+=16) if(raw.readFloatLE(i)<1)n++;
    hits.push(n);
    writeFileSync(out+'/'+mode+'-'+f+'.bin',raw);
    const shot=await send('Page.captureScreenshot',{format:'png'});
    writeFileSync(out+'/'+mode+'-'+f+'.png',Buffer.from(shot.result.data,'base64'));
    if(hits.length%12===0) console.log(mode, f, n, step.matches);
  }
  const {stateTrace,firstDivergence,eventMisses}=await ev('__sdfGame.demoReplayClose()');
  if (stateTrace.length!==last+1 || !stateTrace.every(Boolean) || eventMisses || !hits.some(Boolean)) throw Error('invalid replay');
  const hash=createHash('sha256').update(JSON.stringify(stateTrace)).digest('hex');
  reference ??= hash;
  if (reference!==hash) throw Error('replay drift '+mode);
  report.modes[mode]={info,hash,firstDivergence,eventMisses,hits};
  console.log('trace',mode,hash.slice(0,10),'first divergence from recording',firstDivergence);
  writeFileSync(out+'/replay.json',JSON.stringify(report,null,2)+'\n');
  await send('Page.close');
}
process.exit(0);
