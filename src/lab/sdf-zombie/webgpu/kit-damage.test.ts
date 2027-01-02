import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { createKitDamage } from './kit-damage';
import type { DebrisSeat } from '../debris-ground';
import { JUGGERNAUT_ARMOR } from '../plate-armor';
import { buildBody } from '../build-body';
import { compileBlob } from '../blob-compile';
import { parseBlob } from '../blob-parse';
import source from '../characters/soldier.blob?raw';
import { severLimb } from '../sever';
import { worldHitToWound } from '../damage';
import { rotateYaw } from '../gait';
import { translateBody } from '../translate';

function fixture(material = 'plate', armour = true, prepare?: (geometry: THREE.BufferGeometry) => void) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([
    -.19, 1.33, 0, -.09, 1.33, 0, -.09, 1.43, 0, -.19, 1.43, 0,
    .09, 1.33, 0, .19, 1.33, 0, .19, 1.43, 0, .09, 1.43, 0,
  ], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  geometry.computeVertexNormals();
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(Array.from({length: 8}, (_,i)=>[i<4?0:1,0,0,0]).flat(), 4));
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(Array.from({length: 8}, ()=>[1,0,0,0]).flat(), 4));
  prepare?.(geometry);
  const l = new THREE.Bone(); l.name='upperarml';
  const r = new THREE.Bone(); r.name='upperarmr';
  const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshStandardMaterial({name:material}));
  mesh.bind(new THREE.Skeleton([l,r]));
  const root = new THREE.Group(); root.add(mesh);
  root.updateMatrixWorld(true);
  return { mesh, l, r, damage:createKitDamage(root, armour) };
}
const body = () => buildBody(compileBlob(parseBlob(source)));

describe('damaged kit pieces', () => {
  it('two bodies in one kit share the islands but not their state', () => {
    // As kit-overlay.ts hands them out: clones over one loaded geometry.
    const geometry = fixture().mesh.geometry;
    const twin = () => {
      const l = new THREE.Bone(); l.name = 'upperarml';
      const r = new THREE.Bone(); r.name = 'upperarmr';
      const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshStandardMaterial({ name: 'plate' }));
      mesh.bind(new THREE.Skeleton([l, r]));
      return mesh;
    };
    const one = twin(), two = twin();
    const first = createKitDamage(one, true), second = createKitDamage(two, false);
    expect(first.livePieces()).toHaveLength(2);
    expect(second.livePieces()[0]!.indices).toBe(first.livePieces()[0]!.indices);
    expect(second.livePieces().map(p => p.source)).toEqual([two, two]);
    expect([first.livePieces()[0]!.armor, second.livePieces()[0]!.armor]).toEqual([true, false]);
    first.update(severLimb(body(), 'armL').body, [], 0, 0);
    expect(first.livePieces()).toHaveLength(1);
    expect(second.livePieces()).toHaveLength(2);
    expect(geometry.index!.count).toBe(12);
    for (const d of [first, second]) d.dispose();
  });

  it('skins shared vertices once, keeping distinct UVs at the same position and the original triangle order', () => {
    const { mesh, damage } = fixture('plate', true, geometry => {
      // Vertex 4 is a UV seam copy of 0. Only vertex 2 is shared by the two faces.
      geometry.getAttribute('position').setXYZ(4, -.19, 1.33, 0);
      geometry.getAttribute('skinIndex').setX(4, 0);
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute([
        0,0, .5,0, .5,1, 0,1, 1,0, 0,0, 0,0, 0,0,
      ], 2));
      geometry.setIndex([0, 1, 2, 4, 2, 3, 5, 6, 7]);
    });
    const skin = vi.spyOn(mesh, 'applyBoneTransform');
    damage.update(severLimb(body(), 'armL').body, [], 0, 0);
    expect(skin).toHaveBeenCalledTimes(10); // five positions and five normal offsets
    const g = (damage.debris.children[0] as THREE.Mesh).geometry;
    expect(Array.from(g.index!.array)).toEqual([0, 1, 2, 3, 2, 4]);
    expect(Array.from(g.getAttribute('uv').array)).toEqual([0,0, .5,0, .5,1, 1,0, 0,1]);
    expect(Array.from(mesh.geometry.index!.array)).toEqual([5, 6, 7]);
    damage.reset();
    expect(Array.from(mesh.geometry.index!.array)).toEqual([0, 1, 2, 4, 2, 3, 5, 6, 7]);
    damage.dispose();
  });

  it('keeps per-face normals on an island without authored normals', () => {
    const { damage } = fixture('plate', true, geometry => {
      geometry.deleteAttribute('normal');
      geometry.getAttribute('position').setZ(3, .1);
    });
    damage.update(severLimb(body(), 'armL').body, [], 0, 0);
    const g = (damage.debris.children[0] as THREE.Mesh).geometry;
    expect(g.index).toBeNull();
    const normal = g.getAttribute('normal');
    expect(normal.count).toBe(6);
    expect(normal.getZ(0)).toBeCloseTo(1);
    expect(normal.getZ(3)).toBeLessThan(.9);
    damage.dispose();
  });

  it('shares bounds across impacts only for the current pose', () => {
    const { mesh, l, damage } = fixture();
    const b = body();
    const index = b.prims.findIndex(p => p.limb === 'armL' && p.op !== 'sub');
    const wound = worldHitToWound([b.prims[index]!], [-.14, 1.38, .01], .055, 'pellet');
    const hit = (eventId:number) => ({ ...wound, primIdx:index, eventId });
    const skin = vi.spyOn(mesh, 'applyBoneTransform');
    l.position.x = 1;
    l.updateMatrixWorld(true);
    expect(damage.update(b, [hit(1), hit(2), hit(3)], 0, 0)).toEqual([]);
    expect(skin).toHaveBeenCalledTimes(4);
    l.position.x = 0;
    l.updateMatrixWorld(true);
    expect(damage.update(b, [hit(4)], 0, 0).map(e => e.kind)).toEqual(['armor-hit']);
    expect(skin).toHaveBeenCalledTimes(8);
    damage.dispose();
  });

  it('restores a woundless gibbed kit when a healthy body respawns', () => {
    const {mesh,damage}=fixture();
    const healthy=body();
    const gibbed={...healthy,clusters:healthy.clusters.map(c=>({...c,alive:false}))};
    damage.update(gibbed,[],0,0);
    damage.update(gibbed,[],0,1/60); // gibs clear wounds before respawn
    expect(mesh.visible).toBe(false);
    expect(damage.debris.children).toHaveLength(2);
    damage.update(healthy,[],0,0);
    expect(mesh.visible).toBe(true);
    expect(mesh.geometry.index!.count).toBe(12);
    expect(damage.debris.children).toHaveLength(0);
    damage.dispose();
  });
  it('keeps the intact mesh draw calls, then releases only the cut limb at its posed location', () => {
    const {mesh,l,damage}=fixture();
    const b=body();
    damage.update(b, [], 0, 0);
    expect(mesh.geometry.index!.count).toBe(12);
    l.position.x=3; l.updateMatrixWorld(true);
    damage.update(severLimb(b,'armL').body, [], 0, 0);
    expect(mesh.geometry.index!.count).toBe(6);
    expect(damage.debris.children).toHaveLength(1);
    expect(damage.debris.children[0]!.position.x).toBeCloseTo(3-.14,5);
    damage.update(severLimb(b,'armL').body, [], 0, 1/60);
    expect(damage.debris.children).toHaveLength(1);
    damage.dispose();
  });
  it('sector levels: a shed piece starts where the seat puts it, stays under the ceiling and rests on the floor under it', () => {
    const {damage}=fixture();
    const b=severLimb(body(),'armL').body;
    let seen=-1;
    const seat:DebrisSeat=(at,r)=>{ seen=r; return { pos:[at[0]+.5,at[1],at[2]], floorY:.5 }; };
    const ground={ floorAt:(x:number)=>(x>-.5?.5:NaN), ceilAt:()=>1.5, bounce:()=>null };
    damage.update(b,[],0,0,null,ground,seat);
    expect(seen).toBeCloseTo(Math.hypot(.05,.05),5);                 // the 0.1 m quad's half-diagonal (it tumbles)
    expect(damage.debris.children[0]!.position.x).toBeCloseTo(-.14+.5,5);
    let top=-Infinity;
    for(let i=0;i<240;i++) {
      damage.update(b,[],0,1/60,null,ground,seat);
      const m=damage.debris.children[0] as THREE.Mesh; m.updateMatrixWorld(true);
      top=Math.max(top,m.geometry.boundingBox!.clone().applyMatrix4(m.matrixWorld).max.y);
    }
    expect(top).toBeLessThanOrEqual(1.49+1e-9);
    const [d]=damage.dropped();
    expect(d!.resting).toBe(true);
    expect(d!.minY).toBeCloseTo(.51,5);
    damage.dispose();
  });
  it('sector levels: an armour shed reports where the piece starts (the seated point), not the unseated centre', () => {
    const {damage}=fixture();
    const b=body();
    const index=b.prims.findIndex(p=>p.limb==='armL' && p.op!=='sub');
    const wound={...worldHitToWound([b.prims[index]!],[-.14,1.38,.01],.055,'pellet'),primIdx:index,eventId:1};
    const second={...wound,local:[...wound.local] as typeof wound.local,eventId:2};
    const seat:DebrisSeat=(at)=>({ pos:[at[0]+.5,at[1]-.1,at[2]], floorY:0 });
    const ground={ floorAt:()=>0, bounce:()=>null };
    const shed=damage.update(b,[wound,second],0,0,null,ground,seat).filter(e=>e.kind==='armor-shed');
    expect(shed).toHaveLength(1);
    const m=damage.debris.children[0]!;
    expect(shed[0]!.point).toEqual([m.position.x,m.position.y,m.position.z]);
    expect(shed[0]!.point[0]).toBeCloseTo(-.14+.5,5);
    damage.dispose();
  });
  it('reattaches the kit and clears debris on an explicit reset', () => {
    const {mesh,damage}=fixture();
    damage.update(severLimb(body(),'armR').body, [], 0, 0);
    expect(damage.debris.children).toHaveLength(1);
    damage.reset();
    expect(mesh.geometry.index!.count).toBe(12);
    expect(damage.debris.children).toHaveLength(0);
    damage.dispose();
  });
  it('breaks the locally hit plate, ignores stump decoration, and resets when healed', () => {
    const {mesh,damage}=fixture();
    const b=body();
    const index=b.prims.findIndex(p=>p.limb==='armL' && p.op!=='sub');
    const wound={...worldHitToWound([b.prims[index]!],[-.14,1.38,.01],.055,'pellet'),primIdx:index,eventId:1};
    damage.update(b,[wound,{...wound,injuryIgnored:true}],0,0);
    expect(damage.debris.children).toHaveLength(0);
    expect(damage.update(b,[{...wound,ageSec:1}],0,0)).toEqual([]);
    expect(mesh.geometry.index!.count).toBe(12);
    const second={...wound,local:[...wound.local] as typeof wound.local,eventId:2};
    const events=damage.update(b,[wound,second],0,0);
    expect(events.filter(e=>e.kind==='armor-hit')).toHaveLength(1);
    expect(events.some(e=>e.kind==='armor-shed')).toBe(true);
    expect(damage.debris.children).toHaveLength(1);
    expect(mesh.geometry.index!.count).toBe(6);
    expect(damage.update(b,[wound,second],0,0)).toEqual([]); // cumulative rows do not re-emit
    expect(damage.update(b,[{...wound,ageSec:2},{...second,ageSec:1}],0,0)).toEqual([]); // actor aging clones rows
    for(let i=0;i<240;i++) damage.update(b,[wound,second],0,1/60);
    const plate=damage.debris.children[0] as THREE.Mesh;
    plate.updateMatrixWorld(true);
    const bounds=plate.geometry.boundingBox!.clone().applyMatrix4(plate.matrixWorld);
    expect(bounds.min.y).toBeGreaterThanOrEqual(.009);
    expect(bounds.min.y).toBeLessThan(.02);
    damage.update(b,[],0,0);
    expect(damage.debris.children).toHaveLength(0);
    expect(mesh.geometry.index!.count).toBe(12);
    damage.dispose();
  });
  it('knocks out a tooth its crater reaches, at the first hit, and leaves one it misses', () => {
    const {mesh,damage}=fixture('tooth');
    const b=body();
    const index=b.prims.findIndex(p=>p.limb==='armL' && p.op!=='sub');
    const miss={...worldHitToWound([b.prims[index]!],[-.14,1.38,.10],.055,'pellet'),primIdx:index,eventId:1};
    expect(damage.update(b,[miss],0,0)).toEqual([]);
    expect(mesh.geometry.index!.count).toBe(12);
    const hit={...worldHitToWound([b.prims[index]!],[-.14,1.38,.01],.055,'pellet'),primIdx:index,eventId:2};
    expect(damage.update(b,[miss,hit],0,0)).toEqual([]); // no spark: a tooth is not armour
    expect(damage.debris.children).toHaveLength(1);
    expect(mesh.geometry.index!.count).toBe(6);
    damage.dispose();
  });
  it('without armour (kitSheds) a plate takes hits without breaking, and still leaves with its limb', () => {
    const {mesh,damage}=fixture('plate', false);
    const b=body();
    const index=b.prims.findIndex(p=>p.limb==='armL' && p.op!=='sub');
    const wounds=[1,2,3,4].map(eventId=>({...worldHitToWound([b.prims[index]!],[-.14,1.38,.01],.055,'pellet'),primIdx:index,eventId}));
    expect(damage.update(b,wounds,0,0)).toEqual([]);
    expect(mesh.geometry.index!.count).toBe(12);
    expect(damage.update(severLimb(b,'armL').body,wounds,0,0)).toEqual([]); // shed, but no armour event
    expect(mesh.geometry.index!.count).toBe(6);
    damage.dispose();
  });
  it('detects a fresh hit against the currently posed world-space plate',()=>{
    const {mesh,damage}=fixture();
    const yaw=.7,off:[number,number,number]=[2,0,-3];
    mesh.rotation.y=yaw;mesh.position.set(...off);mesh.updateMatrixWorld(true);
    const base=translateBody(body(),off);
    const posed={...base,prims:base.prims.map(p=>({...p,a:rotateYaw([p.a[0]-off[0],p.a[1],p.a[2]-off[2]],yaw).map((v,i)=>v+off[i]!) as any,b:rotateYaw([p.b[0]-off[0],p.b[1],p.b[2]-off[2]],yaw).map((v,i)=>v+off[i]!) as any}))};
    const local=new THREE.Vector3().fromBufferAttribute(mesh.geometry.getAttribute('position'),0);
    mesh.applyBoneTransform(0,local);local.applyMatrix4(mesh.matrixWorld);
    const index=posed.prims.findIndex(p=>p.limb==='armL'&&p.op!=='sub');
    const w={...worldHitToWound([posed.prims[index]!],local.toArray() as any,.055,'pellet',yaw),primIdx:index,eventId:2};
    expect(damage.update(body(),[w],yaw,0)).toEqual([]); // rest prims cannot meet a posed plate
    damage.reset();
    expect(damage.update(posed,[w],yaw,0).some(e=>e.kind==='armor-hit')).toBe(true);
  });
  it('forgets event ids once their wound rows leave the bounded ring',()=>{
    const {damage}=fixture(),b=body(),index=b.prims.findIndex(p=>p.limb==='armL'&&p.op!=='sub');
    const w={...worldHitToWound([b.prims[index]!],[-.14,1.38,.01],.055,'pellet'),primIdx:index,eventId:7};
    expect(damage.update(b,[w],0,0).filter(e=>e.kind==='armor-hit')).toHaveLength(1);
    damage.update(b,[],0,0);
    expect(damage.update(b,[{...w,ageSec:2}],0,0).filter(e=>e.kind==='armor-hit')).toHaveLength(1);
    damage.dispose();
  });
});

// PLATE ARMOUR MODE (the juggernaut): the actor's plate state decides.
describe('kit damage in plate-armour mode', () => {
  it('ignores its own wound count and sheds exactly the plates the actor says are gone', () => {
    const {mesh,damage}=fixture();
    const b=body();
    const index=b.prims.findIndex(p=>p.limb==='armL' && p.op!=='sub');
    const wound={...worldHitToWound([b.prims[index]!],[-.14,1.38,.01],.055,'pellet'),primIdx:index,eventId:1};
    const second={...wound,local:[...wound.local] as typeof wound.local,eventId:2};
    // Two local hits would shed a soldier's plate; the actor says intact.
    const intact=damage.update(b,[wound,second],0,0,{spec:JUGGERNAUT_ARMOR,shed:new Set(),hits:[[-.14,1.38,.01]]});
    expect(intact.filter(e=>e.kind==='armor-hit')).toHaveLength(1);
    expect(intact.some(e=>e.kind==='armor-shed')).toBe(false);
    expect(mesh.geometry.index!.count).toBe(12);
    // The actor sheds the LEFT upper-arm plate: only the island skinned to
    // upperarml goes.
    const shed=damage.update(b,[wound,second],0,0,{spec:JUGGERNAUT_ARMOR,shed:new Set(['upperarm.l']),hits:[]});
    expect(shed.filter(e=>e.kind==='armor-shed')).toHaveLength(1);
    expect(mesh.geometry.index!.count).toBe(6);
    expect(damage.debris.children).toHaveLength(1);
    damage.dispose();
  });
});

// CPU pass (2026-09-25): attached() used to regex-normalise every prim's bone
// name for every kit piece every frame (pieces x prims). The indexed version
// must answer exactly what the old scan answered, for every support bone and
// every pattern of dead prims / dead clusters.
import { kitSupportIndex, kitSupportKey, kitPieceAttached } from './kit-damage';
import brideSource from '../characters/bride.blob?raw';
import type { BuildResult } from '../build-body';
import type { LimbId } from '../types';

const refBoneKey = (s: string) => s.toLowerCase().replace(/[._]/g, '');
function refAttached(limb: LimbId, bone: string, body: BuildResult): boolean {
  if (!body.clusters.some(c => c.limb === limb && c.alive)) return false;
  const key = refBoneKey(bone).replace('foot', 'shin').replace('clavicle', 'upperarm');
  const prims = body.prims.filter(p => p.op !== 'sub' && refBoneKey(p.bone ?? '') === key);
  return prims.length === 0 || prims.some(p => !p.dead);
}

describe('kit piece attachment index', () => {
  const bodies = () => {
    const out: BuildResult[] = [];
    for (const src of [source, brideSource]) {
      const b = buildBody(compileBlob(parseBlob(src)));
      out.push(b);
      for (const limb of ['armL', 'armR', 'legL', 'legR', 'head'] as LimbId[]) out.push(severLimb(b, limb).body);
      // Deterministic partial prim deaths (mid-limb sever shapes), incl. carves.
      for (const stride of [2, 3, 5, 7]) out.push({ ...b, prims: b.prims.map((p, i) => i % stride === 0 ? { ...p, dead: true } : p) });
      out.push({ ...b, prims: b.prims.map(p => ({ ...p, dead: true })) });
      out.push({ ...b, clusters: b.clusters.map(c => ({ ...c, alive: false })) });
    }
    return out;
  };
  it('matches the per-prim scan for every bone name, limb and death pattern', () => {
    let checked = 0;
    for (const body of bodies()) {
      const bones = new Set<string>(['foot.l', 'foot_r', 'clavicle.l', 'Clavicle_R', 'pelvis', 'hips', 'nosuchbone', '']);
      for (const p of body.prims) if (p.bone) { bones.add(p.bone); bones.add(p.bone.toUpperCase()); }
      const index = kitSupportIndex(body);
      for (const bone of bones) for (const limb of ['armL', 'armR', 'legL', 'legR', 'head', 'torso'] as LimbId[]) {
        expect(kitPieceAttached(limb, kitSupportKey(bone), index), `${bone}/${limb}`).toBe(refAttached(limb, bone, body));
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });
});
