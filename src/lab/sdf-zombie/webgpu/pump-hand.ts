// src/lab/sdf-zombie/webgpu/pump-hand.ts
//
// Pose the goblin fingers around the slide and shell, then solve the arm from the wrist.

import * as T from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { aimArm } from './game-arms';
import type { pumpMotion } from './pump-cycle';

export async function pumpHand(left: T.Group, gun: T.Group, skin: T.Material) {
  const source = left.getObjectByName('hand_L')!;
  const claw = source.children.find((o) => o instanceof T.Mesh && o.material.name === 'Claw') as T.Mesh;
  const wrist = left.getObjectByName('Wrist_L')!;
  const { scene: palm } = await new GLTFLoader().loadAsync('/assets/lab/pump-hand.glb');
  // Only the base pose sweeps the heel back. Older cached hands have
  // the straight wrist in all three poses.
  const gripWrist = palm.getObjectByName('PumpWrist_L')?.position ?? wrist.position;
  const digits: T.Mesh[] = [];
  palm.traverse((o) => {
    if (!(o instanceof T.Mesh)) return;
    o.material = o.material.name === 'Claw' ? claw.material : skin;
    digits.push(o);
  });
  source.visible = left.getObjectByName('handhold_L')!.visible = false;
  palm.name = 'pump-palm';
  gun.add(palm);
  // The thumb runs forward on the wood, then turns towards the brass
  // as the empty hand drops below frame. The wrist stays joined throughout.
  const under = new T.Quaternion(0.5, -0.5, 0.5, 0.5);
  const cant = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), 0.19);
  const cradle = cant.clone().multiply(under);
  const grip = new T.Vector3(-0.031, -0.046, 0.03).applyQuaternion(cant);
  const load = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), Math.PI).multiply(under);
  const shoulder = new T.Vector3(-0.195, -0.32, 0.01),
    bend = new T.Vector3(-0.85, -0.82, 0);
  const dorsal = new T.Vector3(),
    offset = new T.Vector3(),
    axis = new T.Vector3();
  const inverse = new T.Quaternion();
  return (m: ReturnType<typeof pumpMotion>, slideZ: number) => {
    const { roll, reach, align, seat, release, withdraw, caseY, caseZ } = m;
    const drop = release * (1 - reach);
    const turn = T.MathUtils.smoothstep(roll, 0.18, 0.82);
    for (const mesh of digits) {
      const keys = mesh.morphTargetDictionary!,
        weights = mesh.morphTargetInfluences!;
      weights[keys.carry!] = turn * (1 - seat);
      weights[keys.press!] = turn * seat;
    }
    axis.set(0, -0.042, -0.33 + slideZ).lerp(offset.set(0, caseY, caseZ), roll);
    offset.set(-0.124 * drop, -0.33 * drop, 0).applyQuaternion(inverse.copy(gun.quaternion).invert());
    axis.add(offset);
    palm.quaternion.copy(cradle).slerp(load, turn);
    // As the thumb extends the palm travels only part of the shell stroke.
    // Peel away from the gate before drawing the wrist back.
    palm.position
      .copy(grip)
      .lerp(
        offset.set(
          0.042 - 0.006 * seat,
          -0.025 - 0.009 * align - 0.01 * seat - 0.065 * withdraw,
          -0.018 + 0.07 * seat + 0.046 * withdraw,
        ),
        turn,
      )
      .add(axis);
    left.position
      .copy(gripWrist)
      .lerp(wrist.position, turn)
      .applyQuaternion(palm.quaternion)
      .add(palm.position)
      .applyMatrix4(gun.matrix);
    dorsal.set(0, 0, 1).applyQuaternion(palm.quaternion).applyQuaternion(gun.quaternion);
    aimArm(left, shoulder, bend, null, dorsal);
    left.position.sub(offset.copy(wrist.position).applyQuaternion(left.quaternion));
    return axis;
  };
}
