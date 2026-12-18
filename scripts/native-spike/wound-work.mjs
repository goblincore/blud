// Offline census for the walk-only debug counters. No choice of shader path depends on these results.
export function decodeWalk(packed, rows, lean, leanPacked) {
  if (![packed,rows,leanPacked].every(Number.isSafeInteger) || (packed === 0 && rows !== 0) || packed % 2000 !== leanPacked || ![0,1,3].includes(Math.floor(packed/1000)) ||
      ![0,1].includes(lean) || (lean && rows) || rows < 0) throw Error('unaligned walk counters');
  if (!packed) return null;
  return { steps: packed % 1000, hit: packed >= 1000, near: packed >= 3000,
    generalZero: lean === 0 && rows === 0 };
}

function validate({ width, height, rect }, arrays) {
  const [l,t,r,b] = rect;
  if (![width,height,...rect].every(Number.isSafeInteger) || l < 0 || t < 0 || r > width || b > height || l >= r || t >= b ||
    arrays.some(a => a?.length !== width*height*4)) throw Error('invalid counter dimensions');
}

export function groupCensus(meta, walk, lean, bounds) {
  validate(meta,[walk,lean,...(bounds ? [bounds] : [])]);
  const [l,t,r,b] = meta.rect;
  const out = { walks:0, rows:0, groups:0, generalZero:0, zeroSteps:0, zeroMisses:0, zeroGroups:0, groupedZero:0 };
  if (bounds) Object.assign(out, { clearSteps:0, clearGroups:0, groupedClear:0 });
  for (let y=t & ~7; y<b; y+=8) for (let x=l & ~7; x<r; x+=8) {
    let active=0, zero=0, clear=0;
    for (let v=Math.max(t,y); v<Math.min(b,y+8); v++) for (let u=Math.max(l,x); u<Math.min(r,x+8); u++) {
      const p = 4*(v*meta.width+u);
      const ray = decodeWalk(walk[p+2],walk[p+1],lean[p],lean[p+2]);
      if (!ray) continue;
      active++;
      out.rows += walk[p+1];
      if (bounds?.[p+1] && !lean[p]) {
        clear++;
        out.clearSteps+=ray.steps;
      }
      if (ray.generalZero) {
        zero++;
        out.zeroSteps += ray.steps;
        if (!ray.hit) out.zeroMisses++;
      }
    }
    if (!active) continue;
    out.groups++;
    out.walks += active;
    out.generalZero += zero;
    if (active===clear) { out.clearGroups++; out.groupedClear+=active; }
    if (active===zero) { out.zeroGroups++; out.groupedZero+=active; }
  }
  return out;
}

// Extra grid/pose trials can have different temporal starts across debug dispatches. Report
// mode 13 by itself, with the disagreement count. Do not join these pixels to other modes.
export function singlePassCensus(meta, walk, lean, mode61, mode68) {
  validate(meta,[walk,lean,mode61,mode68]);
  const [l,t,r,b] = meta.rect;
  const totals = { walks:0, steps:0, hits:0, near:0, woundRows:0, stepDisagreements:0, rowDisagreements:0 };
  for (let y=t; y<b; y++) for (let x=l; x<r; x++) {
    const p=4*(y*meta.width+x), packed=walk[p+2], rows=walk[p+1];
    const ray=decodeWalk(packed,rows,0,packed%2000);
    if (packed%2000!==lean[p+2]) totals.stepDisagreements++;
    if (rows!==mode61[p+1]+mode68[p]) totals.rowDisagreements++;
    if (!ray) continue;
    totals.walks++;
    totals.steps+=ray.steps;
    totals.hits+=Number(ray.hit);
    totals.near+=Number(ray.near);
    totals.woundRows+=rows;
  }
  if (!totals.walks || !totals.hits) throw Error('empty single-pass census');
  return totals;
}

// Same order as wound-work.wgsl.ts. The first four post-reach outcomes partition the rows.
// A row may change several effects and still leave the final field unchanged through rounding.
const keys = [
  'candidates','rows','decal',
  'foreign','round','special',
  'carve','rim','near',
  'owner','amplitude','raiserOrThreat',
  'crown','stateOnly','unchanged',
  'refold','repeatCellRows','ragged',
  'sphereClear','boxClear','denseRows',
  'setupRows','idleRows','idleErrors',
];
export const WORK_MODES = Array.from({length:keys.length/3}, (_,i)=>61+i);
export function rowCensus(meta, modes) {
  validate(meta,[13,69,...WORK_MODES].map(k=>modes[k]));
  const [l,t,r,b] = meta.rect;
  const empty = () => Object.fromEntries(['rays','postHits','postRows',...keys].map(k=>[k,0]));
  const out = { all:empty(), nearHit:empty(), otherHit:empty(), miss:empty() };
  for (let y=t; y<b; y++) for (let x=l; x<r; x++) {
    const p=4*(y*meta.width+x), packed=modes[13][p+2];
    if (!packed) continue;
    const part = packed >= 3000 ? out.nearHit : packed >= 1000 ? out.otherHit : out.miss;
    out.all.rays++; part.rays++;
    // The post counter is a difference inside mode 69. Shading can change temporal
    // starts, so classify that pass by its own hit/near flag.
    const post=modes[69][p+1], hit=modes[69][p+2];
    if (hit>=1000) {
      if (!Number.isSafeInteger(post) || post<0) throw Error('invalid post count');
      const hits=hit>=3000 ? out.nearHit : out.otherHit;
      out.all.postHits++; hits.postHits++;
      out.all.postRows+=post; hits.postRows+=post;
    }
    for (const [i,key] of keys.entries()) {
      const v=modes[61+Math.floor(i/3)][p+i%3];
      if (!Number.isSafeInteger(v) || v<0) throw Error('invalid '+key);
      out.all[key]+=v; part[key]+=v;
    }
    const a=modes[61], d=modes[62];
    if (a[p+1]+modes[68][p]!==modes[13][p+1] || a[p+1]!==a[p+2]+d[p]+d[p+1]+d[p+2] || a[p+1]>a[p]) {
      throw Error('inconsistent row counts at '+x+','+y);
    }
    if (modes[68][p+2]) throw Error('idle shortcut changed state at '+x+','+y);
    if ((modes[67][p] || modes[67][p+1]) && modes[13][p+1]) throw Error('bound missed wound at '+x+','+y);
  }
  return out;
}

// Use the same consecutive pass-end accounting as frame-breakdown.mjs. passTimings() already returns ms.
export function frameCost({ samples, cpu, wall }) {
  const sorted = [...samples].sort((a,b) => a.end-b.end);
  const start = Math.min(...sorted.map(x => x.start));
  let end = start, march = 0, upscale = 0, geometry = 0, shading = 0, meshGeometry = 0, meshPasses = 0, fallbackPasses = 0;
  let meshShading = 0, meshShadePasses = 0;
  for (const s of sorted) {
    if (s.label === 'compute:sdf-march') march += s.end-end;
    if (s.label === 'compute:sdf-geometry') { geometry += s.end-end; fallbackPasses++; }
    if (s.label === 'compute:sdf-mesh-geometry') { meshGeometry += s.end-end; meshPasses++; }
    if (s.label === 'compute:sdf-mesh-shade') { meshShading += s.end-end; meshShadePasses++; }
    if (s.label === 'compute:sdf-shade') shading += s.end-end;
    if (s.label.startsWith('sdf:upscale:')) upscale += s.end-end;
    end = s.end;
  }
  if (meshShadePasses && meshShadePasses !== meshPasses) throw Error('unpaired mesh shading');
  shading += meshShading;
  geometry += meshGeometry;
  if (geometry || shading) {
    if (march || !(geometry>0 && shading>0)) throw Error('incomplete or mixed split march timestamps');
    march = geometry + shading;
  }
  if (!(march>0) || !(wall>0) || !(cpu>=0)) throw Error('missing compute timestamps');
  return { cpu, wall, gpu:end-start, march, ...(geometry ? { geometry, shading } : {}), ...(meshPasses ? { meshGeometry, meshPasses, fallbackPasses } : {}), ...(meshShadePasses ? { meshShading, meshShadePasses } : {}), ...(upscale > 0 ? { upscale } : {}) };
}

function median(values) {
  const v = [...values].sort((a,b) => a-b);
  if (!v.length || !v.every(Number.isFinite)) throw Error('invalid block');
  return (v[v.length>>1] + v[(v.length-1)>>1])/2;
}

export function blockCosts(frames) {
  const rows = frames.map(frameCost);
  const wall = rows.map(r => r.wall).sort((a,b) => a-b);
  return { ...Object.fromEntries(Object.keys(rows[0]).map(k => [k, median(rows.map(r=>r[k]))])),
    p95:wall[Math.ceil(0.95*wall.length)-1] };
}

export function comparePairs(pairs) {
  const result = {};
  for (const k of Object.keys(pairs[0][0])) {
    const changes = pairs.map(([a,b])=>b[k]-a[k]);
    result[k] = { base:median(pairs.map(([a])=>a[k])), candidate:median(pairs.map(([,b])=>b[k])),
      pairedMs:median(changes), pct:median(changes.map((d,i)=>100*d/pairs[i][0][k])),
      faster:changes.filter(x=>x<0).length, pairs:pairs.length };
  }
  return result;
}

// Mode 23 on the composed march target. Only count recognizable walk records
// that survived the depth test. Misses can cover another draw's hit here.
export function leanPaths({w,h,rgba32f}) {
  const bytes=Buffer.from(rgba32f,'base64');
  if (!w || !h || bytes.length!==w*h*16) throw Error('invalid mode 23 target');
  const paths={general:0,clean:0,wounded:0};
  for(let p=0;p<bytes.length;p+=16) {
    if (bytes.readFloatLE(p+12)>=1) continue;
    const slots=bytes.readFloatLE(p+4), packed=bytes.readFloatLE(p+8);
    if (!Number.isInteger(slots) || slots<1 || !Number.isInteger(packed) || packed<1 || packed>=2000) continue;
    const key=['general','clean','wounded'][bytes.readFloatLE(p)];
    if (key) paths[key]++;
  }
  return paths;
}
