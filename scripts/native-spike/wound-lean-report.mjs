// Summarize paired captures from wound-compare.mjs and wound-lean-replay.mjs.
// Usage: node scripts/native-spike/wound-lean-report.mjs crowd.json demo-dir [second-demo-dir ...]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const json = path => JSON.parse(readFileSync(path,'utf8'));
const median = xs => {
  const v = [...xs].sort((a,b)=>a-b);
  if (!v.length || !v.every(Number.isFinite)) throw Error('missing measurements');
  return (v[(v.length-1)>>1]+v[v.length>>1])/2;
};
const sum = (rows,key) => rows.reduce((n,r)=>n+(r?.[key]??0),0);

function images(paths, width) {
  const [a,b] = paths.map(path=>new Float32Array(readFileSync(path).buffer));
  if (a.length!==width*width*3 || b.length!==a.length) throw Error('invalid 4:3 float capture');
  let hits=0, lost=0, extra=0, changed=0;
  for(let i=0;i<a.length;i+=4) {
    const ref=a[i+3]<1, test=b[i+3]<1;
    hits+=Number(ref);
    lost+=Number(ref&&!test);
    extra+=Number(test&&!ref);
    if (!ref&&!test) continue;
    for(let j=i;j<i+3;j++) {
      const display = x=>Math.min(1,Math.max(0,x))**(1/2.2)*255;
      const delta=Math.abs((ref?display(a[j]):0)-(test?display(b[j]):0));
      if (!Number.isFinite(delta)) throw Error('non-finite colour');
      if (delta>8) { changed++; break; }
    }
  }
  return {hits,lost,extra,changed};
}

function crowd(path) {
  const r=json(path);
  if(r.wounds.listed.reduce((a,b)=>a+b,0)!==417) throw Error('wrong crowd');
  const timing={};
  for(const [scene,{summary}] of Object.entries(r.timings)) timing[scene]={summary};
  const shots={};
  for(const key of Object.keys(r.captures)) {
    if(!key.endsWith('-0')) continue;
    const label=key.slice(0,-2);
    shots[label]=images([0,1].map(i=>path+'.'+label+'-'+i+'.bin'),r.width??400);
  }
  return {queries:r.queries,timing,shots,...(r.sampling ? {sampling:r.sampling,maskTiles:r.maskTiles} : {})};
}

function demo(dir) {
  const {off:a,on:b,sampling,masksHash,maskTiles}=json(join(dir,'wound-lean.json'));
  if(a.hash!==b.hash || a.eventMisses || b.eventMisses || a.timings.length!==240 ||
    b.timings.length!==240 || a.timings.some((t,i)=>t.frame!==b.timings[i].frame)) throw Error('unpaired replay');
  const time={};
  for(const key of ['march','gpu','wall','upscale']){
    const [x,y]=[a,b].map(p=>p.timings.map(t=>t[key]));
    const delta=y.map((t,i)=>t-x[i]);
    const blocks=Array.from({length:20},(_,i)=>median(delta.slice(i*12,i*12+12)));
    time[key]={base:median(x),cached:median(y),pairedMs:median(delta),fasterTicks:delta.filter(t=>t<0).length,
      fasterBlocks:blocks.filter(t=>t<0).length};
  }
  const shots=[];
  for(let i=47;i<240;i+=48) for(let j=1;j<=12;j++) {
    const frame=a.timings[i].frame+j;
    shots.push({frame,...images(['off','on'].map(m=>join(dir,m+'-'+frame+'.bin')),800)});
  }
  return {hash:a.hash,...(sampling ? {sampling,masksHash,maskTiles} : {}),firstDivergence:[a.firstDivergence,b.firstDivergence],time,
    frames:shots.length,...Object.fromEntries(['hits','lost','extra','changed'].map(k=>[k,sum(shots,k)])),
    worst:shots.sort((x,y)=>y.changed-x.changed)[0]};
}
const [file,...dirs]=process.argv.slice(2);
const fixture=crowd(file), demos=dirs.map(demo);
if (demos.some(d=>d.sampling!==fixture.sampling || d.hash!==demos[0].hash || d.masksHash!==demos[0].masksHash)) {
  throw Error('unmatched sampling, simulation or masks across trials');
}
console.log(JSON.stringify({crowd:fixture,demos},null,2));
