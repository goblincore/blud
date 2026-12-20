// src/lab/sdf-zombie/webgpu/chainsaw/rig.ts
//
// Pose the saw and hands on the aim rig, including blade roll and the shoulder targets for arm IK.

import * as THREE from 'three/webgpu';
import type { Vec3 } from '../../types';
import { GOBLIN_ARM_GLB, loadGoblinArms } from '../game-arms';
import type { GameContext } from '../game-context';
import { SHOULDER_L_VIEW, SHOULDER_R_VIEW } from '../game-weapon-rig';
import { slotLowerAmount } from '../game-weapon-slots';
import { bladeRollForWorldPlane, stepSawRoll } from './angle';
import type { ChainsawDebug } from './contract';
import type { BoneResponse } from './drift';
import { bindSawGrip } from './grip';
import { createSawModel, SAW_LOOK } from './model';
import { SAW_POSE, sawPose, type SawState } from './pose';

export function createSawRig(ctx: GameContext) {
  const model = createSawModel(ctx);
  const { saw, rig, gripRear, gripTop, barTip, env, vlights, hands } = model;
  // Right fist on the rear grip, left on the swept top bail.
  let frontGrip: ReturnType<typeof bindSawGrip> | undefined, rearGrip: typeof frontGrip;
  if (env) {
    void loadGoblinArms(GOBLIN_ARM_GLB, { env, envMapIntensity: 1.1 }).then((arms) => {
      const right = arms.right; right.name = 'saw-hand-rear';
      const left = arms.left; left.name = 'saw-hand-top';
      // The default left hand is a flat cradle for the shotgun fore-end. Use the
      // closed fist and its own curl centre for the saw's narrow top handle.
      const barHand = left.getObjectByName('handgrip_L');
      const barGrip = left.getObjectByName('GripBar_L');
      if (barHand && barGrip) {
        arms.foreFist.visible = false;
        barHand.visible = true;
        left.userData['gripNode'] = barGrip;
      } else {
        console.warn('[sdf-game] chainsaw: narrow-bar hand pose missing');
      }
      for (const h of [right, left]) { h.scale.setScalar(SAW_LOOK.handScale); vlights?.ownLights(h); saw.add(h); hands.add(h); }
      frontGrip = bindSawGrip(left, 'L');
      rearGrip = bindSawGrip(right, 'R');
    }).catch((e) => console.warn('[sdf-game] chainsaw hands: goblin-arm.glb failed', e));
  }
  const shoulder = new THREE.Vector3();
  function shoulderInSaw(at: THREE.Vector3): THREE.Vector3 {
    return saw.worldToLocal(ctx.weapon.viewModelAnchor.localToWorld(shoulder.copy(at)));
  }
  const bladeAxis = new THREE.Vector3(), bladeFace = new THREE.Vector3();
  const bladeLocalAxis = new THREE.Vector3(0, 0, -1);
  let roll = { angle: SAW_POSE.rest.rot[2], goal: SAW_POSE.rest.rot[2] };

  return {
    get pitch() { return model.pitch; },
    update(state: SawState, bone: BoneResponse, normal: Vec3, held: boolean, poseDt: number, chainU: number, blood: number) {
      const lower = slotLowerAmount(ctx.weapon.slotState, 'chainsaw');
      rig.position.set(0, -0.42 * lower, 0.06 * lower);
      rig.rotation.set(THREE.MathUtils.degToRad(38) * lower, 0, 0);
      rig.visible = lower < 0.999 && !ctx.world.sequence?.started;
      const p = sawPose(state, bone);
      // Raise the rear hand as the front one rolls below the motor. Pivot close to the
      // nose so the tooth contact stays put. Use the last lean to avoid an aim feedback loop.
      const lift = 0.115 * THREE.MathUtils.smoothstep(roll.angle, 1.02, 2.34);
      saw.position.set(p.grip[0], p.grip[1] + lift, p.grip[2]);
      saw.rotation.set(p.rot[0] - lift * 1.53, p.rot[1], p.rot[2], 'XYZ');
      // The authored bar converges toward the aim but isn't quite parallel to it. The helper projects onto that
      // bar and pulls the normal through the parent's non-uniform FOV scale before choosing the blade's roll.
      saw.updateWorldMatrix(true, false);
      bladeAxis.copy(bladeLocalAxis).applyQuaternion(saw.quaternion);
      bladeFace.set(1, 0, 0).applyQuaternion(saw.quaternion);
      const angle = bladeRollForWorldPlane(bladeFace.toArray() as Vec3, bladeAxis.toArray() as Vec3,
        normal, saw.parent!.matrixWorld.elements);
      // The projection uses the negative bar axis. Convert back to XYZ Euler
      // roll once, on the shared parent of the guide, engine and both hands.
      const target = angle === null ? null : p.rot[2] - angle;
      roll = stepSawRoll(roll, target, SAW_POSE.rest.rot[2], state.rev, held, poseDt);
      saw.rotation.z = roll.angle;
      model.updateChain(chainU, blood);
      if (!rig.visible) return;   // a hidden saw skips the arm IK
      rearGrip?.(gripRear.position, shoulderInSaw(SHOULDER_R_VIEW), gripRear.quaternion);
      frontGrip?.(gripTop.position, shoulderInSaw(SHOULDER_L_VIEW), gripTop.quaternion);
    },
    syncFill: model.syncFill,
    refreshLights() { vlights?.relist(); },
    debug(): ChainsawDebug['rig'] {
      rig.updateMatrixWorld(true);
      const w = (o: THREE.Object3D): Vec3 => o.getWorldPosition(new THREE.Vector3()).toArray() as Vec3;
      return { grip: w(gripRear), tip: w(barTip), visible: rig.visible, glb: model.loaded, hands: hands.size };
    },
    dispose: model.dispose,
  };
}
