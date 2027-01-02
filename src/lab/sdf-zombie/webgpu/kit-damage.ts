// src/lab/sdf-zombie/webgpu/kit-damage.ts
//
// Armor kit damage on skinned meshes: piece support and attachment checks, hit damage, shedding and the detached armor debris.

import * as THREE from 'three/webgpu';
import type { BuildResult } from '../build-body';
import type { LimbId, Vec3 } from '../types';
import { woundWorldPos, type Wound } from '../damage';
import { kitShedFor, type ArmorSpec } from '../plate-armor';
import { landingFloor, type DebrisGround, type DebrisSeat } from '../debris-ground';

// Memoised: attached() used to run this regex on every prim for every piece,
// every frame. Bone names are a small closed set, so the cache stays tiny.
const boneKeys = new Map<string, string>();
const boneKey = (s: string) => {
  let k = boneKeys.get(s);
  if (k === undefined) { k = s.toLowerCase().replace(/[._]/g, ''); boneKeys.set(s, k); }
  return k;
};
function boneLimb(name: string): LimbId {
  const k = boneKey(name), side = k.endsWith('l') ? 'L' : 'R';
  if (/clavicle|upperarm|forearm|hand/.test(k)) return `arm${side}`;
  if (/thigh|shin|foot/.test(k)) return `leg${side}`;
  return /skull|neck|head/.test(k) ? 'head' : 'torso';
}

export interface Piece {
  source: THREE.SkinnedMesh;
  indices: number[];
  /** Source vertex IDs, once each. UV seams stay distinct even at coincident positions. */
  vertices: Uint32Array;
  /** Original triangle order in the compact vertex list. Absent for flat shading or unshared vertices. */
  localIndex: Uint16Array | Uint32Array | null;
  bone: string;
  /** Index of that bone in the skeleton (kit-burst-mesh.ts). */
  joint: number;
  /** kitSupportKey(bone), fixed at load. */
  support: string;
  /** kitSupportKey of the limb bone it rides when its own is not one (limbBone: a tusk's forearm), the support when its
   *  own bone has no flesh. */
  anchor?: string;
  limb: LimbId;
  centre: THREE.Vector3;
  radius: number;
  armor: boolean;
  /** A `tooth` island: it stands in gum, so a crater that reaches it knocks it out (the skull's own teeth are behind). */
  tooth: boolean;
  released: boolean;
  damage: number;
}
interface Debris {
  mesh: THREE.Mesh; velocity: THREE.Vector3; spin: THREE.Vector3; resting: boolean;
  /** SECTOR levels (plan 3b): the floor the piece last fell over (0 until known) and its bounds' half-diagonal, the
   *  radius its wall bounce stops at. Read only with a ground. */
  floorY: number; radius: number;
}
export interface KitDamageEvent { kind:'armor-hit'|'armor-shed'; point:Vec3; limb:LimbId }
/** PLATE ARMOUR MODE (the juggernaut, plate-armor.ts): the actor's plate
 *  state decides what sheds, not this file's own wound count. `hits` are the
 *  plate impacts since the last frame (sparks); `shed` the plates at zero. */
export interface KitArmorInput { spec: ArmorSpec; shed: ReadonlySet<string>; hits: readonly Vec3[] }

/** The bone a kit bone sheds with: itself, or (a horn on the skull, a tusk on the forearm: names boneLimb cannot read) the
 *  nearest ancestor that names a limb. A bone with no such ancestor (spine, a chair's own frame) is the torso's. */
function limbBone(bone:THREE.Object3D|undefined):THREE.Object3D|undefined {
  for(let b=bone; b && (b as THREE.Bone).isBone; b=b.parent??undefined) if(boneLimb(b.name)!=='torso') return b;
  return bone;
}

/** WAM keeps part shapes disconnected but merges them per material. Join
 * UV-seam duplicates by position, then collect triangle islands once at load.
 * The intact mesh keeps its original draw calls; only detached islands bake. */
export function piecesOf(mesh: THREE.SkinnedMesh): Piece[] {
  const g = mesh.geometry, pos = g.getAttribute('position');
  const skin = g.getAttribute('skinIndex'), weight = g.getAttribute('skinWeight');
  if (!pos || !skin || !weight) return [];
  const indices = g.index ? Array.from(g.index.array) : Array.from({length:pos.count}, (_,i)=>i);
  const parent = Int32Array.from({length:pos.count}, (_,i)=>i);
  const root = (a:number):number => { while(parent[a]!==a) { parent[a]=parent[parent[a]!]!; a=parent[a]!; } return a; };
  const union = (a:number,b:number) => { parent[root(b)]=root(a); };
  // Seam duplicates share a position to the micrometre. An open-addressed table of the rounded coordinates, once per
  // vertex: a string key per index took 0.3-2.5 s on a sculpted kit, once per spawned body.
  const used = new Uint8Array(pos.count);
  for (const i of indices) used[i] = 1;
  const q = new Float64Array(pos.count*3);
  let size = 1; while (size < pos.count*2) size <<= 1;
  const table = new Int32Array(size).fill(-1);
  for (let i=0; i<pos.count; i++) {
    if (!used[i]) continue;
    const x=Math.round(pos.getX(i)*1e6), y=Math.round(pos.getY(i)*1e6), z=Math.round(pos.getZ(i)*1e6);
    q[i*3]=x; q[i*3+1]=y; q[i*3+2]=z;
    for (let h=(Math.imul(x|0,73856093)^Math.imul(y|0,19349663)^Math.imul(z|0,83492791))&(size-1); ; h=(h+1)&(size-1)) {
      const j=table[h]!;
      if (j<0) { table[h]=i; break; }
      if (q[j*3]===x && q[j*3+1]===y && q[j*3+2]===z) { union(i,j); break; }
    }
  }
  for(let i=0;i<indices.length;i+=3) { union(indices[i]!,indices[i+1]!); union(indices[i]!,indices[i+2]!); }
  const islands=new Map<number,number[]>();
  for(let i=0;i<indices.length;i+=3) {
    const key=root(indices[i]!); const list=islands.get(key)??[];
    list.push(indices[i]!,indices[i+1]!,indices[i+2]!); islands.set(key,list);
  }
  const material=Array.isArray(mesh.material)?mesh.material[0]:mesh.material;
  // Each source vertex belongs to exactly one connected island. Reuse the union-find
  // storage as its local index now that all triangles have been grouped.
  const local = parent.fill(-1);
  return [...islands.values()].map(list=>{
    const unique:number[]=[];
    const bounds=new THREE.Box3(), point=new THREE.Vector3(), votes=new Map<number,number>();
    for(const i of list) {
      if(local[i]!==-1) continue;
      local[i]=unique.length;
      unique.push(i);
      bounds.expandByPoint(point.fromBufferAttribute(pos,i));
      for(let j=0;j<4;j++) { const bone=skin.getComponent(i,j); votes.set(bone,(votes.get(bone)??0)+weight.getComponent(i,j)); }
    }
    const joint=[...votes].sort((a,b)=>b[1]-a[1])[0]?.[0]??0;
    const own=mesh.skeleton.bones[joint], bone=own?.name??'pelvis';
    const anchor=limbBone(own)?.name??bone;
    const centre=bounds.getCenter(new THREE.Vector3());
    const vertices=Uint32Array.from(unique);
    // Without authored normals, computeVertexNormals needs a separate vertex per corner.
    let localIndex:Uint16Array|Uint32Array|null=null;
    if(g.hasAttribute('normal') && vertices.length<list.length) {
      localIndex=vertices.length>65535?new Uint32Array(list.length):new Uint16Array(list.length);
      for(let i=0;i<list.length;i++) localIndex[i]=local[list[i]!]!;
    }
    return {source:mesh,indices:list,vertices,localIndex,bone,joint,support:kitSupportKey(bone),
      anchor:anchor===bone?undefined:kitSupportKey(anchor),limb:boneLimb(anchor),centre,radius:bounds.getSize(point).length()*.5,
      armor:material?.name==='plate',tooth:material?.name==='tooth',released:false,damage:0};
  });
}

/** piecesOf, once per kit mesh: every body wearing a kit is a clone over the SAME geometry with the same bones
 *  (kit-overlay.ts loadKitSource), so the islands are the same. Keyed on the geometry as loaded, before a body takes
 *  its own copy. The index lists are shared and never written; a body copies what it changes. */
const PIECES=new WeakMap<THREE.BufferGeometry,Omit<Piece,'source'>[]>();
function sharedPieces(mesh:THREE.SkinnedMesh):Omit<Piece,'source'>[] {
  let list=PIECES.get(mesh.geometry);
  if(!list) PIECES.set(mesh.geometry,list=piecesOf(mesh).map(({source:_,...piece})=>piece));
  return list;
}

/** The flesh bone a kit piece hangs from. Boots have no flesh-foot primitive;
 * their support is the shin. Shoulder plates may be weighted to a clavicle
 * while the flesh starts at upperarm. */
export function kitSupportKey(bone:string):string {
  return boneKey(bone).replace(/foot|toes/,'shin').replace('clavicle','upperarm');
}

/** One pass over the body per update: the limbs with a live cluster, and per
 * support key whether any non-carve prim on that bone is still alive. Lets
 * kitPieceAttached answer in O(1) what used to be a scan of every prim (with a
 * regex per prim) for every kit piece, every frame. */
export interface KitSupportIndex { liveLimbs:Set<LimbId>; boneAlive:Map<string,boolean> }
export function kitSupportIndex(body:BuildResult):KitSupportIndex {
  const liveLimbs=new Set<LimbId>();
  for(const c of body.clusters) if(c.alive) liveLimbs.add(c.limb);
  const boneAlive=new Map<string,boolean>();
  for(const p of body.prims) {
    if(p.op==='sub') continue;
    const key=boneKey(p.bone??'');
    boneAlive.set(key,(boneAlive.get(key)??false)||!p.dead);
  }
  return {liveLimbs,boneAlive};
}

/** A piece stays attached while its limb has a live cluster and its support
 * bone has no non-carve prims or at least one live one. A support with no flesh
 * of its own (a tusk bone) falls back to its `anchor`, the limb bone it rides. */
export function kitPieceAttached(limb:LimbId, support:string, index:KitSupportIndex, anchor?:string):boolean {
  if(!index.liveLimbs.has(limb)) return false;
  return index.boneAlive.get(support)??(anchor===undefined?undefined:index.boneAlive.get(anchor))??true;
}

/** Breakable-kit damage (character-registry.ts armoured, kitSheds). Missing anatomy always sheds its equipment;
 * with `armour`, clustered local impacts knock armor plates off to expose existing wounds. Without it (kitSheds) a
 * `plate` island is only scenery: a cleaver blade is not a breastplate. */
export function createKitDamage(object:THREE.Object3D, armour:boolean) {
  const pieces:Piece[]=[], originals=new Map<THREE.SkinnedMesh,THREE.BufferAttribute|null>();
  object.traverse(o=>{
    const mesh=o as THREE.SkinnedMesh;
    if(!mesh.isSkinnedMesh) return;
    const shared=sharedPieces(mesh);
    mesh.geometry=mesh.geometry.clone();
    originals.set(mesh,mesh.geometry.index);
    for(const piece of shared) pieces.push({...piece,source:mesh,centre:piece.centre.clone(),armor:piece.armor&&armour});
  });
  const debris=new THREE.Group(); debris.name='DetachedArmor';
  const drops:Debris[]=[];
  let seen=new Set<number>();
  const clear=()=>{ for(const d of drops) d.mesh.geometry.dispose(); drops.length=0; debris.clear(); };
  const reset=()=>{
    clear();
    seen=new Set();
    for(const p of pieces) { p.released=false; p.damage=0; }
    for(const [mesh,index] of originals) { mesh.geometry.setIndex(index); mesh.visible=true; }
  };
  const bake=(piece:Piece,seat?:DebrisSeat|null)=>{
    const source=piece.source, g=source.geometry, pos=g.getAttribute('position'), normal=g.getAttribute('normal'), uv=g.getAttribute('uv');
    // Skin each shared vertex once, directly into the eventual GPU buffers.
    const ids=piece.localIndex?piece.vertices:piece.indices;
    const positions=new Float32Array(ids.length*3);
    const normals=normal?new Float32Array(ids.length*3):null;
    const uvs=uv?new Float32Array(ids.length*2):null;
    const p=new THREE.Vector3(), n=new THREE.Vector3(), direction=new THREE.Vector3();
    source.updateWorldMatrix(true,false);
    for(let v=0;v<ids.length;v++) {
      const i=ids[v]!;
      p.fromBufferAttribute(pos,i);
      source.applyBoneTransform(i,p); p.applyMatrix4(source.matrixWorld).toArray(positions,v*3);
      if(normal && normals) {
        // Difference of two skinned points preserves the weighted direction
        // without translation, including the current articulated pose.
        n.fromBufferAttribute(pos,i).addScaledVector(direction.fromBufferAttribute(normal,i),.01);
        source.applyBoneTransform(i,n); n.applyMatrix4(source.matrixWorld).sub(p).normalize().toArray(normals,v*3);
      }
      if(uvs) { uvs[v*2]=uv.getX(i); uvs[v*2+1]=uv.getY(i); }
    }
    const geometry=new THREE.BufferGeometry();
    if(piece.localIndex) geometry.setIndex(new THREE.BufferAttribute(piece.localIndex,1));
    geometry.setAttribute('position',new THREE.BufferAttribute(positions,3));
    if(normals) geometry.setAttribute('normal',new THREE.BufferAttribute(normals,3)); else geometry.computeVertexNormals();
    if(uvs) geometry.setAttribute('uv',new THREE.BufferAttribute(uvs,2));
    geometry.computeBoundingBox();
    const centre=geometry.boundingBox!.getCenter(new THREE.Vector3());
    geometry.translate(-centre.x,-centre.y,-centre.z); geometry.computeBoundingBox();
    // The wall-bounce radius is the box's half-diagonal: a tumbling plate turns its corners to the wall.
    const half=geometry.boundingBox!.getSize(new THREE.Vector3()).multiplyScalar(.5), radius=half.length();
    // SECTOR levels (plan 3b): a piece shed through a wall starts on this side of it, on the body's floor.
    const at=seat?seat(centre.toArray() as Vec3,radius):null;
    const mesh=new THREE.Mesh(geometry,source.material); mesh.position.copy(centre); mesh.name=`Detached_${piece.bone}`;
    if(at) mesh.position.set(at.pos[0],at.pos[1],at.pos[2]);
    debris.add(mesh);
    const side=piece.limb.endsWith('L')?1:-1;
    drops.push({mesh,velocity:new THREE.Vector3(side*.7,1.7,1.3),spin:new THREE.Vector3(4,side*3,2),resting:false,
      floorY:at?.floorY??0,radius});
    piece.released=true;
    // The 'armor-shed' event's point: where the piece actually starts (the seated position on a sector level).
    return (at ? [at.pos[0],at.pos[1],at.pos[2]] : centre.toArray()) as Vec3;
  };
  const worldBounds=(piece:Piece)=>{
    const g=piece.source.geometry,pos=g.getAttribute('position'),box=new THREE.Box3(),p=new THREE.Vector3();
    piece.source.updateWorldMatrix(true,false);
    for(const i of piece.vertices) { p.fromBufferAttribute(pos,i); piece.source.applyBoneTransform(i,p); p.applyMatrix4(piece.source.matrixWorld); box.expandByPoint(p); }
    return box;
  };
  /** Advance the shed pieces. Named apart from update(): a kit the body has left (kit-remains.ts) has only this to do. */
  const stepDrops=(dt:number,ground?:DebrisGround|null)=>{
    const step=Math.min(Math.max(dt,0),1/30);
    for(const d of drops) {
      if(d.resting || step===0) continue;
      d.velocity.y-=10*step;
      const p=d.mesh.position, start:Vec3|null=ground?[p.x,p.y,p.z]:null;
      p.addScaledVector(d.velocity,step);
      if(ground) {
        const b=ground.bounce(start!,[p.x,p.y,p.z],[d.velocity.x,d.velocity.y,d.velocity.z],.22,.6,d.radius);
        if(b) { p.set(b.pos[0],b.pos[1],b.pos[2]); d.velocity.set(b.vel[0],b.vel[1],b.vel[2]); }
      }
      d.mesh.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(d.spin.x*step,d.spin.y*step,d.spin.z*step)));
      d.mesh.updateMatrixWorld(true);
      const bounds=d.mesh.geometry.boundingBox!.clone().applyMatrix4(d.mesh.matrixWorld);
      if(ground) {
        // Under a non-sky ceiling the piece's top stays under it (NaN off the map, Infinity under sky: no clamp).
        const ceil=ground.ceilAt?.(p.x,p.z)??Infinity;
        if(Number.isFinite(ceil) && bounds.max.y>ceil-.01) {
          const down=bounds.max.y-(ceil-.01);
          p.y-=down; bounds.min.y-=down; bounds.max.y-=down;
          if(d.velocity.y>0) d.velocity.y*=-.22;
        }
      }
      const lift=ground?(d.floorY=landingFloor(ground,p.x,p.z,d.floorY))+.01:.01;
      if(bounds.min.y<lift) {
        d.mesh.position.y+=lift-bounds.min.y;
        d.velocity.set(d.velocity.x*.6,Math.abs(d.velocity.y)*.22,d.velocity.z*.6); d.spin.multiplyScalar(.65);
        if(d.velocity.y<.3) { d.resting=true; d.velocity.set(0,0,0); }
      }
    }
  };
  return {
    debris,
    reset,
    /** SECTOR levels (plan 3b) pass `ground` (shed pieces stop at its walls, stay under its ceiling and land on the
     *  floor under them) and `seat` (they start inside the level on the body's floor); room levels pass neither and
     *  keep the y = 0 plane, byte for byte. */
    update(body:BuildResult,wounds:readonly Wound[],bodyYaw:number,dt:number,armor?:KitArmorInput|null,
      ground?:DebrisGround|null,seat?:DebrisSeat|null):KitDamageEvent[] {
      const events:KitDamageEvent[]=[];
      // Gibs clear their wound list before a healthy body is respawned.
      // Equipment loss, not the previous wound count, records that reset.
      if(pieces.some(p=>p.released) && wounds.length===0 && body.clusters.every(c=>c.alive) && body.prims.every(p=>!p.dead)) reset();
      const retained=new Set(wounds.flatMap(w=>w.eventId===undefined?[]:[w.eventId]));
      seen=new Set([...seen].filter(id=>retained.has(id)));
      const impacts=wounds.filter(w=>w.eventId!==undefined&&!seen.has(w.eventId)&&!w.injuryIgnored&&w.type!=='burn').map(w=>{
        seen.add(w.eventId!);
        return {limb:body.prims[w.primIdx]?.limb,point:woundWorldPos(body.prims,w,bodyYaw),radius:w.radius,weight:w.type==='blast'?3:1};
      });
      const changed=new Set<THREE.SkinnedMesh>();
      // Plate mode: a spark per plate impact, wherever the actor says it was.
      if(armor) for(const point of armor.hits) events.push({kind:'armor-hit',point,limb:'torso'});
      let support:KitSupportIndex|undefined;
      for(const piece of pieces) {
        if(piece.released) continue;
        if(armor) {
          // Everything skinned to a shed plate's bones goes with it (matched by
          // bone): the plate islands, and what is mounted on them, so the
          // helmet's lenses and snout never hang in front of a bare face.
          support??=kitSupportIndex(body);
          if(!kitPieceAttached(piece.limb,piece.support,support,piece.anchor) || kitShedFor(armor.spec,armor.shed,piece.bone)) {
            const point=bake(piece,seat); changed.add(piece.source);
            if(piece.armor) events.push({kind:'armor-shed',point,limb:piece.limb});
          }
          continue;
        }
        // All impacts in this update see the same pose. Compute exact bounds
        // only on the first relevant hit, never reuse them across poses.
        let bounds:THREE.Box3|undefined;
        if(piece.armor) for(const hit of impacts) {
          if(hit.limb!==piece.limb) continue;
          if((bounds??=worldBounds(piece)).distanceToPoint(new THREE.Vector3(...hit.point))<=.07) {
            piece.damage+=hit.weight; events.push({kind:'armor-hit',point:hit.point,limb:piece.limb});
          }
        }
        // Kit teeth float in front of the exposed skull once their gum is shot away (owner, 2026-11-02): out they come.
        const toothOut=piece.tooth && impacts.some(hit=>(bounds??=worldBounds(piece)).distanceToPoint(new THREE.Vector3(...hit.point))<=hit.radius);
        support??=kitSupportIndex(body);
        if(toothOut || !kitPieceAttached(piece.limb,piece.support,support,piece.anchor) || piece.damage>=(piece.limb==='torso'?3:2)) {
          const point=bake(piece,seat); changed.add(piece.source);
          if(piece.armor) events.push({kind:'armor-shed',point,limb:piece.limb});
        }
      }
      for(const mesh of changed) {
        // Avoid flattening the rest of a sculpted kit through a temporary JS array.
        let count=0;
        for(const p of pieces) if(p.source===mesh && !p.released) count+=p.indices.length;
        const index=mesh.geometry.getAttribute('position').count>65535?new Uint32Array(count):new Uint16Array(count);
        let offset=0;
        for(const p of pieces) if(p.source===mesh && !p.released) {
          index.set(p.indices,offset);
          offset+=p.indices.length;
        }
        mesh.geometry.setIndex(new THREE.BufferAttribute(index,1)); mesh.visible=count>0;
      }
      stepDrops(dt,ground);
      return events;
    },
    stepDrops,
    /** The pieces still on the body (kit-burst-mesh.ts). */
    livePieces:()=>pieces.filter(p=>!p.released),
    /** Every shed piece's x/z, its world bounds' lowest y and whether it has settled (the debris seam). Named
     *  `dropped`, not `debris`: that is the pieces' scene group. */
    dropped():{x:number;z:number;minY:number;resting:boolean}[] {
      return drops.map(d=>{
        d.mesh.updateMatrixWorld(true);
        const b=d.mesh.geometry.boundingBox!.clone().applyMatrix4(d.mesh.matrixWorld);
        return {x:d.mesh.position.x,z:d.mesh.position.z,minY:b.min.y,resting:d.resting};
      });
    },
    dispose(){ clear(); debris.removeFromParent(); },
  };
}
