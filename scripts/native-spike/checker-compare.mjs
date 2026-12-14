// Matched T16 comparison. Run via servers.sh under the GPU lock, passing a scratch directory.
// CPU/GPU timing blocks exclude screenshots, hashes and readbacks. Each page gets foreground time.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { stage, damageScene } from './sampling-stage.mjs';
import { blockCosts, comparePairs } from './wound-work.mjs';

const out = process.argv[2];
mkdirSync(out, { recursive:true });
const checker = 'accum=1&accumchecker=1&accumsplit=0&accummotion=0&accumedge=1';
const queries = { ship:'', fixed:checker, adaptive:checker+'&accumadaptive=1', extra:checker+'&accumadaptive=2' };
const modes = (process.env.MODES ?? 'ship,fixed,adaptive,extra').split(',');
if (!modes.includes('ship') || modes.length < 2 || new Set(modes).size !== modes.length ||
    modes.some(m => !Object.hasOwn(queries,m))) throw Error('expected unique modes including ship');
const pages = {}, report = { configs:{}, traces:{}, blocks:[], timings:{} };
const save = () => writeFileSync(out+'/timings.json',JSON.stringify(report,null,2)+'\n');
const state = `(() => {const {clock,counts,...rest}=__sdfGame.simState().parts;return rest})()`;
function match(label,data) {
  const key = createHash('sha256').update(JSON.stringify(data)).digest('hex');
  if (report.traces[label] && report.traces[label]!==key) throw Error('drift '+label);
  report.traces[label]=key;
}
for (const name of modes) {
  const query = queries[name];
  const ev = pages[name] = await stage('crowd',query);
  const config = await ev(`(async()=>{
    const g=__sdfGame, {w,h}=await __sdfGameDebug.readMarchTarget();
    const {ADAPTIVE_CHECKER:mode}=await import('/src/lab/sdf-zombie/webgpu/adaptive-checker.wgsl.ts');
    return {w,h,mode,info:g.upscaleInfo(),drawOnce:__warmDone.phases.drawOnce,acc:g.temporalAccum.on};
  })()`);
  if (config.mode!==Number(new URLSearchParams(query).get('accumadaptive')) ||
      config.acc!==!!query || config.w!==(query?200:400) || config.h!==(query?150:300) ||
      config.info.model!=='t16' || !config.info.on || config.info.inSize.width!==400 ||
      config.info.inSize.height!==300) throw Error('unexpected renderer '+JSON.stringify(config));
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
    console.log(i,name,b.march.toFixed(2),b.wall.toFixed(2));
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
  if(await ev('window.__warmDone?.error')) throw Error('pipeline error');
  console.log('captures',name);
}
save();
process.exit(0);
