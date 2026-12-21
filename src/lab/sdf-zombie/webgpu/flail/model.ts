// src/lab/sdf-zombie/webgpu/flail/model.ts
//
// Build the primitive flail, replace it with loaded meshes, and seat the hand on the lit haft.

import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { GameContext } from '../game-context';
import { BEND_R_VIEW } from '../game-weapon-rig';
import { GOBLIN_ARM_GLB, aimArm, loadGoblinArms, seatOnBar } from '../game-arms';
import { createViewmodelLights } from '../viewmodel-lights';
import { FLAIL_LOOK, FLAIL_BLOOD_LOOK, MAX_LINKS } from './tuning';
import { createBloodMaterial } from './blood-material';

const FLAIL_GLB = '/assets/lab/flail.glb';

export function createFlailModel(ctx: GameContext) {
  const rig = new THREE.Group();
  rig.name = 'flail-rig';
  ctx.weapon.aimRig!.add(rig);
  const haft = new THREE.Group();
  haft.name = 'flail-haft';
  rig.add(haft);
  const ball = new THREE.Group();
  ball.name = 'flail-ball';
  rig.add(ball);
  const anchorLocal = new THREE.Vector3(0, FLAIL_LOOK.primAnchorY, 0);

  const pmrem = new THREE.PMREMGenerator(ctx.boot.handle.renderer);
  const room = new RoomEnvironment();
  const env = pmrem.fromScene(room, 0.04).texture;
  pmrem.dispose();
  room.dispose();
  const wood = new THREE.MeshStandardMaterial({ color: 0x4a2f1a, roughness: 0.8 });
  const iron = new THREE.MeshStandardMaterial({ color: 0x2c2b2a, metalness: 0.85, roughness: 0.5, envMap: env, envMapIntensity: 0.8 });

  // ---- OWN LIGHT LIST (ported from the censer, commit 8c24de2a; viewmodel-lights.ts) -------------
  // The flail's materials light from a list that mirrors the scene's lights but swaps the torch for a dim FILL
  // (FLAIL_LOOK.flashFill of its intensity): the torch rendered the brown haft white. Re-listed on events via
  // refreshLights() (game-main adds the muzzle flash with the gun). Forward route only.
  const vlights = createViewmodelLights(ctx, { name: 'flail-flash-fill', fillScale: FLAIL_LOOK.flashFill });
  const { bloodify, bloodU, sheenU } = createBloodMaterial(ctx, vlights);
  const relist = vlights.relist, ownLights = vlights.ownLights;
  function syncFill(): void {
    if (ctx.boot.deferredMode) return;
    sheenU.value = vlights.syncFill() ? 1 : FLAIL_BLOOD_LOOK.glintDark;   // the torch is off in this rig (outdoor)
  }

  /** The goblin hand (loaded async, parented under the haft). */
  let hand: THREE.Group | null = null;
  // PRIMITIVES FIRST, GLB OVER THEM (the flare's rule).
  const haftPrim = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.018, 0.42, 12), wood);
  haftPrim.position.y = 0.09;
  haft.add(haftPrim);
  const ballPrim = new THREE.Mesh(new THREE.IcosahedronGeometry(0.06, 1), iron);
  ball.add(ballPrim);

  /** The ball's blur probe radius (the primitive's; the GLB's bounds replace it). */
  let ballRadius = 0.06;
  /** The GLB has loaded or failed: the blur warm waits for the final meshes and materials. */
  let glbSettled = false;
  const linkGeo = new THREE.TorusGeometry(0.007, 0.002, 5, 8);
  const chain = new THREE.InstancedMesh<THREE.BufferGeometry, THREE.Material | THREE.Material[]>(linkGeo, iron, MAX_LINKS);
  chain.name = 'flail-chain';
  chain.frustumCulled = false;
  chain.count = 0;
  rig.add(chain);
  relist();
  ownLights(rig);
  bloodify(haft, 'haft', hand); bloodify(ball, 'ball', hand); bloodify(chain, 'chain', hand);
  if (ctx.boot.deferredApi) ctx.boot.deferredApi.router.register(rig, 'mesh', 'level-only');

  void (async () => {
    try {
      const gltf = await new GLTFLoader().loadAsync(FLAIL_GLB);
      const root = gltf.scene;
      root.updateMatrixWorld(true);
      const need = (n: string): THREE.Object3D => {
        const o = root.getObjectByName(n);
        if (!o) throw new Error(`flail.glb is missing the ${n} node`);
        return o;
      };
      const haftNode = need('Haft'), anchorNode = need('ChainAnchor'), ballNode = need('Ball'), linkNode = need('ChainLink');
      root.traverse((o) => {
        const m = (o as THREE.Mesh).material;
        for (const mat of Array.isArray(m) ? m : m ? [m] : []) {
          const std = mat as THREE.MeshStandardMaterial;
          if (std.isMeshStandardMaterial && std.metalness > 0.5) { std.envMap = env; std.envMapIntensity = 0.8; std.needsUpdate = true; }
        }
      });
      haftNode.removeFromParent(); haftNode.position.set(0, 0, 0); haftNode.quaternion.identity();
      haft.add(haftNode); haftPrim.visible = false;
      haft.updateMatrixWorld(true);
      anchorLocal.copy(haft.worldToLocal(anchorNode.getWorldPosition(new THREE.Vector3())));
      ballNode.removeFromParent(); ballNode.position.set(0, 0, 0); ballNode.quaternion.identity();
      ballNode.updateMatrixWorld(true);
      {
        // The blur's probe radius: the ball's largest half-extent, spikes included.
        const size = new THREE.Box3().setFromObject(ballNode).getSize(new THREE.Vector3());
        const r = Math.max(size.x, size.y, size.z) / 2;
        if (Number.isFinite(r) && r > 0.01) ballRadius = r;
      }
      ball.add(ballNode); ballPrim.visible = false;
      const found: THREE.Mesh[] = [];
      linkNode.traverse((o) => { if ((o as THREE.Mesh).isMesh) found.push(o as THREE.Mesh); });
      if (found[0]) { chain.geometry = found[0].geometry; chain.material = found[0].material; linkGeo.dispose(); }
      ownLights(haft); ownLights(ball); ownLights(chain);
      bloodify(haft, 'haft', hand); bloodify(ball, 'ball', hand); bloodify(chain, 'chain', hand);
    } catch (e) {
      console.warn('[sdf-game] flail.glb absent or unreadable — using the primitive flail', e);
    } finally {
      glbSettled = true;
    }
  })();

  void loadGoblinArms(GOBLIN_ARM_GLB, { env, envMapIntensity: 1.1 }).then((arms) => {
    hand = arms.right;
    hand.name = 'flail-hand';
    hand.scale.setScalar(FLAIL_LOOK.handScale);
    ownLights(hand);
    haft.add(hand);
  }).catch((e) => console.warn('[sdf-game] flail hand: goblin-arm.glb failed', e));
  const _sh = new THREE.Vector3(), _bend = new THREE.Vector3(), _shHand = new THREE.Vector3();
  const HAFT_GRIP = new THREE.Vector3(0, 0, 0), HAFT_UP = new THREE.Vector3(0, 1, 0);
  function aimHand(): void {
    if (!hand) return;
    const view = ctx.weapon.viewModelAnchor;
    // The view anchor is an ancestor of the haft: refreshing the haft's
    // ancestor chain refreshes it too, without re-walking the whole subtree.
    haft.updateWorldMatrix(true, false);
    view.localToWorld(_sh.copy(FLAIL_LOOK.handShoulder));
    view.localToWorld(_bend.copy(FLAIL_LOOK.handShoulder).add(BEND_R_VIEW));
    haft.worldToLocal(_sh); haft.worldToLocal(_bend);
    _bend.sub(_sh).normalize();
    // aimArm solves with the arm's UNSCALED bone lengths (FORE_LEN_M/UPPER_LEN_M)
    // in the haft's space, but the arm is drawn at handScale: solve against the
    // shoulder's offset from the hand divided by handScale, so the drawn (scaled)
    // upper arm ends AT the shoulder instead of ~20% short of it.
    // SEATED ON THE HAFT (seatOnBar): the fist's curl round the haft at its grip (the haft's origin, the haft along
    // its +Y), the thumb toward the head -- not the hand's centre on the haft, which ran it through the palm.
    const h = hand;
    seatOnBar(h, HAFT_GRIP, HAFT_UP, 1, (dorsal) => {
      _shHand.copy(_sh).sub(h.position).divideScalar(FLAIL_LOOK.handScale).add(h.position);
      aimArm(h, _shHand, _bend, null, dorsal);
    });
  }

  return {
    rig, haft, ball, chain, anchorLocal, aimHand, relist, syncFill, bloodU,
    get ballRadius() { return ballRadius; },
    get glbSettled() { return glbSettled; },
  };
}

export type FlailModel = ReturnType<typeof createFlailModel>;
