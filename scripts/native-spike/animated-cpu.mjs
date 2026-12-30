// Run via servers.sh node scripts/native-spike/animated-cpu.mjs OUT [demo.dem.json].
// COMPARE_SPLIT=scan compares the optimized and original character marches
// at the same Hybrid sampling and Wounded Lean setting on separate pages.
// A profile is a separate pass. Sampling V8 stacks perturbs submission timings.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {stage,damageScene} from './sampling-stage.mjs';
import {connectGame,sleep} from '../lib/sdf-closeup-stage.mjs';
import {frameCost,leanPaths} from './wound-work.mjs';
import {verifyWoundSampling,woundSampling,vhsSeconds} from './checker-modes.mjs';

const root=process.argv[2];
const demo=process.argv[3];
const scene=demo?'demo':'crowd';
const countPacks=process.env.POSE_STATS==='1';
const profile=process.env.PROFILE==='1';
const compareLean=process.env.COMPARE_LEAN==='1';
const compareSplit=process.env.COMPARE_SPLIT==='scan';
if(process.env.COMPARE_SPLIT)assert(compareSplit && !compareLean && !process.env.REFERENCE_PORT && process.env.LEAN!=='0');
const ref=Number(process.env.REFERENCE_PORT);
assert(!compareLean || (!ref && process.env.LEAN!=='0'));
const port=Number(process.env.LAB_VITE_PORT);
const hash=data=>createHash('sha256').update(JSON.stringify(data)).digest('hex');

async function* measure(dir,vite,lean,split=false) {
  mkdirSync(dir,{recursive:true});
  const query=woundSampling('hybrid')+(lean?'&woundedlean=1':'')+(split?'&splitmarch=scan':'');
  const rows=[], resting=[], images=[], poses=[], coverage=[];
  let ev,send;
  if (demo) {
    const file=JSON.parse(readFileSync(demo,'utf8'));
    assert(file.meta.fromBoot && file.frames.length===3033);
    const cdp=Number(process.env.LAB_CDP_PORT);
    ({send,evaluate:ev}=await connectGame({vite,cdp,width:800,height:600}));
    const q=new URLSearchParams(file.query); if (!q.has('enemySkins')) q.set('enemySkins', 'original'); // recorded before SD skins were the default
    q.set('demo','replay');
    q.delete('woundedlean');
    q.delete('splitmarch');
    for (const [key,value] of new URLSearchParams(query)) q.set(key,value);
    await send('Page.navigate',{url:`http://localhost:${vite}/sdf-game.html?${q}`});
    for(let i=0;i<900;i++){
      await sleep(500);
      const status=await ev('window.__warmGate?.phase==="ready" && __sdfGame.warmBackground().crowd').catch(()=>null);
      if(status==='ready')break;
      if(status==='failed'||i===899)throw Error('warmup '+status);
    }
    await sleep(1200);
  } else {
    ev=await stage('crowd',query,12345,vite);
    send=ev.send;
  }
  await ev('window.g=__sdfGame;g.installDebugProbe();window.d=__sdfGameDebug;1');
  await verifyWoundSampling(ev,'hybrid');
  assert.equal(await ev("import('/src/lab/sdf-zombie/webgpu/march/wound-work.wgsl.ts').then(m=>!!m.WOUNDED_LEAN)"),lean);
  if(compareSplit)assert.equal(await ev("import('/src/lab/sdf-zombie/webgpu/march/compute-flag.ts').then(m=>!!m.SPLIT_MARCH)"),split);
  if(demo)await ev(`g.demoReplayOpen(${readFileSync(demo,'utf8')})`,120000);
  await ev(`d.pinComparisonTime(${vhsSeconds});1`);
  const pose='d.poseWoundCrowd(window.__woundIds,(i%60)/60)';
  async function crowdState(){
    const state=await ev(`(()=>{
      const ids=window.__woundIds;
      const actors=g.simSnap().actors.filter(a=>ids.includes(a.id));
      return {actors,...d.crowdPose(ids)};
    })()`);
    assert.equal(state.actors.length,6);
    for(const a of state.actors){
      assert.equal(a.flags.split('|').at(-1),'0','collapsed actor '+a.id);
      assert(a.wounds>=40);
    }
    const roots=state.actors.map(a=>[a.id,a.pos,a.wounds]);
    if(poses.length){
      assert.deepEqual(roots,poses[0].roots);
      assert.deepEqual(state.camera,poses[0].camera);
    }
    poses.push({camera:state.camera,roots,pose:state.bodies.map(hash),sim:hash(state.actors)});
  }
  if(!demo){
    await ev('g.step(18);1');
    console.log(await damageScene(ev,'crowd'));
    await ev('g.step(12);1');
    await crowdState();
    await ev(`g.freeze(false);for(let i=0;i<60;i++){${pose};g.step(1)};g.resolveGpu().then(()=>1)`,120000);
    await crowdState();
  }
  // Count actual calls only in an instrumented run, keeping wrappers out
  // of the timing repeat. Pages are disposable. Recheck for spawns per block.
  const installTracker=()=>ev(`window.trackPacks=(()=>{
    const watched=new WeakSet(), packed=new Set();
    let packs=0, previous;
    return (start=false)=>{
      if(start)for(const a of g.simSnap().actors){
        const view=g.normalGradientPiece('body:'+a.id);
        if(watched.has(view))continue;
        watched.add(view);
        const update=view.update;
        view.update=function(...args){packs++;packed.add(a.id);return update.apply(this,args)};
      }
      const now=d.poseUploadTotals();
      const work=start?null:{packs,bytes:now.bytes-previous.bytes,writes:now.writes-previous.writes,
        drawn:now.drawn.length,entered:now.drawn.filter(id=>!previous.drawn.includes(id)),
        unpacked:now.drawn.filter(id=>!packed.has(id))};
      previous=now;
      packs=0;packed.clear();
      return work;
    };
  })();1`);
  if(countPacks)await installTracker();
  console.log('ready',scene,dir,new Date());
  yield;
  async function block(start,n,frozen=false){
    const batch=await ev(`(async()=>{
      const rows=[];
      if(window.trackPacks)trackPacks(true);
      await g.passTimings();
      for(let i=${start};i<${start+n};i++){
        ${demo || frozen?'':pose};
        const t=performance.now();
        const {tickMs,drawMs,result}=await d.timeStep(()=>${demo?'g.demoReplayStep()':'g.step(1)'});
        ${demo?'if(result.frame!==i)throw Error("wrong tick")':'await g.resolveGpu()'};
        const wall=performance.now()-t;
        const samples=(await g.passTimings()).samples;
        const {stains,vertices,paint}=g.surfaceBloodStats();
        rows.push({frame:i,tickMs,drawMs,wall,samples,poseWork:window.trackPacks?.(),blood:{
          stains,vertices,tiles:paint?.tiles,stamps:paint?.stamps,
          stampMs:paint?.stampMsLastFrame,bytes:paint?.uploadBytesLastFrame,queued:paint?.queued,
        }});
      }
      return rows;
    })()`,120000);
    for(const {frame,tickMs,drawMs,wall,samples,blood,poseWork} of batch)
      (frozen?resting:rows).push({frame,tickMs,drawMs,blood,poseWork,...frameCost({wall,samples,cpu:tickMs+drawMs})});
    if(!demo)await crowdState();
    if(profile || frozen || compareLean)return;
    const {w,h,rgba32f}=await ev('d.readUpscaledCharacters()');
    assert(w===800 && h===600);
    const pixels=Buffer.from(rgba32f,'base64');
    assert.equal(pixels.length,w*h*16);
    if(process.env.CAPTURE){
      const prefix=dir+'/'+scene+'-'+(start+n-1);
      writeFileSync(prefix+'.bin',pixels);
      if(images.length%4===3){
        const shot=await send('Page.captureScreenshot',{format:'png'});
        writeFileSync(prefix+'.png',Buffer.from(shot.result.data,'base64'));
      }
    }
    images.push(createHash('sha256').update(pixels).digest('hex'));
  }
  if(profile){
    await send('Profiler.enable');
    await send('Profiler.setSamplingInterval',{interval:250});
    await send('Profiler.start');
  }
  let trace;
  if(demo){
    let last=-1;
    for(const start of [119,208,348,446,820]){
      await send('Page.bringToFront');
      await ev(`g.demoReplayStep(${start-last-49})`,180000);
      for(let i=start-48;i<start;i+=12){
        await send('Page.bringToFront');
        await block(i,12);
        yield;
      }
      last=start-1;
    }
    await send('Page.bringToFront');
    await ev(`g.demoReplayStep(${1040-last})`,180000);
    const {stateTrace,eventMisses,firstDivergence}=await ev('g.demoReplayClose({resume:false})');
    assert(stateTrace.length===1041 && stateTrace.every(Boolean) && !eventMisses);
    trace={hash:hash(stateTrace),eventMisses,firstDivergence};
  }else{
    for(let i=0;i<240;i+=15){
      await send('Page.bringToFront');
      await block(i,15);
      yield;
    }
    for(let k=0;k<6;k++)assert(new Set(poses.slice(1).map(p=>p.pose[k])).size>=4);
    if(compareLean){
      await send('Page.bringToFront');
      await ev('g.freeze(true);g.step(12);g.resolveGpu().then(()=>1)');
      const fixed=poses.at(-1).pose;
      for(let i=0;i<120;i+=15){
        await send('Page.bringToFront');
        await block(i,15,true);
        assert.deepEqual(poses.at(-1).pose,fixed);
        yield;
      }
      await ev('g.freeze(false)');
    }
  }
  if(profile)writeFileSync(dir+'/'+scene+'.cpuprofile',JSON.stringify((await send('Profiler.stop')).result.profile));
  if(!demo && lean){
    await send('Page.bringToFront');
    // Advance through a full swing, restoring normal output between counters.
    for(let start=0;start<60;start+=15){
      await ev(`for(let i=${start};i<${start+15};i++){
        ${pose};g.setMarchDebugMode(i%15===14?23:0);g.step(1)
      };g.resolveGpu().then(()=>1)`);
      const target=await ev('d.readCheckerInput()');
      const {wounded}=leanPaths(target);
      assert(wounded>0);
      coverage.push(wounded);
    }
  }
  if(!demo && process.env.POSE_TURN==='1'){
    // Outside the timed run, animate behind the camera and jump back with
    // no warmup. Check both the last hidden tick and the very first draw.
    if(!countPacks)await installTracker();
    const turn=await ev(`(async()=>{
      const b=g.rooms.find(r=>r.id===1).bounds, x=(b.minX+b.maxX)/2;
      const ids=window.__woundIds;
      g.setMarchDebugMode(0);
      g.placePlayer({x,z:b.maxZ-0.6,yaw:Math.PI,pitch:-0.12});
      for(let i=0;i<44;i++){${pose};g.step(1)}
      trackPacks(true);
      let i=44;
      ${pose};g.step(1);
      const away=trackPacks();
      const hidden=ids.filter(id=>!d.poseUploadTotals().drawn.includes(id));
      g.placePlayer({x,z:b.minZ+0.6,yaw:Math.PI,pitch:-0.12});
      i++;
      ${pose};g.step(1);
      const back=trackPacks();
      await g.resolveGpu();
      return {hidden,away,back};
    })()`,120000);
    console.log('camera return',dir,turn);
    assert.equal(turn.hidden.length,6);
    for(const id of turn.hidden)assert(turn.back.entered.includes(id) && !turn.back.unpacked.includes(id));
    const {rgba32f}=await ev('d.readUpscaledCharacters()');
    writeFileSync(dir+'/return.bin',Buffer.from(rgba32f,'base64'));
    writeFileSync(dir+'/return.json',JSON.stringify(turn));
    const shot=await send('Page.captureScreenshot',{format:'png'});
    writeFileSync(dir+'/return.png',Buffer.from(shot.result.data,'base64'));
  }
  assert.equal(rows.length,240);
  if(compareSplit)assert(rows.every(r=>split
    ? r.meshPasses>0 && r.meshPasses===r.meshShadePasses && r.geometry>0 && r.shading>0
    : !r.geometry && !r.shading),'unexpected split dispatch');
  const summary={};
  for(const k of ['tickMs','drawMs','cpu','march','gpu','wall']){
    const a=rows.map(r=>r[k]).sort((a,b)=>a-b);
    summary[k]=[(a[119]+a[120])/2,a[227],a.reduce((s,v)=>s+v,0)/a.length].map(x=>Number(x.toFixed(3)));
  }
  console.log({dir,scene,lean,summary,trace,coverage,images:hash(images),poses:hash(poses)});
  writeFileSync(dir+'/'+scene+'.json',JSON.stringify({scene,lean,split,profile,summary,trace,images,poses,coverage,rows,resting},null,2));
  await send('Page.close');
  return {trace,poses,coverage,rows};
}

// Each history advances on its own page. Alternate the leading tab every block.
const pages=[measure(root+'/candidate',port,process.env.LEAN!=='0',compareSplit)];
if (ref || compareLean || compareSplit) {
  assert(!profile);
  pages.push(measure(root+'/reference',ref || port,!compareLean));
}
if(process.env.REVERSE_BOOT==='1')pages.reverse();
for(;;){
  const batch=[];
  for(const page of pages)batch.push(await page.next());
  assert(batch.every(r=>r.done===batch[0].done));
  if(batch[0].done){
    if(batch.length===2){
      const [a,b]=batch.map(r=>r.value);
      assert.deepEqual(a.trace,b.trace);
      assert.deepEqual(a.poses,b.poses);
      if(compareSplit && !demo){
        // Count only unblended wound-path pixels. Slight differences around
        // checker edges can change this count without changing traversal.
        assert.equal(a.coverage.length,4);
        assert.equal(b.coverage.length,4);
        assert(a.coverage.every((n,i)=>Math.abs(n-b.coverage[i])<=n*0.001));
      }else if(!compareLean)assert.deepEqual(a.coverage,b.coverage);
      assert.deepEqual(a.rows.map(r=>r.frame),b.rows.map(r=>r.frame));
    }
    break;
  }
  pages.reverse();
}
process.exit(0);
