// Paired normal-mode crowd runs. No sampling probe, mode changes or readbacks inside timing blocks.
// Run with servers.sh under the GPU lock. Pass a candidate query and an output JSON file.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { woundSampling, verifyWoundSampling, detailMask } from './checker-modes.mjs';
import { stage, damageScene } from './sampling-stage.mjs';
import { blockCosts, comparePairs } from './wound-work.mjs';

const [, , query, out] = process.argv;
if (!out || !['','woundlean=1','woundidle=1','woundgrid=0.5','woundedlean=1'].includes(query)) throw Error('expected a non-diagnostic query and output filename');
// The game's input recorder cannot express spawnCrowd, direct damage stamps or poseSwing.
// Record this fixture's schedule instead. Read only data from the replay, never evaluate its text.
const source = process.env.REPLAY && JSON.parse(readFileSync(process.env.REPLAY,'utf8')).replay;
const prelude = createHash('sha256').update(readFileSync('docs/dev-notes/2026-11-11-wound-volume/prelude-mob-heavy.js')).digest('hex');
const spec = source?.spec ?? {
  prelude, seed:12345, scene:process.env.SCENE ?? 'crowd',
  wounds:Number(process.env.WOUNDS ?? 70), bodies:Number(process.env.BODIES ?? 6),
  pairs:Number(process.env.PAIRS ?? 8), skip:Number(process.env.SKIP ?? 8), frames:Number(process.env.FRAMES ?? 32),
  poses:[0.05,0.33,0.52,0.75,0.95], heavyOnly:!!process.env.HEAVY_ONLY,
};
const {pairs,skip,frames,scene,poses}=spec;
if ((process.env.REPLAY && !source) || prelude!==spec.prelude || spec.seed!==12345 ||
    !['crowd','solo'].includes(scene) || !Array.isArray(poses) || !poses.every(v=>Number.isFinite(v)&&v>=0&&v<=1) ||
    ![pairs,skip,frames,spec.wounds,spec.bodies].every(n => Number.isSafeInteger(n) && n>0 && n<=512)) {
  throw Error('invalid replay or different staging script');
}
const woundedLean = query === 'woundedlean=1';
const sampling=process.env.WOUND_SAMPLING;
if (sampling!==undefined && !woundedLean) throw Error('sampling comparison requires woundedlean=1');
const base=woundSampling(sampling) || 'accum=0';
const queries = woundedLean ? [base,base+'&'+query] : ['',query];
const replay = { spec, trace:{} };
const pages = [], report = { scene, ...(sampling ? {sampling,maskTiles:{},width:800} : {}), queries, skip, frames, boot:[], review:[], captures:{}, timings:{}, replay };
// Check the game's per-actor hashes (pose, brain, ordered wound keys and damage flags)
// and player. Exclude the absolute boot tick. Never include hashing in a timed interval.
const snapshot = `(() => {
  const {clock,counts,...state}=__sdfGame.simState().parts;
  return state;
})()`;
function checkTrace(label, traces) {
  const digest = traces.map(trace=>createHash('sha256').update(JSON.stringify(trace)).digest('hex'));
  if (digest[0]!==digest[1] || (source && source.trace[label]!==digest[0])) {
    const index=traces[0].findIndex((v,i)=>JSON.stringify(v)!==JSON.stringify(traces[1][i]));
    throw Error('simulation drift in '+label+(index<0 ? ' vs recording' : ' frame '+index));
  }
  replay.trace[label]=digest[0];
}
// Swap load order on a repeat to separate tab foreground/background effects from AB/BA order.
report.loadOrder=process.env.REVERSE_BOOT==='1' ? [1,0] : [0,1];
for (const index of report.loadOrder) {
  const q=queries[index];
  const ev = await stage(scene,q);
  if (sampling) await verifyWoundSampling(ev,sampling);
  if (woundedLean) {
    if (await ev("import('/src/lab/sdf-zombie/webgpu/march/wound-work.wgsl.ts').then(m=>!!m.WOUNDED_LEAN)") !== (index===1)) throw Error('wrong wounded walk');
    await ev('__sdfGame.installDebugProbe(); __sdfGameDebug.pinComparisonTime(1.25)');
  } else if (q==='woundgrid=0.5') {
    const slack=await ev("import('/src/lab/sdf-zombie/webgpu/march/wound-grid-flag.ts').then(m=>m.WOUND_GRID_SLACK)");
    if (slack!==0.005) throw Error('unexpected grid slack');
  } else if (q) {
    const flag = q === 'woundlean=1' ? 'WOUND_LEAN' : 'WOUND_IDLE';
    if (!await ev(`import('/src/lab/sdf-zombie/webgpu/march/wound-work.wgsl.ts').then(m=>m.${flag})`)) {
      throw Error('requested variant was not enabled');
    }
  }
  pages[index]=ev;
  report.boot[index]=await ev('({drawOnce:__warmDone.phases.drawOnce, warm:__warmDone.ms})');
}
const save = () => writeFileSync(out, JSON.stringify(report, null, 2)+'\n');
const step = async (ev,n) => ev(`(async () => {
  __sdfGame.step(${n}); await __sdfGame.resolveGpu(); await __sdfGame.passTimings(); return 1;
})()`, 300000);

async function compare(label, modes=[0]) {
  // The raw checker target contains stale skipped samples. Compare the
  // reconstructed T16 output, without putting debug colors into history.
  if (sampling) modes=[0];
  for (const mode of modes) {
    let mask;
    const hashes=[], targets=[];
    for (const ev of pages) {
      await ev(`__sdfGame.setNormalGradientDebug(${mode})`);
      await step(ev,sampling ? (label==='clean'?6:18) : 4);
      if (sampling) {
        const current=await detailMask(ev);
        if (mask!==undefined && mask!==current) throw Error('different masks at '+label);
        mask=current;
        report.maskTiles[label]=mask.split('1').length-1;
      } else await ev('__sdfGameDebug.readMarchTarget().then(()=>1)');
      const target=await ev(sampling ? '__sdfGameDebug.readUpscaledCharacters()' : '__sdfGameDebug.readMarchTarget()');
      const bytes = Buffer.from(target.rgba32f, 'base64');
      const width=report.width??400;
      if (target.w!==width || target.h!==width*3/4 || bytes.length!==width*width*12 || !bytes.some(x=>x)) throw Error('invalid target');
      if (process.env.SAVE_TARGETS && !mode) writeFileSync(out+'.'+label+'-'+hashes.length+'.bin', bytes);
      targets.push(bytes);
      hashes.push(createHash('sha256').update(bytes).digest('hex'));
      await ev('__sdfGame.setNormalGradientDebug(0)');
    }
    report.captures[label+'-'+mode] = hashes;
    if (hashes[0]!==hashes[1]) {
      report.review.push(label+'-'+mode);
      if (!sampling || !process.env.SAVE_TARGETS) for (const [i,bytes] of targets.entries()) writeFileSync(out+'.'+label+'-mode'+mode+'-'+i+'.bin',bytes);
      console.warn('Review raw target mismatch',label,mode);
    }
    save();
  }
}

async function timed(label, moving=false) {
  const blocks=[];
  for (let p=0; p<pairs; p++) {
    const pair=[], traces=[];
    for (const index of p%2 ? [1,0] : [0,1]) {
      const data = await pages[index](`(async () => {
        const result = [], states=[];
        const g = __sdfGame;
        const ids = window.__woundIds;
        for (let f=0; f<${frames+skip}; f++) {
          const t=performance.now();
          if (${moving}) {
            const phase = (f + ${p*(frames+skip)}) % 60 / 60;
            for (const id of ids) g.poseSwing(id,phase,'R','hook');
          }
          g.step(1,1/60);
          const cpu=performance.now()-t;
          await g.resolveGpu();
          const wall=performance.now()-t;
          const trace = await g.passTimings();
          if (!trace?.installed) throw Error('timestamp queries unavailable');
          if (${moving}) states.push(${snapshot});
          if (f>=${skip}) result.push({cpu,wall,samples:trace.samples});
        }
        return {result,states};
      })()`, 300000);
      pair[index]=blockCosts(data.result);
      traces[index]=data.states;
    }
    if (moving) checkTrace('motion'+p,traces);
    blocks.push(pair);
    console.log(label,p,...pair.map(v=>[v.march.toFixed(2),v.wall.toFixed(2)]));
  }
  report.timings[label] = { blocks, summary:comparePairs(blocks) };
  save();
}

for (const ev of pages) {
  await ev("import('/src/lab/sdf-zombie/webgpu/sim-clock.ts').then(m=>m.resetSimClock())");
  if (sampling) await ev('__sdfGame.resetTemporalAccum()');
  await step(ev,12);
}
await compare('clean');
if (!spec.heavyOnly) await timed('clean');
for (const ev of pages) {
  const wounds = await damageScene(ev,scene,spec.wounds,spec.bodies);
  if (report.wounds && JSON.stringify(report.wounds)!==JSON.stringify(wounds)) throw Error('different damage');
  report.wounds = wounds;
  await ev("import('/src/lab/sdf-zombie/webgpu/sim-clock.ts').then(m=>m.resetSimClock())");
  if (sampling) await ev('__sdfGame.resetTemporalAccum()');
  await step(ev,12);
}
checkTrace('staged',await Promise.all(pages.map(async ev=>[await ev(snapshot)])));
await compare('wounded',[0,1,2]);
await timed('wounded');
if (!spec.heavyOnly) {
  for (const phase of poses) {
    const traces=[];
    for (const ev of pages) traces.push(await ev(`(() => {
      const g=__sdfGame, states=[];
      g.freeze(false);
      for (let frame=0;frame<10;frame++) {
        for (const id of window.__woundIds) g.poseSwing(id,${phase},'R','hook');
        g.step(1,1/60);
        states.push(${snapshot});
      }
      g.freeze(true);
      return states;
    })()`));
    checkTrace('pose'+phase,traces);
    await compare('pose'+phase,[0,1,2]);
  }
  for (const ev of pages) await ev('__sdfGame.freeze(false)');
  await timed('motion',true);
  for (const ev of pages) await ev('__sdfGame.freeze(true)');
  await compare('motion',[0,1,2]);
}
console.log('done',out);
process.exit(0);
