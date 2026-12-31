import fs from 'node:fs';
import { buildBody, DEFAULT_BUILD_OPTS } from '../../../src/lab/sdf-zombie/build-body';
import { compileBlob } from '../../../src/lab/sdf-zombie/blob-compile';
import { parseBlob } from '../../../src/lab/sdf-zombie/blob-parse';
import { makeActorMotion, stepActorMotion, emptyActorSignals } from '../../../src/lab/sdf-zombie/actor';
import { applyRig } from '../../../src/lab/sdf-zombie/rig-bind';
import { sdBody, sdPrimitive } from '../../../src/lab/sdf-zombie/validate';
import { makeRng } from '../../../src/lab/sdf-zombie/wander';
import { add, sub, scale, len, normalize, qRotate, qMul, qFromTo, qFromAxisAngle } from '../../../src/lab/sdf-zombie/vec';
import { fitHullGrid, extractHullSoup, gradientOf } from '../../../src/lab/sdf-zombie/webgpu/surface-nets-cpu';
import * as MP from '../../../src/lab/sdf-zombie/motion-profile';

type V=[number,number,number];
const pct=(l:number[],f:number)=>{const s=[...l].sort((a,b)=>a-b);return s.length?s[Math.floor(f*(s.length-1))]!:0};
const CELL=+(process.env.CELL??'.014'),BAND=.008/.6,KAPPA=+(process.env.KAPPA??'.008'),PROF=(process.env.PROF??'zombie');
const prof=(MP as any)[PROF.toUpperCase()+'_PROFILE'];
const body=buildBody(compileBlob(parseBlob(fs.readFileSync('src/lab/sdf-zombie/characters/'+PROF+'.blob','utf8'))),DEFAULT_BUILD_OPTS);
const adds=body.prims.map((p:any,i:number)=>({p,i})).filter((x:any)=>!x.p.dead&&(x.p.op===undefined||x.p.op==='add')&&x.p.material!=='bone'&&!x.p.organ);
const m=makeActorMotion(body,{seed:5});const rng=makeRng(5);const poses:any[]=[];
for(let f=0;f<420;f++){stepActorMotion(m,{current:body,dt:1/60,wander:true,armStyle:'reach',headingFollow:1,gazeFollow:1,bounds:{minX:-3,maxX:3,minZ:-3,maxZ:3},rng,signals:emptyActorSignals(),profile:prof} as never);
  if(f>=60&&f%6===0){const posed=applyRig(body,m.bound,m.lastBodyYaw);poses.push({posed,yaw:m.lastBodyYaw});}}
const side=(b:string)=>/L$|_l$|\.L$|left/i.test(b)?'L':/R$|_r$|\.R$|right/i.test(b)?'R':'';
const legOf=(p:any)=>/thigh|shin|foot|toe/i.test(p.bone),armOf=(p:any)=>/arm|hand/i.test(p.bone);
// fused limbs: least field on the line between the two thighs, and between arm and torso, at each pose (bigger = more open)
const mid=(p:any)=>scale(add(p.a,p.b),.5) as V;
const legs=adds.filter((x:any)=>/thigh/i.test(x.p.bone)&&len(sub(x.p.b,x.p.a))>.1);
const uppers=adds.filter((x:any)=>/upperArm/i.test(x.p.bone)&&len(sub(x.p.b,x.p.a))>.1);
const open=(q:any)=>{const P=q.posed.prims;let web=0;
  if(legs.length>1)for(let t=0;t<=1;t+=.05){const l=(i:number)=>add(P[i].a,scale(sub(P[i].b,P[i].a),t));const c=scale(add(l(legs[0]!.i),l(legs[1]!.i)),.5) as V;if(sdBody(c,q.posed)<.012)web++;}
  return web};
const webs=poses.map(open);let bf=0;webs.forEach((w,k)=>{if(w<webs[bf]!)bf=k});
const A=+(process.env.SPREAD??'0')*Math.PI/180;
const bake=(()=>{const q=poses[bf];if(!A)return q;const f=qRotate(qFromAxisAngle([0,1,0],q.yaw),[0,0,1]) as V;
  const prims=q.posed.prims.map((p:any)=>({...p}));const lg=legs.map((l:any)=>({cl:l.p.cluster,o:q.posed.prims[l.i].a as V}));
  const c=scale(add(lg[0]!.o,lg[1]!.o),.5) as V;
  for(const l of lg){const out=sub(l.o,c) as V;let R=qFromAxisAngle(f,A);const t=qRotate(R,[0,-1,0]) as V;if(t[0]*out[0]+t[2]*out[2]<0)R=qFromAxisAngle(f,-A);
    for(let i=0;i<prims.length;i++){const p=prims[i];if(body.prims[i]!.cluster!==l.cl)continue;const mv=(v:V)=>add(l.o,qRotate(R,sub(v,l.o))) as V;const y=qFromAxisAngle([0,1,0],q.yaw);
      p.orient=qMul(R,xfq(i,q,y));p.a=mv(p.a);p.b=mv(p.b);}}
  return{posed:{...q.posed,prims},yaw:q.yaw};})();
function xfq(i:number,q:any,y:any){const a=body.prims[i]! as any,b=q.posed.prims[i];let r:any=b.orient??y;const ax=sub(a.b,a.a),bx=sub(b.b,b.a);if(len(ax)>1e-6&&len(bx)>1e-6)r=qMul(qFromTo(normalize(qRotate(r,normalize(ax))),normalize(bx)),r);return r;}
const bb=(()=>{const lo=[9,9,9],hi=[-9,-9,-9];for(const {i} of adds){const p=bake.posed.prims[i];for(const e of [p.a,p.b])for(let k=0;k<3;k++){const r=Math.max(p.radius??p.r??.1,.1)*1.8;lo[k]=Math.min(lo[k]!,e[k]-r);hi[k]=Math.max(hi[k]!,e[k]+r);}}return{c:lo.map((x,k)=>(x+hi[k]!)/2) as V,h:lo.map((x,k)=>(hi[k]!-x)/2) as V}})();
const F=(b:any)=>(p:V)=>sdBody(p,b);const T0=Date.now();
const soup=extractHullSoup(F(bake.posed),fitHullGrid(bb.c,bb.h,CELL,BAND,220),BAND,3.4);
const ids=new Map<string,number>(),V0:V[]=[],tri:number[]=[];
for(let i=0;i<soup.vertCount;i++){const p=[soup.positions[i*3]!,soup.positions[i*3+1]!,soup.positions[i*3+2]!] as V,k=p.join();let j=ids.get(k);if(j===undefined){j=V0.length;ids.set(k,j);V0.push(p);}tri.push(j);}
const xf=(i:number,q:any)=>{const a=body.prims[i]! as any,b=q.posed.prims[i];let r:any=b.orient??qFromAxisAngle([0,1,0],q.yaw);const ax=sub(a.b,a.a),bx=sub(b.b,b.a);
  if(len(ax)>1e-6&&len(bx)>1e-6)r=qMul(qFromTo(normalize(qRotate(r,normalize(ax))),normalize(bx)),r);return{q:r,m:mid(b)}};
const inv=(q:any)=>[-q[0],-q[1],-q[2],q[3]] as any;
const limbTop=(p:any)=>/upperArm|clavicle|thigh/i.test(p.bone);
const cl=(p:any)=>p.cluster;
const torso=(p:any)=>/spine|pelvis|chest|neck|clav|torso|hip/i.test(p.bone);
const okPair=(d:any,c:any)=>cl(d)===cl(c)||(torso(d)&&(limbTop(c)||/skull|head/i.test(c.bone)))||(torso(c)&&(limbTop(d)||/skull|head/i.test(d.bone)))||(torso(d)&&torso(c));
const W=V0.map(v=>{const ds=adds.map(({i}:any)=>[i,sdPrimitive(v,bake.posed.prims[i])] as [number,number]).sort((a:any,b:any)=>a[1]-b[1]);const dom=body.prims[ds[0]![0]]!;
  const keep=ds.filter((x:any)=>okPair(dom,body.prims[x[0]]!)).slice(0,4);const w=keep.map((x:any)=>Math.exp(-(x[1]-keep[0]![1])/KAPPA));const s=w.reduce((a:number,b:number)=>a+b,0);
  const other=ds.find((x:any)=>!okPair(dom,body.prims[x[0]]!));
  return{b:keep.map((x:any,k:number)=>[x[0],w[k]!/s] as [number,number]),dom,web:!!other&&other[1]-ds[0]![1]<.02}});
// spread the weights over the skin: each pass averages a vertex with its neighbours
{const IT=+(process.env.SMOOTH??'0');const nb:Set<number>[]=V0.map(()=>new Set());for(let t=0;t<tri.length;t+=3)for(let e=0;e<3;e++){nb[tri[t+e]!]!.add(tri[t+(e+1)%3]!);nb[tri[t+(e+1)%3]!]!.add(tri[t+e]!);}
 let D=W.map(w=>new Map(w.b));for(let n=0;n<IT;n++)D=D.map((m0,k)=>{const o=new Map<number,number>();const N=nb[k]!;for(const [i,w] of m0)o.set(i,w*.5);for(const j of N)for(const [i,w] of D[j]!)o.set(i,(o.get(i)??0)+w*.5/N.size);return new Map([...o].filter(x=>x[1]>1e-4));});
 if(IT)D.forEach((m0,k)=>{const l=[...m0].sort((a,b)=>b[1]-a[1]).slice(0,4);const s=l.reduce((x,y)=>x+y[1],0);W[k]!.b=l.map(([i,w])=>[i,w/s] as [number,number]);});}
const region=(k:number)=>{const w=W[k]!;const near=w.b.filter(x=>x[1]>.05).map(x=>body.prims[x[0]]! as any);const h=(r:RegExp)=>near.some(p=>r.test(p.bone));
  if(w.web)return'web';if(h(/thigh/i)&&near.some(torso))return'hip';if(h(/upperArm/i)&&near.some(torso))return'shoulder';if(h(/thigh/i)&&h(/shin/i))return'knee';if(h(/upperArm/i)&&h(/foreArm/i))return'elbow';if(h(/shin/i)&&h(/foot/i))return'ankle';if(h(/skull|head/i)&&h(/neck|spine/i))return'neck';return'limb'};
const reg=V0.map((_,k)=>region(k));
const X0=new Map(adds.map(({i}:any)=>[i,xf(i,bake)]));
const B:Record<string,number[]>={},E:Record<string,number[]>={},S:Record<string,number>={},inv0:Record<string,number>={},area:Record<string,number>={};let worstInv=0,worstPose=0,worst:number[]=[];
const cross=(a:V,b:V)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]] as V,dot=(a:V,b:V)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const off=(p:V,b:any)=>{const f=F(b),h=.002;const v=f(p);const g=Math.hypot(f([p[0]+h,p[1],p[2]])-f([p[0]-h,p[1],p[2]]),f([p[0],p[1]+h,p[2]])-f([p[0],p[1]-h,p[2]]),f([p[0],p[1],p[2]+h])-f([p[0],p[1],p[2]-h]))/(2*h);return Math.abs(v-.008)/Math.max(g,.25)};
const step=Math.max(1,Math.floor(V0.length/4000));const base:number[]=[];for(let k=0;k<V0.length;k+=step)base.push(off(V0[k]!,bake.posed));
const use=poses.filter((_,k)=>k%3===0);
const L0=tri.map((_,t)=>{const u=t-t%3,a=V0[tri[t]!]!,b=V0[tri[u+(t%3+1)%3]!]!;return len(sub(a,b))});
const SNAP=+(process.env.SNAP??'0');
function snap(N:V[],posed:any){const f=F(posed);const nn=N.map(()=>[0,0,0] as V);for(let t=0;t<tri.length;t+=3){const n=cross(sub(N[tri[t+1]!]!,N[tri[t]!]!) as V,sub(N[tri[t+2]!]!,N[tri[t]!]!) as V);for(let e=0;e<3;e++)nn[tri[t+e]!]=add(nn[tri[t+e]!]!,n) as V;}
 for(let k=0;k<N.length;k++){let p=N[k]!;let v=f(p)-.008;for(let s=0;s<SNAP&&Math.abs(v)>1e-3;s++){const g=gradientOf(f,p,.003);p=sub(p,scale(g,Math.max(-.02,Math.min(.02,v*1.2)))) as V;v=f(p)-.008;}N[k]=p;}}
use.forEach((q,pi)=>{const M=new Map(adds.map(({i}:any)=>{const n=xf(i,q),o=X0.get(i)!;return[i,{q:qMul(n.q,inv(o.q)),o:o.m,n:n.m}]}));
  const N=V0.map((v,k)=>{let c:V=[0,0,0];for(const [i,w] of W[k]!.b){const t=M.get(i)! as any;c=add(c,scale(add(t.n,qRotate(t.q,sub(v,t.o))),w)) as V;}return c});
  if(SNAP)snap(N as V[],q.posed);
  for(let k=0;k<V0.length;k+=step){const e=off(N[k]!,q.posed);(E[reg[k]!]??=[]).push(e);const n=W[k]!.dom.bone+'/'+W[k]!.dom.cluster;(B[n]??=[]).push(e);}
  let iv=0;for(let t=0;t<tri.length;t+=3){const [a,b,c]=[tri[t]!,tri[t+1]!,tri[t+2]!];const r=[a,b,c].map(x=>reg[x]!).find(x=>x!=='limb')??'limb';
    const n0=cross(sub(V0[b]!,V0[a]!) as V,sub(V0[c]!,V0[a]!) as V),n=cross(sub(N[b]!,N[a]!) as V,sub(N[c]!,N[a]!) as V);
    let rn:V=[0,0,0];for(const [i,w] of W[a]!.b)rn=add(rn,scale(qRotate((M.get(i)! as any).q,n0),w)) as V;
    if(dot(rn,n)<0&&len(n0)>2e-6){iv++;inv0[r]=(inv0[r]??0)+1;}
    let st=0;for(let e=0;e<3;e++){const l=len(sub(N[tri[t+e]!]!,N[tri[t+(e+1)%3]!]!));if(l>3*Math.max(L0[t+e]!,CELL*.5))st=1;}
    if(st){S[r]=(S[r]??0)+1;area[r]=(area[r]??0)+len(n)/2*1e4;}}
  if(iv>worstInv){worstInv=iv;worstPose=pi;}});
const T=tri.length/3,f1=(x:number)=>+(x*1000).toFixed(1);
console.log(PROF,'verts',V0.length,'tris',T,'dropped',soup.droppedQuads,'bake pose',bf,'leg web samples bake/min/max',webs[bf],Math.min(...webs),Math.max(...webs),'poses',use.length,'s',((Date.now()-T0)/1000).toFixed(0));
console.log('unbent error mm p95/p99/max',[.95,.99,1].map(p=>f1(pct(base,p))).join(' / '));
console.log('inverted worst pose',worstInv,(100*worstInv/T).toFixed(3)+'%','mean by region per pose',JSON.stringify(Object.fromEntries(Object.entries(inv0).map(([k,v])=>[k,+(v/use.length).toFixed(1)]))));
for(const [r,l] of Object.entries(E).sort())console.log(r.padEnd(9),'share',(100*reg.filter(x=>x===r).length/reg.length).toFixed(1)+'%','err mm p50/p95/p99/max',[.5,.95,.99,1].map(p=>f1(pct(l,p))).join(' / '),' stretched tris/pose',((S[r]??0)/use.length).toFixed(1),' area cm2/pose',((area[r]??0)/use.length).toFixed(1));

console.log('by bone',Object.entries(B).map(([k,l])=>k+' '+[.5,.95,1].map(p=>f1(pct(l,p))).join('/')).join(' | '));
if(process.env.DUMP)console.log(body.prims.map((p:any,i:number)=>i+':'+p.bone+'/'+p.cluster+' '+(p.op??'add')+' '+(p.material??'')+' '+len(sub(p.b,p.a)).toFixed(2)+(use[5].posed.prims[i].orient?' o':'')).join('\n'));
if(process.env.PLY){const pick=process.env.PICK?+process.env.PICK:worstPose,q=use[pick];const M=new Map(adds.map(({i}:any)=>{const n=xf(i,q),o=X0.get(i)!;return[i,{q:qMul(n.q,inv(o.q)),o:o.m,n:n.m}]}));
 const N=V0.map((v,k)=>{let c:V=[0,0,0];for(const [i,w] of W[k]!.b){const t=M.get(i)! as any;c=add(c,scale(add(t.n,qRotate(t.q,sub(v,t.o))),w)) as V;}return c}) as V[];if(SNAP)snap(N,q.posed);
 const lo=[9,9,9],hi=[-9,-9,-9];for(const p of N)for(let k=0;k<3;k++){lo[k]=Math.min(lo[k]!,p[k]!-.06);hi[k]=Math.max(hi[k]!,p[k]!+.06);}
 const s2=extractHullSoup(F(q.posed),fitHullGrid(lo.map((x,k)=>(x+hi[k]!)/2) as V,lo.map((x,k)=>(hi[k]!-x)/2) as V,CELL,BAND,220),BAND,3.4);
 fs.writeFileSync(process.env.PLY,JSON.stringify({yaw:q.yaw,bent:tri.map(t=>N[t]),truth:Array.from({length:s2.vertCount},(_,i)=>[s2.positions[i*3],s2.positions[i*3+1],s2.positions[i*3+2]]),bake:tri.map(t=>V0[t])}));}
