// src/lab/sdf-zombie/webgpu/game-pump.ts
//
// Slot 0 pump shotgun, including goblin arm poses and the shared shell reserve.

import * as T from 'three/webgpu';
import type { GameContext } from './game-context';
import { aimArm, type GoblinArms } from './game-arms';
import { loopBlocksInput, ownsSlot, updateStatus } from './game-loop';
import { updateHud } from './game-hud';
import { slotLowerAmount, slotReady } from './game-weapon-slots';
import { freshPump, pumpMotion, reloadPump, stepPump, triggerPump } from './pump-cycle';
import { createViewmodelLights } from './viewmodel-lights';
import { viewmodelFovScale, VIEWMODEL_REFERENCE_FOV_DEG } from './game-viewmodel';
import { pumpHand } from './pump-hand';
import { pumpModel, pumpStyle } from './pump-model';
import type { Vec3 } from '../types';

export type Pump = Awaited<ReturnType<typeof createPump>>;

export async function createPump(ctx: GameContext, arms: GoblinArms, env: T.Texture) {
  const { rig, gun, slide, bolt, muzzle, shells, setLoaded, heart } = await pumpModel(env, pumpStyle(location.search));
  const left = arms.left.clone(),
    right = arms.right.clone();
  const support = await pumpHand(left, gun, arms.skin);
  const round = shells[0]!,
    spent = shells[1]!;
  rig.add(left, right);
  // Author the pump at 48° on the common 60° lens. Leave depth and
  // the global FOV slider alone, including during dynamic transitions.
  const framing = viewmodelFovScale(VIEWMODEL_REFERENCE_FOV_DEG, 48);
  rig.scale.set(framing, framing, 1);
  rig.visible = false;
  ctx.weapon.aimRig!.add(rig);
  ctx.boot.deferredApi?.router.register(rig, 'mesh', 'level-only');
  const lights = createViewmodelLights(ctx, { name: 'pump-fill', fillScale: 0.018 });
  lights.ownLights(rig);
  const shoulderR = new T.Vector3(0.26, -0.3, 0.06);
  const bendR = new T.Vector3(1, -0.4, 0);
  const world = new T.Vector3(),
    dorsal = new T.Vector3();
  const fist = right.getObjectByName('hand_R')!;
  const rear = new T.Group();
  // The fist's local X is the grip axis and +Y points back to the wrist.
  rear.quaternion.set(0.5, 0.5, 0.5, 0.5);
  rear.position
    .set(0, -0.089, 0.026)
    .sub(right.getObjectByName('Grip_R')!.position.clone().applyQuaternion(rear.quaternion));
  rear.add(fist);
  gun.add(rear);
  const wrist = right.getObjectByName('Wrist_R')!;
  const contact = wrist.position.clone().applyQuaternion(rear.quaternion).add(rear.position);
  let s = freshPump();
  const equipped = () =>
    ctx.weapon.slotState.live === 'pump' &&
    slotReady(ctx.weapon.slotState) &&
    ownsSlot(ctx, 'pump') &&
    !loopBlocksInput(ctx);
  const reserve = () => (ctx.world.loop?.finite ? ctx.world.loop.inventory.shellsReserve : Infinity);

  function pose(lower: number) {
    const motion = pumpMotion(s);
    const { kick, rack, roll, reach, eject } = motion;
    const tilt = s.take - 1;
    rig.position.y = -0.54 * lower;
    gun.position.set(
      0.131 - 0.017 * roll + 0.012 * reach,
      -0.081 + 0.029 * roll + 0.016 * kick - 0.009 * rack,
      -0.288 + 0.058 * kick - 0.066 * roll,
    );
    gun.rotation.set(
      0.052 + 0.205 * kick + 0.31 * roll + 0.082 * reach - (0.028 + tilt * 0.008) * rack,
      0.111 + 0.205 * roll + 0.064 * reach + tilt * 0.037 * kick,
      -0.081 - 1.66 * roll + tilt * 0.026 * rack + tilt * 0.092 * kick,
      'YXZ',
    );
    slide.position.z = rack * 0.101;
    bolt.position.z = rack * 0.086;
    setLoaded(s.loaded);
    gun.updateMatrix();
    right.position.copy(contact).applyMatrix4(gun.matrix);
    dorsal.set(1, 0, 0).applyQuaternion(gun.quaternion);
    aimArm(right, shoulderR, bendR, null, dorsal);
    right.position.sub(world.copy(wrist.position).applyQuaternion(right.quaternion));
    round.visible = motion.carrying;
    round.position.copy(support(motion, slide.position.z));

    // Extract inside the opening as the bolt travels. Clear the right
    // rail before tumbling the case, with the reference's upward throw.
    spent.visible = eject >= -0.28 && eject < 0.43;
    const flight = Math.max(0, eject);
    const spin = Math.max(0, flight - 0.026);
    spent.position.set(
      0.005 + 1.21 * flight,
      0.01 + 1.12 * flight - 4.9 * flight * flight,
      -0.079 + 0.086 * (eject < 0 ? rack - 1 : 0) + 0.37 * flight,
    );
    spent.rotation.set(15 * spin, -19 * spin, 4 * spin);
  }

  return {
    refreshLights: lights.relist,
    syncFill: lights.syncFill,
    state: () => s as Readonly<typeof s>,
    muzzleNode: muzzle,
    muzzle(): Vec3 {
      muzzle.getWorldPosition(world);
      return [world.x, world.y, world.z];
    },
    reload() {
      if (equipped()) s = reloadPump(s, reserve());
    },
    fire() {
      if (!equipped()) return false;
      const loaded = s.loaded;
      s = triggerPump(s, reserve());
      if (s.loaded === loaded) return false;
      heart?.fire();
      updateStatus(ctx);
      updateHud(ctx);
      return true;
    },
    tick(fireDt: number, reloadDt: number) {
      const before = s;
      s = stepPump(s, s.phase === 'shot' ? fireDt : reloadDt, reserve(), equipped());
      const rt = ctx.world.loop;
      if (rt?.finite && s.loaded > before.loaded) {
        rt.inventory = { ...rt.inventory, shellsReserve: rt.inventory.shellsReserve - (s.loaded - before.loaded) };
      }
      const live = ctx.weapon.slotState.live === 'pump';
      if (rig.visible !== live || before.loaded !== s.loaded || before.phase !== s.phase) {
        updateStatus(ctx);
        updateHud(ctx);
      }
      rig.visible = live;
      heart?.tick(fireDt, live);
      if (live) pose(slotLowerAmount(ctx.weapon.slotState, 'pump'));
    },
  };
}
