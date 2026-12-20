// src/lab/sdf-zombie/webgpu/chainsaw/model.ts
//
// Build the fallback saw, load the authored model and drive the chain and its blood materials.

import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { GameContext } from '../game-context';
import { createViewmodelLights } from '../viewmodel-lights';
import { makeSawChainMotion } from './chain-motion';
import { createSawMaterials, makeChainTexture } from './materials';

const CHAINSAW_GLB = '/assets/lab/chainsaw.glb';

export const SAW_LOOK = {
  handScale: 1.13,
  /** The torch FILL's share of the torch on the saw and its hands (viewmodel-lights.ts; the axe's value). */
  flashFill: 0.018,
  /** Metres per link on the articulated chain (scripts/model_chainsaw.py). */
  chainPitch: (0.69 + Math.PI * 0.079) / 20,
  /** The stand-in's and the fallback's node positions, saw-local (three space: -z forward), as the model script lays them out. */
  gripTop: new THREE.Vector3(-0.018, 0.174, -0.148),
  barTip: new THREE.Vector3(0, -0.005, -0.67),
} as const;

export function createSawModel(ctx: GameContext) {
  const rig = new THREE.Group(); rig.name = 'chainsaw-rig';
  ctx.weapon.aimRig!.add(rig);
  const saw = new THREE.Group(); saw.name = 'chainsaw-saw';
  rig.add(saw);

  // The stub ctx (tests) has no renderer: no env, so no GLB and no hands; the primitive stays.
  let env: THREE.Texture | null = null;
  const renderer = ctx.boot.handle?.renderer;
  if (renderer) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    env = pmrem.fromScene(room, 0.04).texture;
    pmrem.dispose();
    room.dispose();
  }

  // THE STAND-IN: an engine box and a bar box, in the model's layout. Replaced when the GLB loads.
  const paint = new THREE.MeshStandardMaterial({ color: 0x29090a, roughness: 0.55, metalness: 0.1 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x333336, roughness: 0.38, metalness: 0.9, envMap: env, envMapIntensity: 0.8 });
  const engine = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.15, 0.20), paint);
  engine.position.set(0, 0.02, -0.17);
  const bar = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.075, 0.42), steel);
  bar.position.set(0, -0.005, -0.46);
  saw.add(bar, engine);

  const gripRear = new THREE.Object3D(); gripRear.name = 'saw-grip-rear';
  const gripTop = new THREE.Object3D(); gripTop.name = 'saw-grip-top'; gripTop.position.copy(SAW_LOOK.gripTop);
  const barTip = new THREE.Object3D(); barTip.name = 'saw-bar-tip'; barTip.position.copy(SAW_LOOK.barTip);
  gripTop.rotation.y = -0.66;
  saw.add(gripRear, gripTop, barTip);

  if (ctx.boot.deferredApi) ctx.boot.deferredApi.router.register(rig, 'mesh', 'level-only');
  const vlights = renderer ? createViewmodelLights(ctx, { name: 'saw-flash-fill', fillScale: SAW_LOOK.flashFill }) : null;
  vlights?.relist();
  vlights?.ownLights(rig);
  const hands = new Set<THREE.Object3D>();
  const materials = createSawMaterials(vlights, ctx.boot.deferredMode, hands);
  const { bloodify } = materials;
  bloodify(bar, 'box');                      // the stand-in's bar; its engine box stays clean

  const chainTex = makeChainTexture();
  let moveTeeth: ReturnType<typeof makeSawChainMotion> = null;
  let glb = false;
  if (env) {
    void (async () => {
      try {
        const gltf = await new GLTFLoader().loadAsync(CHAINSAW_GLB);
        const root = gltf.scene;
        root.updateMatrixWorld(true);
        const need = (n: string): THREE.Object3D => {
          const o = root.getObjectByName(n);
          if (!o) throw new Error(`chainsaw.glb is missing the ${n} node`);
          return o;
        };
        const sawNode = need('Saw'), chainNode = need('Chain');
        moveTeeth = makeSawChainMotion(chainNode);
        const local = (n: string) => sawNode.worldToLocal(need(n).getWorldPosition(new THREE.Vector3()));
        gripRear.position.copy(local('GripRear'));
        gripTop.position.copy(local('GripTop'));
        gripTop.quaternion.copy(need('GripTop').quaternion);
        barTip.position.copy(local('BarTip'));
        root.traverse((o) => {
          const m = (o as THREE.Mesh).material;
          for (const mat of Array.isArray(m) ? m : m ? [m] : []) {
            const std = mat as THREE.MeshStandardMaterial;
            if (std.isMeshStandardMaterial && std.metalness > 0.5) { std.envMap = env; std.envMapIntensity = std.name === 'SawMetal' ? 0.70 : 1.15; std.needsUpdate = true; }
          }
        });
        chainNode.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          const std = mesh.material as THREE.MeshStandardMaterial;
          // The articulated GLB carries its own peened drive plates and ground faces.
          // Keep scrolling the generated map on older cached ribbons.
          if (!moveTeeth || !std.map) std.map = chainTex;
          std.color.set(0xffffff);
          std.needsUpdate = true;
        });
        sawNode.removeFromParent(); sawNode.position.set(0, 0, 0); sawNode.quaternion.identity();
        saw.add(sawNode);
        engine.visible = bar.visible = false;
        vlights?.ownLights(saw);
        // The chain's loop in texture repeats: its UVs run 0..N round the loop (model_chainsaw.py), N whole.
        let chainLoop = 1;
        chainNode.traverse((o) => {
          const uvs = (o as THREE.Mesh).geometry?.getAttribute('uv');
          if (uvs) for (let i = 0; i < uvs.count; i++) chainLoop = Math.max(chainLoop, Math.round(uvs.getX(i)));
        });
        materials.setLoop(chainLoop);
        bloodify(chainNode, 'chain');
        bloodify(sawNode, 'saw');            // walks past the chain: it has its own already
        glb = true;
      } catch (e) {
        console.warn('[sdf-game] chainsaw.glb absent or unreadable: using the stand-in', e);
      }
    })();
  }

  return {
    rig, saw, gripRear, gripTop, barTip, env, hands, vlights,
    get loaded() { return glb; },
    get pitch() { return moveTeeth?.pitch ?? SAW_LOOK.chainPitch; },
    syncFill: materials.syncFill,
    updateChain(chainU: number, blood: number) {
      // The links carry the texture and blood with them. Only a cached ribbon asset
      // without a track needs to scroll those two maps over stationary geometry.
      if (moveTeeth) {
        if (rig.visible) moveTeeth.move(chainU);
        chainTex.offset.x = 0;
      } else {
        chainTex.offset.x = -(chainU % 1);
      }
      materials.sync(blood, moveTeeth ? null : chainU);
    },
    dispose() {
      chainTex.dispose();
      moveTeeth = null;
    },
  };
}
