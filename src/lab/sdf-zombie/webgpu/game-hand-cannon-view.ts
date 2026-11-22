// src/lab/sdf-zombie/webgpu/game-hand-cannon-view.ts
//
// Slot 9, the hand cannon: applies game-hand-cannon.ts timing to
// hand-cannon.glb's nodes (scripts/model_hand_cannon.py). Built on
// game-launcher-view.ts's skeleton — cloned goblin arms, live locators, a
// rig-space carried round and ejected case, the ragged flash sprite — with its
// own action: the support hand twists the screw breech, backs it out and swings
// it aside, and every accepted shot launches a slug.
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { GameContext } from './game-context';
import type { Vec3 } from '../types';
import { aimArm } from './game-arms';
import { SHOULDER_L_VIEW, SHOULDER_R_VIEW, BEND_L_VIEW, BEND_R_VIEW, aimDir, convergedDir } from './game-weapon-rig';
import { slotLowerAmount, slotReady } from './game-weapon-slots';
import { loopBlocksInput } from './game-loop';
import { flashPixels } from './flash-sprite';
import { spawnSlug } from './game-weapon';
import { eyeOf } from './game-player';
import {
  CANNON, makeCannonState, fireCannon, reloadCannon, stepCannon, cannonBeat, cannonReady,
  cannonBreech, cannonReloadPose, cannonRecoil, cannonSmooth, cannonCartridge, cannonSupportHand,
  type CannonV3,
} from './game-hand-cannon';

export interface HandCannonView {
  onMouseDown(button: number): boolean;
  consumeEdge(): void;
  tick(dt: number): void;
  updateRig(): void;
  fire(): boolean;
  reload(): boolean;
  debug(): Record<string, unknown>;
}

export async function createHandCannonView(ctx: GameContext): Promise<HandCannonView> {
  const gltf = await new GLTFLoader().loadAsync('/assets/lab/hand-cannon.glb');
  const rig = new THREE.Group(); rig.name = 'cannon-rig';
  const gun = new THREE.Group(); gun.name = 'hand-cannon'; gun.add(gltf.scene);
  rig.add(gun); ctx.weapon.aimRig!.add(rig);
  const need = (name: string): THREE.Object3D => {
    const node = gltf.scene.getObjectByName(name);
    if (!node) throw new Error(`[cannon] hand-cannon.glb missing ${name}`);
    return node;
  };
  const carrier = need('BreechCarrier'), plug = need('BreechPlug'), handle = need('Handle');
  const round = need('Round'), hammer = need('Hammer'), trigger = need('Trigger');
  const breech = need('Breech'), muzzle = need('Muzzle');
  const fore = need('Fore_Hand'), grip = need('Grip_Hand');
  const roundRestZ = round.position.z, carrierRestZ = carrier.position.z;
  const env = ctx.weapon.gunMaterials[0]?.envMap ?? null;
  gltf.scene.traverse(o => {
    const mat = (o as THREE.Mesh).material;
    for (const m of Array.isArray(mat) ? mat : mat ? [mat] : []) {
      const std = m as THREE.MeshStandardMaterial;
      if (std.isMeshStandardMaterial) { std.envMap = env; std.envMapIntensity = .85; std.needsUpdate = true; }
    }
  });
  if (!ctx.weapon.arms) throw new Error('[cannon] accepted goblin arms unavailable');
  const left = ctx.weapon.arms.left.clone(true), right = ctx.weapon.arms.right.clone(true);
  left.userData = {}; right.userData = {};
  left.name = 'cannon-hand-support'; right.name = 'cannon-hand-grip';
  rig.add(left, right);
  const fresh = round.clone(true), ejected = round.clone(true);
  fresh.name = 'cannon-carried-round'; ejected.name = 'cannon-ejected-case';
  rig.add(fresh, ejected);
  let state = makeCannonState();
  let pending = false;
  let lastShot: { origin: Vec3; dir: Vec3; aim: Vec3 } | null = null;
  const rest = new THREE.Vector3(0.030, -0.120, -0.30);
  const p = new THREE.Vector3(), b = new THREE.Vector3(), m = new THREE.Vector3(), mw = new THREE.Vector3();
  const out = new THREE.Vector3(), side = new THREE.Vector3();
  const handFore = new THREE.Vector3(), handGrip = new THREE.Vector3(), handHandle = new THREE.Vector3();
  const stage = new THREE.Vector3(), seat = new THREE.Vector3(), stagedRound = new THREE.Vector3();
  const q = new THREE.Quaternion(), parentQ = new THREE.Quaternion(), heldQ = new THREE.Quaternion();
  const shoulder = new THREE.Vector3(), hint = new THREE.Vector3(), rigInv = new THREE.Matrix4();
  const tuple = (v: THREE.Vector3): CannonV3 => [v.x, v.y, v.z];
  const locate = (node: THREE.Object3D, target: THREE.Vector3): THREE.Vector3 => rig.worldToLocal(node.getWorldPosition(target));
  const slugTip = (r: THREE.Object3D, spent: boolean) => {
    r.traverse(o => { if (o.name === 'projectile') o.visible = !spent; });
  };
  // Bigger flash than the launcher's: the cannon is loud. No light (pipeline re-key trap).
  const tex = new THREE.DataTexture(flashPixels(64, 91), 64, 64, THREE.RGBAFormat); tex.needsUpdate = true;
  const flashMat = new THREE.MeshBasicMaterial({ map: tex, color: 0xffd29b, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const flash = new THREE.Mesh(new THREE.PlaneGeometry(.24, .24), flashMat);
  flash.name = 'cannon-muzzle-flash'; flash.renderOrder = 999; rig.add(flash);
  if (ctx.boot.deferredApi) {
    for (const node of [gun, left, right, fresh, ejected]) ctx.boot.deferredApi.router.register(node, 'mesh', 'level-only');
  }

  function pose(): void {
    const t = state.reloadAge;
    const rp = cannonReloadPose(t), rc = cannonRecoil(state.fireAge), br = cannonBreech(t);
    gun.position.set(rest.x + rp.dx, rest.y + rp.dy + rc.dy, rest.z + rp.dz + rc.dz);
    gun.rotation.set(THREE.MathUtils.degToRad(2 + rp.pitch + rc.pitch), Math.PI + THREE.MathUtils.degToRad(rp.yaw),
      THREE.MathUtils.degToRad(-4 + rp.roll + rc.roll));
    // glTF axes (plan "Coordinate conventions"): rear along the bore is −Z; the hinge pin is Y; the bore is Z.
    carrier.position.z = carrierRestZ - br.withdraw * CANNON.withdrawM;
    carrier.rotation.y = -br.swing * CANNON.swingRad;
    plug.rotation.z = br.twist * CANNON.twistRad;
    hammer.rotation.x = state.spent ? .70 * (t === Infinity ? cannonSmooth(0, .03, state.fireAge) : 1 - cannonSmooth(CANNON.pushSec, CANNON.lockSec, t)) : 0;
    trigger.rotation.x = .22 * (1 - cannonSmooth(.08, .20, state.fireAge));
    round.position.z = roundRestZ;
    rig.updateMatrixWorld(true);
    locate(breech, b); locate(muzzle, m);
    out.copy(b).sub(m).normalize();
    side.set(1, 0, 0).applyQuaternion(gun.quaternion).normalize();
    locate(fore, handFore); handFore.y -= .016;
    locate(grip, handGrip); handGrip.y -= .014;
    locate(handle, handHandle); handHandle.y -= .012;
    stagedRound.copy(b).addScaledVector(out, CANNON.roundLengthM - CANNON.roundOriginM + CANNON.stageGapM);
    stage.copy(stagedRound).addScaledVector(side, .030); stage.y -= .022;
    seat.copy(b).addScaledVector(out, .015).addScaledVector(side, .030); seat.y -= .022;
    p.fromArray(cannonSupportHand(t, tuple(handFore), tuple(handHandle), tuple(stage), tuple(seat)));
    left.position.copy(p); right.position.copy(handGrip);
    rigInv.copy(rig.matrixWorld).invert();
    const aim = (arm: THREE.Group, sh: THREE.Vector3, bend: THREE.Vector3) => {
      shoulder.copy(sh); ctx.weapon.viewModelAnchor.localToWorld(shoulder); rig.worldToLocal(shoulder);
      hint.copy(bend).transformDirection(ctx.weapon.viewModelAnchor.matrixWorld).transformDirection(rigInv);
      aimArm(arm, shoulder, hint);
    };
    aim(left, SHOULDER_L_VIEW, BEND_L_VIEW); aim(right, SHOULDER_R_VIEW, BEND_R_VIEW);
    fresh.visible = false; ejected.visible = false;
    slugTip(round, state.spent);
    const c = cannonCartridge(t, state.spent);
    if (t !== Infinity) {
      round.visible = c.seated || c.insert !== null;
      if (t < CANNON.ejectSec) round.position.z = roundRestZ - c.extractM;
      else if (c.insert !== null) round.position.z = roundRestZ - (1 - c.insert) * (CANNON.roundLengthM + CANNON.stageGapM);
      if (t >= CANNON.stageSec) slugTip(round, false);
      round.getWorldQuaternion(q); rig.getWorldQuaternion(parentQ); q.premultiply(parentQ.invert());
      if (c.eject) {
        const length = state.spent ? CANNON.caseLengthM : CANNON.roundLengthM;
        ejected.visible = true; slugTip(ejected, state.spent);
        ejected.position.copy(b).addScaledVector(out, length - CANNON.roundOriginM + c.eject.out).addScaledVector(side, c.eject.side);
        ejected.position.y += c.eject.up;
        ejected.quaternion.setFromAxisAngle(side, c.eject.spin).multiply(q);
      }
      if (c.carry !== null) {
        fresh.visible = true; slugTip(fresh, false);
        fresh.position.copy(left.position).add(stagedRound).sub(stage);
        heldQ.setFromAxisAngle(side, -.65).multiply(q);
        fresh.quaternion.copy(heldQ).slerp(q, c.carry);
      }
    } else { round.visible = true; }
    flash.position.copy(m).addScaledVector(out, -.030);
    flash.visible = state.fireAge < .08;
    flashMat.opacity = flash.visible ? Math.exp(-40 * state.fireAge) : 0;
    flash.rotation.z = state.shots * 2.399;
  }
  function fire(): boolean {
    if (loopBlocksInput(ctx) || ctx.weapon.slotState.live !== 'cannon' || !slotReady(ctx.weapon.slotState)) return false;
    const next = fireCannon(state);
    if (next === state) return false;
    // The slug leaves from where the muzzle IS, before the recoil pose moves it.
    rig.updateMatrixWorld(true);
    muzzle.getWorldPosition(mw);
    const origin: Vec3 = [mw.x, mw.y, mw.z];
    const dir = convergedDir(ctx, origin), aimed = aimDir(ctx);
    ctx.weapon.pellets.push(spawnSlug(origin, dir, { eye: eyeOf(ctx.player.player), dir: aimed }));
    lastShot = { origin, dir, aim: aimed };
    state = next;
    ctx.weapon.recoilPitch += 0.040;
    ctx.weapon.shotAlert = true;
    ctx.telemetry.telemetry.event('cannon-shot', { shots: state.shots });
    pose();
    return true;
  }
  function reload(): boolean {
    if (loopBlocksInput(ctx) || ctx.weapon.slotState.live !== 'cannon' || !slotReady(ctx.weapon.slotState)) return false;
    const next = reloadCannon(state);
    if (next === state) return false;
    state = next; pose(); return true;
  }
  function updateRig(): void {
    const lower = slotLowerAmount(ctx.weapon.slotState, 'cannon');
    rig.position.set(0, -.42 * lower, .06 * lower);
    rig.rotation.set(THREE.MathUtils.degToRad(38) * lower, 0, 0);
    rig.visible = lower < .999;
    if (rig.visible) pose();
  }
  updateRig();
  return {
    onMouseDown(button) {
      if (ctx.weapon.slotState.live !== 'cannon') return false;
      if (button === 0) pending = true;
      return true;
    },
    consumeEdge() { if (pending) { pending = false; fire(); } },
    tick(dt) { state = stepCannon(state, dt * ctx.weapon.reloadSpeed); },
    updateRig, fire, reload,
    debug: () => ({ ...state, timing: { ...CANNON }, ready: cannonReady(state), beat: cannonBeat(state),
      breech: cannonBreech(state.reloadAge), carrierYawRad: carrier.rotation.y, plugTwistRad: plug.rotation.z,
      carrierBackM: carrierRestZ - carrier.position.z, visible: rig.visible, flash: flash.visible,
      carriedRound: fresh.visible, ejectedCase: ejected.visible, lastShot,
      left: left.position.toArray(), handle: handHandle.toArray(), handleDistanceM: left.position.distanceTo(handHandle),
      fore: handFore.toArray(), foreDistanceM: left.position.distanceTo(handFore), right: right.position.toArray() }),
  };
}
