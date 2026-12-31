import { describe,it,expect,vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { buildBody } from '../build-body';
import { compileBlob } from '../blob-compile';
import { parseBlob } from '../blob-parse';
import soldierSrc from '../characters/soldier.blob?raw';
import { defaultUniforms } from './zombie-gpu';
import { corpsePartition, createSoldierCorpseBakes, soldierCorpseSnapshot } from './soldier-corpse-bake';
import type { ZombieActor } from './game-actor';
import { levelSkinLayers } from './level-skins';
import { cutExposureSpheres } from '../cut-wound';
import type { Wound } from '../damage';
import { createGameDeferredScene } from './game-deferred-scene';
import { createBakedChunkMaterial } from './baked-chunks';

const result = { positions:new Float32Array([0,0,0,1,0,0,0,1,0]), normals:new Float32Array(9),
  colors:new Float32Array(12),indices:new Uint16Array([0,1,2]),centre:[0,0,0] as [number,number,number],
  radius:1,verts:3,tris:1,bakeMs:1,overflow:false,droppedQuads:0 };
function setup(parent?: THREE.Object3D, material?: THREE.Material) {
  const body=buildBody(compileBlob(parseBlob(soldierSrc)));
  let revision=0;
  const actor={ id:1, body, posed:()=>body, pose:()=>({yaw:0,pos:[0,0,0]}), wounds:()=>[],
    corpseBakeEligible:()=>true,damageRevision:()=>revision,pauseForBake:vi.fn(),
    view:{object:new THREE.Object3D(),coneObject:new THREE.Object3D(),refineObject:new THREE.Object3D(),update:vi.fn(),uniforms:defaultUniforms(new THREE.Texture())} } as unknown as ZombieActor;
  const worker={onmessage:null as any,onerror:null as any,onmessageerror:null as any,postMessage:vi.fn(),terminate:vi.fn()};
  const scene=new THREE.Scene();
  const manager=createSoldierCorpseBakes(parent ?? scene,()=>material ?? new THREE.MeshBasicMaterial(),()=>worker as any);
  return {body,actor,worker,manager,scene,damage:()=>revision++};
}
describe('soldier corpse bake lifecycle',()=>{
  it('partitions without renumbering wound owners and preserves the head',()=>{
    const {body,actor}=setup();
    const data=soldierCorpseSnapshot(actor)!;
    expect(data.body!.prims).toHaveLength(body.prims.length);
    expect(data.body!.clusters.filter(c=>c.alive).every(c=>c.limb!=='head')).toBe(true);
    expect(corpsePartition(body,true).clusters.filter(c=>c.alive).every(c=>c.limb==='head')).toBe(true);
    expect(data.look.goreStrength).toBe(0);
    expect(data.halfExtent!.every(v=>Number.isFinite(v)&&v>0)).toBe(true);
  });
  it('bakes a cut as its exposure chain of small craters, not as one bowl of the cut\'s half-length',()=>{
    const {body,actor}=setup();
    const primIdx=body.prims.findIndex(p=>!p.dead&&p.limb!=='head'&&p.op!=='sub');
    const cut:Wound={primIdx,local:[0,0,0],radius:.15,type:'pellet',ageSec:0,shape:'cut',cutDir:[0,1,0],carveN:[0,0,-1],carveDepth:.05,kerf:.01};
    const crater:Wound={primIdx,local:[0,0,0],radius:.06,type:'pellet',ageSec:0,carveN:[0,0,-1],carveDepth:.03};
    (actor as any).wounds=()=>[cut,crater];
    const torn=soldierCorpseSnapshot(actor)!.torn;
    const chain=cutExposureSpheres(body.prims,cut,0);
    expect(torn).toHaveLength(chain.length+1);
    expect(torn.filter(t=>t.radius===cut.radius)).toHaveLength(0);   // no bowl at the cut's half-length
    expect(torn.some(t=>t.radius===crater.radius)).toBe(true);       // a crater is baked as before
    chain.forEach((s,i)=>{ expect(torn[i]!.at).toEqual(s.pos); expect(torn[i]!.radius).toBe(s.radius); expect(torn[i]!.normal).toBeUndefined(); });
  });
  it('waits for a quiet interval, freezes once, swaps to a mesh, and restores on damage',()=>{
    const {actor,worker,manager,scene,damage}=setup();
    manager.update([actor],1);expect(worker.postMessage).not.toHaveBeenCalled();
    manager.update([actor],.6);expect(actor.pauseForBake).toHaveBeenLastCalledWith(true);
    worker.onmessage({data:{id:1,result}});manager.update([actor],0);
    expect(manager.stats().baked).toEqual([1]);expect(scene.children).toHaveLength(1);
    // Run 5b: the refine twin is hidden with the other twins while the bake stands in
    // (this body's head is gone in the fixture, so hasHead is false) and restored with them.
    expect(actor.view.refineObject!.visible).toBe(actor.view.object.visible);
    expect(actor.view.update).toHaveBeenLastCalledWith(expect.objectContaining({clusters:expect.arrayContaining([expect.objectContaining({limb:'torso',alive:false})])}),actor.body);
    damage();manager.update([actor],0);
    expect(scene.children).toHaveLength(0);expect(actor.pauseForBake).toHaveBeenLastCalledWith(false);
    expect(actor.view.refineObject!.visible).toBe(true);
    expect(actor.view.update).toHaveBeenLastCalledWith(actor.posed(),actor.body);
  });
  it('never bakes a body in an SD skin: the mesh would drop its painted skin',()=>{
    const {actor,worker,manager}=setup();
    levelSkinLayers.set(actor,0);
    manager.update([actor],5);
    expect(worker.postMessage).not.toHaveBeenCalled();
    expect(actor.pauseForBake).not.toHaveBeenCalled();
  });
  it('rejects an in-flight result after damage and cleans up on actor removal',()=>{
    const {actor,worker,manager,scene,damage}=setup();
    manager.update([actor],2);const reply=worker.onmessage;
    damage();manager.update([actor],0);reply({data:{id:1,result}});manager.update([actor],0);
    expect(scene.children).toHaveLength(0);expect(manager.stats().pending).toBeNull();
    manager.update([actor],2);manager.update([],0);
    expect(actor.pauseForBake).toHaveBeenLastCalledWith(false);expect(manager.stats().pending).toBeNull();
  });
  it('routes late corpse meshes through their registered group and removes them on restore/dispose',()=>{
    const scene = new THREE.Scene();
    const group = new THREE.Group();
    scene.add(group);
    const router = createGameDeferredScene(scene);
    router.register(group, 'mesh', 'level-only');
    const bakedMaterial = createBakedChunkMaterial({ output: 'surface', shadowReceiver: 'level-only' });
    const { actor, worker, manager, damage } = setup(group, bakedMaterial.material);
    const bake = () => {
      manager.update([actor], 2);
      worker.onmessage({ data: { id: 1, result } });
      manager.update([actor], 0);
      router.sync();
      const mesh = group.children[0] as THREE.Mesh;
      expect(mesh.material).toBe(bakedMaterial.material);
      expect(router.routeOf(mesh)).toBe('mesh');
      expect(router.receiverOf(mesh)).toBe('level-only');
      return mesh;
    };
    const first = bake();
    damage(); manager.update([actor], 0); router.sync();
    expect(group.children).toHaveLength(0);
    expect(router.routeOf(first)).toBeNull();
    const second = bake();
    manager.dispose(); router.sync();
    expect(group.children).toHaveLength(0);
    expect(router.routeOf(second)).toBeNull();
    router.dispose(); bakedMaterial.dispose();
  });
  it('falls back to live SDF on worker failure or disabling the feature',()=>{
    const {actor,worker,manager}=setup();manager.update([actor],2);
    worker.onmessage({data:{id:1,error:'extraction failed'}});manager.update([actor],0);
    expect(actor.pauseForBake).toHaveBeenLastCalledWith(false);expect(manager.stats().error).toBe('extraction failed');
    manager.setEnabled(false);expect(manager.stats().baked).toEqual([]);
  });
});
