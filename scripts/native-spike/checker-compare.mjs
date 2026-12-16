// Matched T16 comparison. Run via servers.sh under the GPU lock, passing a scratch directory.
// CPU/GPU timing blocks exclude screenshots, hashes and readbacks. Each page gets foreground time.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { queries, checkModel, vhsSeconds } from './checker-modes.mjs';
import { stage, damageScene } from './sampling-stage.mjs';
import { blockCosts, comparePairs } from './wound-work.mjs';

const out = process.argv[2];
mkdirSync(out, { recursive:true });
const modes = (process.env.MODES ?? 'ship,fixed,adaptive,extra').split(',');
if (!modes.includes('ship') || modes.length < 2 || new Set(modes).size !== modes.length ||
    modes.some(m => !Object.hasOwn(queries,m))) throw Error('expected unique modes including ship');
const pages = {}, report = { configs:{}, traces:{}, blocks:[], timings:{}, vhsSeconds };
const save = () => writeFileSync(out+'/timings.json',JSON.stringify(report,null,2)+'\n');
const state = `(() => {const {clock,counts,...rest}=__sdfGame.simState().parts;return rest})()`;
function match(label,data) {
  const key = createHash('sha256').update(JSON.stringify(data)).digest('hex');
  if (report.traces[label] && report.traces[label]!==key) throw Error('drift '+label);
  report.traces[label]=key;
}
for (const name of modes) {
  // Compare the same live switch, including the same compute and resolve shaders.
  const playtest = modes.includes('two') && ['ship','adaptive','two'].includes(name);
  const query = playtest ? queries.two : queries[name];
  const ev = pages[name] = await stage('crowd',query);
  await ev(`__sdfGameDebug.pinComparisonTime(${vhsSeconds});1`);
  if (playtest) {
    const clicks = { two:0, ship:1, adaptive:2 }[name];
    await ev(`(() => {
      const button = document.querySelector('#render-compare button');
      if (!button) throw Error('Missing playtest controls');
      for (let i=0;i<${clicks};i++) button.click();
      __sdfGame.step(2);
    })()`);
  }
  const config = await ev(`(async()=>{
    const g=__sdfGame, {w,h}=await __sdfGameDebug.readMarchTarget();
    const {ADAPTIVE_CHECKER:mode}=await import('/src/lab/sdf-zombie/webgpu/adaptive-checker.wgsl.ts');
    const label = document.querySelector('#render-compare span')?.textContent;
    return {w,h,mode,label,info:g.upscaleInfo(),drawOnce:__warmDone.phases.drawOnce,acc:g.temporalAccum.on};
  })()`);
  if (config.mode!==Number(new URLSearchParams(query).get('accumadaptive')) ||
      (playtest && !config.label?.startsWith({ship:'Original',two:'Two-phase',adaptive:'Adaptive'}[name])) ||
      config.acc!==(name!=='ship') || config.w!==(['ship','two','selective','budget','hybrid','tiered'].includes(name)?400:200) ||
      config.h!==(['ship','two','selective','budget','hybrid','tiered'].includes(name)?300:150) ||
      config.info.model!=='t16' || !config.info.on || config.info.inSize.width!==400 ||
      config.info.inSize.height!==300) throw Error('unexpected renderer '+JSON.stringify(config));
  checkModel(name,config.info);
  const wounds = await damageScene(ev,'crowd');
  if (wounds.listed.reduce((a,b)=>a+b,0)!==417) throw Error('fixture changed');
  match('wounds',wounds);
  await ev("import('/src/lab/sdf-zombie/webgpu/sim-clock.ts').then(m=>m.resetSimClock())");
  await ev('if(__sdfGame.temporalAccum.on)__sdfGame.resetTemporalAccum();__sdfGame.step(12);__sdfGame.resolveGpu().then(()=>1)');
  match('staged',await ev(state));
  report.configs[name]={query,...config};
  console.log(name,config.drawOnce);
}
const pose = `const p=g.pose().pos;g.setPose(p[0],p[2],Math.PI+0.26*Math.sin(frame*2*Math.PI/60),-0.12);`;
for (let i=0;i<4;i++) {
  const block={};
  for (const name of modes.slice(i%modes.length).concat(modes.slice(0,i%modes.length))) {
    const ev=pages[name];
    await ev.activate();
    const data=await ev(`(async()=>{
      const g=__sdfGame, results=[], states=[];
      for(let f=0;f<25;f++){
        const frame=${25*i}+f, start=performance.now();
        ${pose}
        g.step(1,1/60);
        const cpu=performance.now()-start;
        await g.resolveGpu();
        const wall=performance.now()-start;
        const trace=await g.passTimings();
        if(!trace?.installed) throw Error('missing timestamps');
        states.push(${state});
        if(f>=5)results.push({cpu,wall,samples:trace.samples});
      }
      return {results,states};
    })()`);
    match('block'+i,data.states);
    const b=block[name]=blockCosts(data.results);
    if (!(b.upscale > 0)) throw Error("missing upscale timestamps");
    console.log(i,name,b.upscale.toFixed(2),b.march.toFixed(2),b.wall.toFixed(2));
  }
  report.blocks.push(block);
  for(const name of modes) if(name!=='ship') report.timings[name]=comparePairs(report.blocks.map(b=>[b.ship,b[name]]));
  save();
}
for (const [name,ev] of Object.entries(pages)) {
  await ev.activate();
  for (const clip of ['pan','actors']) {
    if(clip==='actors')await ev('__sdfGame.freeze(false)');
    for(let i=0;i<12;i++){
      const key=clip+i;
      match(key,await ev(`(async()=>{
        const g=__sdfGame,frame=${100+(clip==='pan'?i:11)};
        ${pose}
        if(${clip==='actors'})for(const id of __woundIds)g.poseSwing(id,${i/60},'R','hook');
        g.step(1,1/60);await g.resolveGpu();return ${state};
      })()`));
      const input=await ev('__sdfGameDebug.readCheckerInput()');
      if(name==='extra'){
        const edge=Buffer.from((await ev('__sdfGameDebug.readCheckerInput(true)')).rgba32f,'base64');
        let count=0;
        for(let p=4;p<edge.length;p+=16) if(edge.readFloatLE(p)===1)count++;
        if(!count || count>30000)throw Error('invalid refresh count '+count);
        (report.refreshed??={})[key]=count;
      }
      const raw=Buffer.from(input.rgba32f,'base64');
      if(input.w!==400||input.h!==300||raw.length!==1920000||!raw.some(x=>x)) throw Error('invalid target');
      writeFileSync(out+'/'+name+'-'+key+'.bin',raw);
      writeFileSync(out+'/'+name+'-'+key+'.png',Buffer.from(await ev.shot(),'base64'));
    }
  }
  if (['selective','budget','hybrid','tiered'].includes(name)) {
    const parities = report[name] = [];
    for (let i=0; i<4; i++) {
      const {w,h,rgba32f} = await ev('__sdfGameDebug.readMarchTarget()');
      const [mask,edges] = await ev("import('/src/lab/sdf-zombie/webgpu/selective-march.ts').then(m=>[m.readDetailMap(400,300),m.readDetailMap(400,300,true)])");
      if (name!=='selective' && mask.flat().filter(Boolean).length>187) throw Error('tile budget exceeded');
      const resolved=Buffer.from((await ev('__sdfGameDebug.readCheckerInput()')).rgba32f,'base64');
      let changed=0;
      const bytes = Buffer.from(rgba32f,'base64'), sparse = [0,0,0,0], dense = [0,0,0,0], middle = [0,0,0,0];
      for (let y=0;y<h;y++) for (let x=0;x<w;x++) {
        const offset=(y*w+x)*16;
        if (bytes.readFloatLE(offset+12)>=1) continue;
        const counts = mask[y>>3][x>>3] ? dense : edges[y>>3][x>>3] ? middle : sparse;
        if (counts===dense && !bytes.subarray(offset,offset+16).equals(resolved.subarray(offset,offset+16))) changed++;
        counts[(x&1)+2*(y&1)]++;
      }
      if (changed || !Math.min(...dense) || !Math.max(...sparse)) throw Error('invalid selective partition');
      parities.push({dense,sparse,middle,changed});
    }
    if (name==='hybrid'||name==='tiered') {
      const even = parities.map(({middle,sparse}) => {
        const [a,b,c,d]=name==='tiered'?middle:sparse;
        if (Math.min(a,d)>0 && b+c===0) return true;
        if (Math.min(b,c)>0 && a+d===0) return false;
        throw Error('incorrect two-phase diagonal');
      });
      if (even.some((v,i)=>i && v===even[i-1])) throw Error('diagonal did not alternate');
    }
    if (name!=='hybrid' && new Set(parities.map(p=>p.sparse.indexOf(Math.max(...p.sparse)))).size!==4) throw Error('missing selective phase');
    if (name==='tiered' && parities.some(p=>p.sparse.filter(Boolean).length!==1 || p.sparse.some((x,i)=>x&&!p.middle[i]))) throw Error('inconsistent base phase');
    const cycle=['Selective','Original','Adaptive','Two-phase'];
    if(name!=='selective') cycle.push('Three-tier','Hybrid');
    const current=cycle.indexOf(({tiered:'Three-tier',hybrid:'Hybrid'})[name]??'Selective');
    for (let i=1;i<=cycle.length;i++) {
      const label=cycle[(current+i)%cycle.length];
      const next = await ev(`(async()=>{
        window.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyK'}));
        __sdfGame.step(2);
        await __sdfGame.resolveGpu();
        return document.querySelector('#render-compare span').textContent;
      })()`);
      if (!next.startsWith(label)) throw Error('sampling switch failed '+next);
    }
  }
  if (name==='two') {
    // Count hits in the *unresolved* march buffer. The compute crowd switches diagonals
    // every full draw. A small number of fragment-only draws can occupy both parities.
    report.parities = [];
    for (let i=0; i<2; i++) {
      const {w,h,rgba32f} = await ev('__sdfGameDebug.readMarchTarget()');
      const bytes=Buffer.from(rgba32f,'base64'), hits=[0,0];
      for (let y=0;y<h;y++) for (let x=0;x<w;x++) {
        if (bytes.readFloatLE((y*w+x)*16+12)<1) hits[(x+y)&1]++;
      }
      report.parities.push(hits);
    }
    const [a,b]=report.parities;
    console.log('parities',a,b);
    if ((a[0]-a[1])*(b[0]-b[1])>=0) throw Error('two-phase march did not alternate');
  }
  if(await ev('window.__warmDone?.error')) throw Error('pipeline error');
  console.log('captures',name);
}
save();
process.exit(0);
