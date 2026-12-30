// Count the lean walk's work with and without the bound across bodies (march/cross-bound.wgsl.ts), and compare every
// pixel's hit and depth: a frozen crowd, six bodies wearing pellet holes, splash crowns and saw cuts.
//   scripts/native-spike/servers.sh node scripts/native-spike/cross-bound.mjs OUT_DIR [settled|peak] [shots]
// `shots` also saves the final picture with and without the bound (two more pages).
// Every reading follows a dummy frame, so the checker parity is the same for each and stale pixels are recognised.
import { writeFileSync } from 'node:fs';
import { damageScene, stage } from './sampling-stage.mjs';
import { vhsSeconds, woundSampling } from './checker-modes.mjs';

const [out, age = 'settled', shots] = process.argv.slice(2);
const query = woundSampling('hybrid') + '&woundedlean=1&splitmarch=scan&fovDetail=0&vhs=off&sawslice=0'
  + (age === 'peak' ? '&crownage=0.07&sawage=0.12' : '&crownage=1&sawage=1');
const prepare = `(()=>{const g=window.g=__sdfGame;g.installDebugProbe();window.d=__sdfGameDebug;d.pinComparisonTime(${vhsSeconds});g.setWoundTuning({spillChance:0});
  window.gore=()=>{let crowns=0,cuts=0;for(const id of window.__woundIds){const z=g.zombies().find(z=>z.id===id);if(!z)continue;const [x,,w]=z.pos;
    for(const [side,h] of [[1,1.25],[-1,1.05],[1,.75]]){const o=[x+side*1.4,h+.15,w-.35],v=[x-o[0],h-o[1],w-o[2]],L=Math.hypot(...v);
      crowns+=!!g.stampWoundAt(...o,...v.map(q=>q/L),'splash',id)}
    cuts+=!!g.sawCut(id,[x-.14,1.15,w-.12],[x+.14,1,w-.12],[0,0,1],.08)}
    g.step(8);return {crowns,cuts,wounds:window.__woundIds.map(id=>g.actorWounds(id)?.length)}};
  window.sampling=(mode,tstart)=>{const label=()=>document.querySelector('#render-compare span').textContent,button=document.querySelector('#render-compare button');
    for(let i=0;i<7&&!label().startsWith(mode);i++)button.click();
    if(!label().startsWith(mode))throw Error('mode '+label());g.setTemporalStart(tstart)};
  window.count=async decade=>{
    const T={rays:0,hits:0,steps:0},names=[['prims','tests'],['visited','folded'],['rows','woundCalls'],['idleTests','']],rays=new Map();
    for(let k=1;k<=4;k++){
      g.setMarchDebugMode(75);g.step(1);g.setMarchDebugMode(decade*10+k);g.step(1);
      for(const o of await d.readMarchOutputs()){const [l,t,r,b]=o.rect,P=o.pixels;
        for(let y=t;y<b;y++)for(let x=l;x<r;x++){const i=4*(y*o.width+x),v=P[i+2];
          if(!(P[i+3]<=1)||Math.floor(v/4096)!==k)continue;
          names[k-1].forEach((n,j)=>{if(n)T[n]=(T[n]??0)+P[i+j]});
          if(k===1){T.rays++;T.steps+=v%1024;T.hits+=v%4096>=1024;rays.set(o.name+x+','+y,[v%4096,P[i+3]])}}}
    }
    g.setMarchDebugMode(0);if(decade===7)window.ref=rays;
    // World distance from the stored clip depth (near 0.1, far 100).
    const m=z=>10/(100-z*99.9),diff={missing:0,lost:0,gained:0,moved:0,over1mm:0,over1cm:0,steps:0};
    for(const [k,[a,z]] of window.ref){const c=rays.get(k);if(!c){diff.missing++;continue}
      const was=a>=1024,is=c[0]>=1024;diff.steps+=a%1024!==c[0]%1024;
      if(was&&!is)diff.lost++;else if(!was&&is)diff.gained++;
      else if(is&&z!==c[1]){const e=Math.abs(m(z)-m(c[1]));diff.moved++;diff.over1mm+=e>.001;diff.over1cm+=e>.01}}
    return {...T,diff}};return 1})()`;
const report = {};
async function page(extra) {
  const ev = await stage('crowd', query + extra);
  await ev(prepare);
  return ev;
}
async function hurt(ev) {
  await damageScene(ev, 'crowd', 20);
  const gore = await ev('gore()', 120000);
  await ev('g.step(12);g.resolveGpu().then(()=>1)');
  return gore;
}
const ev = await page('&crossbound=count');
for (const scene of ['clean', 'wounded']) {
  if (scene === 'wounded') console.log('gore', JSON.stringify(report.gore = await hurt(ev)));
  for (const mode of ['Original', 'Hybrid']) {
    await ev(`sampling('${mode}',false);g.step(12);1`);
    for (const [name, decade] of [['none', 7], ['bound', 8]]) {
      const c = report[`${scene} ${mode} ${name}`] = await ev(`count(${decade})`, 120000);
      const per = ['prims', 'tests', 'idleTests', 'visited', 'folded', 'rows', 'woundCalls'].map(k => `${k} ${(c[k] / c.steps).toFixed(2)}`).join(' ');
      console.log(age, scene.padEnd(8), mode.padEnd(9), name.padEnd(5), `rays ${c.rays} hits ${c.hits} steps ${c.steps} | per step: ${per}`, JSON.stringify(c.diff));
    }
  }
}
if (shots) for (const [name, extra] of [['none', '&crossbound=0'], ['none-again', '&crossbound=0'], ['bound', '']]) {
  const p = await page(extra);
  await hurt(p);
  await p(`sampling('Original',false);g.step(6);g.resolveGpu().then(()=>1)`);
  await p.activate();
  writeFileSync(`${out}/cross-${age}-${name}.png`, Buffer.from(await p.shot(), 'base64'));
}
writeFileSync(`${out}/cross-${age}.json`, JSON.stringify(report, null, 1));
process.exit(0);
