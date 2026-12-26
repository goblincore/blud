// src/lab/sdf-zombie/webgpu/game-wrist.ts
//
// Articulate the forearm behind a planted goblin fist, with a swing limit and no axial twist.
import { Group, Quaternion, Vector3, type Object3D } from 'three/webgpu';
import { ARM_MIN_BEND_RAD, armIk, UPPER_LEN_M } from './game-arms-math';

const inverse = new Quaternion();
const identity = new Quaternion();
const Y = new Vector3(0, 1, 0);
const MAX_BEND = Math.tan(36 * Math.PI / 180);

/** Joint at the authored wrist. Leave the ball, grip markers and alternate hand poses on the fist. */
export function wristPivot(arm: Object3D, side: 'L' | 'R', name: string) {
  const pivot = new Group();
  pivot.name = name;
  pivot.position.copy(arm.getObjectByName('Wrist_' + side)!.position);
  for (const part of [...arm.children]) {
    if (/^(hand|Hand|Grip|Wrist|wrist)/.test(part.name)) continue;
    part.position.sub(pivot.position);
    pivot.add(part);
  }
  arm.add(pivot);
  return pivot;
}

/** Both directions in the fist frame, relative to the wrist. */
export function swingWrist(pivot: Object3D, upper: Object3D, fore: Vector3, toShoulder: Vector3, brace = 0) {
  fore.y = Math.max(0.08, fore.y, Math.hypot(fore.x, fore.z) / MAX_BEND);
  pivot.quaternion.setFromUnitVectors(Y, fore.normalize());
  // A braced strike straightens the wrist before solving the upper arm,
  // keeping the palm contact fixed while the elbow follows the forearm.
  if (brace > 0) pivot.quaternion.slerp(identity, brace);
  toShoulder.applyQuaternion(inverse.copy(pivot.quaternion).invert()).sub(upper.position);
  upper.quaternion.setFromUnitVectors(Y, toShoulder.normalize());
}

/** Pump hands ride the moving gun. Solve the shorter wrist-to-elbow link from
 * the current palm contact, even when the support hand changes shape. */
export function bindPumpWrist(arm: Object3D, side: 'L' | 'R', shoulder: Vector3, bend: Vector3) {
  const pivot = wristPivot(arm, side, 'pump-wrist-' + side);
  const upper = arm.getObjectByName('Upper_' + side)!;
  const length = upper.position.length();
  const toShoulder = new Vector3(), fore = new Vector3(), offset = new Vector3();
  const rest = new Quaternion();
  return (hand: Object3D, gun: Object3D, heel = pivot.position, brace = 0) => {
    const wrist = arm.position.copy(heel).applyQuaternion(hand.quaternion).add(hand.position).applyMatrix4(gun.matrix);
    // Follow the swept heel as the hand opens. Preserve the roll of the cuff
    // through the reload, including when the palm turns away from the camera.
    rest.setFromUnitVectors(Y, offset.copy(heel).normalize());
    arm.quaternion.copy(gun.quaternion).multiply(hand.quaternion).multiply(rest);
    const elbow = armIk(
      wrist.toArray(), shoulder.toArray(), length, UPPER_LEN_M, bend.toArray(), ARM_MIN_BEND_RAD,
    );
    inverse.copy(arm.quaternion).invert();
    fore.fromArray(elbow).sub(wrist).applyQuaternion(inverse);
    toShoulder.copy(shoulder).sub(wrist).applyQuaternion(inverse);
    swingWrist(pivot, upper, fore, toShoulder, brace);
    arm.position.sub(offset.copy(pivot.position).applyQuaternion(arm.quaternion));
  };
}
