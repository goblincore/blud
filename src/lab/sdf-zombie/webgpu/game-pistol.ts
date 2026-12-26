// src/lab/sdf-zombie/webgpu/game-pistol.ts
//
// Starting pistol playtest, from recorded trigger edges to the viewmodel and single-round wound path.
import * as T from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { GameContext } from './game-context';
import type { GoblinArms } from './game-arms';
import type { Vec3 } from '../types';
import { loopBlocksInput, updateStatus } from './game-loop';
import { updateHud } from './game-hud';
import { slotLowerAmount, slotReady } from './game-weapon-slots';
import { bindPumpWrist } from './game-wrist';
import { createViewmodelLights } from './viewmodel-lights';
import { viewmodelFovScale, VIEWMODEL_REFERENCE_FOV_DEG } from './game-viewmodel';
import { launchSingleRound } from './game-weapon-rig';
import { triggerMuzzleFlash } from './game-muzzle-flash';
import { PLAYER_GRAPESHOT } from './game-weapon';
import { PISTOL_IGNITION, freshPistol, pressPistol, reloadPistol, stepPistol, pistolMotion } from './pistol-cycle';
import { pistolModel } from './pistol-model';

export type Pistol = Awaited<ReturnType<typeof createPistol>>;
const ROUND = { speed: PLAYER_GRAPESHOT.speed, gravity: PLAYER_GRAPESHOT.gravity, spreadRad: 0.003 };

export async function createPistol(ctx: GameContext, arms: GoblinArms, env: T.Texture) {
  const [{ gun, barrel, trigger, slide, magazine, muzzle, brass }, { scene: triggerHand }] = await Promise.all(
    [pistolModel(env), new GLTFLoader().loadAsync('/assets/lab/pistol-hand.glb')],
  );
  const rig = new T.Group(),
    right = arms.right.clone(),
    left = arms.left.clone();
  const grip = new T.Group(),
    palm = new T.Group();
  rig.name = 'pistol';
  rig.visible = false;
  const scale = viewmodelFovScale(VIEWMODEL_REFERENCE_FOV_DEG, 52);
  rig.scale.set(scale, scale, 1);
  gun.add(grip, palm);
  rig.add(gun, left, right, brass);
  const standard = right.getObjectByName('hand_R')!;
  standard.visible = false;
  const claw = standard.children.find((o) => o instanceof T.Mesh && o.material.name === 'Claw') as T.Mesh;
  const pulls: number[][] = [];
  triggerHand.traverse((o) => {
    if (o instanceof T.Mesh) {
      o.material = o.material.name === 'Claw' ? claw.material : arms.skin;
      pulls.push(o.morphTargetInfluences!);
    }
  });
  grip.add(triggerHand);
  grip.quaternion.set(0.5, 0.5, 0.5, 0.5);
  grip.rotateOnWorldAxis(new T.Vector3(1, 0, 0), -0.19);
  grip.position
    .set(0, -0.089, 0.014)
    .sub(right.getObjectByName('Grip_R')!.position.clone().applyQuaternion(grip.quaternion));
  const poseRight = bindPumpWrist(right, 'R', new T.Vector3(0.25, -0.32, 0.06), new T.Vector3(1.35, -0.68, 0));
  left.getObjectByName('hand_L')!.visible = false;
  const fingers = left.getObjectByName('handgrip_L')!;
  fingers.visible = true;
  // Keep the enlarged support fist centred on the magazine and solve
  // its wrist from the same scaled pose.
  palm.scale.setScalar(1.19);
  const palmHeel = left.getObjectByName('Wrist_L')!.position.clone().multiply(palm.scale);
  palm.add(fingers);
  // The same fist cups the trigger hand, then swings down to the magazine.
  const hold = new T.Quaternion(0.5, -0.5, -0.5, 0.5);
  hold.premultiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), -0.19));
  const yaw = new T.Vector3(0, 1, 0);
  const palmOffset = left.getObjectByName('GripBar_L')!.position.clone().multiply(palm.scale);
  const offset = new T.Vector3();
  const support = new T.Vector3(-0.02, -0.083, 0.012);
  const poseLeft = bindPumpWrist(left, 'L', new T.Vector3(-0.24, -0.35, 0.05), new T.Vector3(-0.24, -1, 0));
  const lights = createViewmodelLights(ctx, { name: 'pistol-fill', fillScale: 0.016 });
  lights.ownLights(rig);
  ctx.weapon.aimRig!.add(rig);
  ctx.boot.deferredApi?.router.register(rig, 'mesh', 'level-only');
  let s = freshPistol();
  let pendingKick = false;
  const world = new T.Vector3(),
    exit = new T.Vector3();
  const equipped = () =>
    ctx.weapon.slotState.live === 'pistol' &&
    slotReady(ctx.weapon.slotState) &&
    !loopBlocksInput(ctx) &&
    !ctx.world.sequence?.started;
  function muzzlePosition(): Vec3 {
    muzzle.getWorldPosition(world);
    return [world.x, world.y, world.z];
  }
  function publish() {
    updateStatus(ctx);
    updateHud(ctx);
  }
  function pose(previousAge: number) {
    const { kick, settle, lift, reach, swap, seat, slide: travel } = pistolMotion(s, previousAge === 0);
    const variation = Math.sin(s.shots * 2.31);
    rig.position.y = -0.55 * slotLowerAmount(ctx.weapon.slotState, 'pistol');
    // Carry close to the eye. Extend for the reload so the magazine
    // and both hands still fit, without changing the shared lens.
    gun.position.set(
      0.097 * lift - 0.013 * swap,
      -0.032 + 0.013 * kick + 0.079 * lift - 0.014 * swap + 0.013 * seat,
      -0.319 + 0.029 * kick - 0.103 * lift,
    );
    // Square the two-handed hold to the reticle. Only the magazine swap
    // brings the gun over to the firing side and rolls the grip out.
    gun.rotation.set(
      0.026 + 0.222 * kick - 0.028 * settle + 0.179 * lift + 0.06 * seat,
      0.925 * lift + 0.061 * swap + 0.02 * variation * kick,
      -0.265 * lift + 0.09 * swap - 0.05 * kick,
      'YXZ',
    );
    const squeeze = 1 - T.MathUtils.smoothstep(s.age, 0.093, 0.28);
    for (const weights of pulls) weights[0] = squeeze;
    trigger.rotation.x = -0.27 * squeeze;
    slide.position.z = 0.088 * travel;
    barrel.position.z = 0.009 * travel;
    magazine.rotation.x = -0.19;
    const pull = 0.135 + 0.327 * swap;
    magazine.position.set(0, -0.036 - pull * Math.cos(0.19), pull * Math.sin(0.19));
    // Route the knuckles around the outside of the firing hand on both
    // legs of the swap. Once seated, follow the well and magazine exactly.
    const arc = 4 * reach * (1 - reach);
    palm.quaternion.setFromAxisAngle(yaw, -0.44 - 0.39 * reach - 0.31 * arc).multiply(hold);
    palm.position.copy(magazine.position);
    palm.position.x -= 0.02;
    palm.position.y -= 0.026;
    palm.position.lerp(support, 1 - reach);
    palm.position.x -= 0.09 * arc;
    palm.position.y -= 0.055 * arc;
    palm.position.sub(offset.copy(palmOffset).applyQuaternion(palm.quaternion));
    gun.updateMatrix();
    poseRight(grip, gun);
    poseLeft(palm, gun, palmHeel);
    const t = s.age - 0.072;
    brass.visible = t >= 0 && t < 0.22;
    if (brass.visible) {
      if (previousAge < 0.072) exit.set(0.014, 0.023, slide.position.z - 0.083).applyMatrix4(gun.matrix);
      brass.position.set((0.86 + 0.16 * variation) * t, 1.51 * t - 4.9 * t * t, 0.19 * t).add(exit);
      brass.rotation.set(24 * t, variation + 32 * t, -17 * t);
    }
  }
  return {
    muzzleNode: muzzle,
    muzzle: muzzlePosition,
    refreshLights: lights.relist,
    syncFill: lights.syncFill,
    state: () => s as Readonly<typeof s>,
    reload() {
      if (!equipped()) return;
      s = reloadPistol(s);
      publish();
    },
    fire() {
      if (!equipped()) return false;
      const before = s;
      s = pressPistol(s);
      if (s === before) return false;
      publish();
      if (s.shots === before.shots) return false;
      launchSingleRound(ctx, muzzlePosition(), ROUND);
      ctx.weapon.shotAlert = true;
      pendingKick = true;
      ctx.weapon.flashAge = 0;
      triggerMuzzleFlash(ctx, 1);
      return true;
    },
    tick(dt: number, reloadDt: number) {
      const live = ctx.weapon.slotState.live === 'pistol';
      const before = s;
      s = stepPistol(s, dt, reloadDt, live && slotReady(ctx.weapon.slotState));
      if (rig.visible !== live || !!s.reload !== !!before.reload) publish();
      rig.visible = live;
      if (live) {
        // The camera impulse follows ignition too. Apply it once, even
        // if time slows down or the very first frame runs long.
        if (pendingKick && before.age > 0 && s.age > PISTOL_IGNITION) {
          ctx.weapon.recoilPitch += 0.016;
          pendingKick = false;
        }
        pose(before.age);
      }
    },
  };
}
