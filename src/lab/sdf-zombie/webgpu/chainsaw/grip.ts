// src/lab/sdf-zombie/webgpu/chainsaw/grip.ts
//
// Seats the goblin fists on the saw's two fixed handles and articulates the arms behind the wrists.
import { Quaternion, Vector3, type Object3D } from 'three/webgpu';
import { swingWrist, wristPivot } from '../game-wrist';

const X = new Vector3(1, 0, 0);

/** The arm asset has a separate wrist ball, but its forearm is normally rigid with the palm.
 *  Give the saw's own instance a joint there. The closed fist never has to find its roll by
 *  projecting a handle onto the forearm (a singularity when the two are parallel). */
export function bindSawGrip(arm: Object3D, side: 'L' | 'R') {
  const front = side === 'L';
  const upper = arm.getObjectByName('Upper_' + side)!;
  const curl = arm.getObjectByName(front ? 'GripBar_L' : 'Grip_R') ?? arm.getObjectByName('Grip_' + side)!;
  const pivot = wristPivot(arm, side, 'saw-wrist-' + side);

  // Overhand, thumbs inwards. +Y points back to the elbow, +Z is the back of the hand.
  const overhand = new Quaternion().setFromAxisAngle(X, Math.PI / 2 + (front ? 0.16 : 0.26))
    .multiply(new Quaternion(0, 1, 0, 0));
  const inverse = new Quaternion(), toShoulder = new Vector3(), fore = new Vector3();
  return (point: Vector3, shoulder: Vector3, bar: Quaternion): void => {
    arm.quaternion.copy(bar).multiply(overhand);
    arm.position.copy(curl.position).multiplyScalar(-arm.scale.x).applyQuaternion(arm.quaternion).add(point);
    // Solve in the fist frame so the wrist stop travels with the handle. Bias each
    // elbow out and down, then limit the swing in a cone with no axial twist.
    toShoulder.copy(shoulder).sub(arm.position).applyQuaternion(inverse.copy(arm.quaternion).invert())
      .divideScalar(arm.scale.x).sub(pivot.position);
    fore.copy(toShoulder);
    fore.x += front ? 0.11 : -0.14;
    fore.z -= 0.085;
    swingWrist(pivot, upper, fore, toShoulder);
  };
}
