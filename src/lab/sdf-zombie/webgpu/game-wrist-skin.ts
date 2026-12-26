// src/lab/sdf-zombie/webgpu/game-wrist-skin.ts
//
// Taper the goblin palm into the forearm and spread the wrist bend across a continuous skin surface.
import * as T from 'three/webgpu';
import { bindPumpWrist } from './game-wrist';

// Distance from joint, half width and half depth in mm. The ends tuck
// inside the palm and elbow. Flatten the palm and pinch behind the styloids.
const PROFILE = [
  [-43, 22, 10], [-34, 30, 15], [-26, 30, 17], [-19, 28, 18],
  [-12, 26, 18], [-6, 25, 18], [-2, 25, 19], [3, 26, 19],
  [8, 25, 19], [14, 25, 20], [22, 26, 22], [32, 28, 24],
  [45, 31, 27], [75, 34, 31], [110, 36, 35], [137, 38, 37],
  [153, 40, 39], [171, 41, 40], [180, 40, 39],
] as const;
const SIDES = 40;
const peak = (v: number) => Math.exp(-v * v);

function wristSurface(side: 'L' | 'R', handScale: number) {
  const xyz: number[] = [], uv: number[] = [], indices: number[] = [];
  for (const [y, width, depth] of PROFILE) {
    const heel = 1 + (handScale - 1) * T.MathUtils.smoothstep(-y, 4, 40);
    for (let j = 0; j <= SIDES; j++) {
      const a = j * Math.PI * 2 / SIDES;
      const u = Math.cos(a), v = Math.sin(a);
      const thumb = side === 'L' ? -u : u;
      const bone = peak(v / .4) * peak((y + 4 * thumb) / 7);
      // The thumb pad blends into the palm. Three extensor ridges converge
      // on the back of the wrist and fade under the watch and bracer.
      const pad = peak((thumb - .53) / .38) * peak((y + 27) / 14);
      const spread = .33 - .003 * y;
      const tendons = peak((u - spread) / .115) + peak(u / .11) + peak((u + spread) / .11);
      const relief = v > 0 ? 2.2 * tendons * peak((y + 10) / 30) : 5 * pad - 1.4 * peak((y + 6) / 3);
      xyz.push(u * (width + 3 * bone) * heel / 1000, y * heel / 1000, v * (depth + relief) * heel / 1000);
      uv.push(j / SIDES, y / 42);
      if (j === SIDES || y === PROFILE[0][0]) continue;
      const b = xyz.length / 3 - 1, p = b - SIDES - 1;
      indices.push(p, b, p + 1, p + 1, b, b + 1);
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(xyz, 3).setUsage(T.DynamicDrawUsage));
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

/** Bind after bindPumpWrist on a private arm clone. The joint stays in the
 * hand frame while the forearm pivot carries the watch and cuff together. */
export function bindWristSkin(arm: T.Object3D, side: 'L' | 'R', handScale = 1) {
  const old = arm.getObjectByName('forearm_' + side) as T.Mesh;
  const pivot = old.parent!;
  old.visible = false;
  arm.getObjectByName('wrist_' + side)!.visible = false;
  const g = wristSurface(side, handScale);
  const skin = new T.Mesh(g, old.material);
  skin.name = 'wrist-skin-' + side;
  skin.position.copy(pivot.position);
  skin.frustumCulled = false;
  arm.add(skin);

  // Scale about the authored joint, keeping buckles and studs seated.
  const cuff = new T.Group(), watch = new T.Group();
  for (const part of [...pivot.children]) {
    if (/^(bracer|lip|strap|buckle|pin|spike)/.test(part.name)) cuff.add(part);
    if (/^(band|watchbody|Watch_Screen)/.test(part.name)) watch.add(part);
    if (part.name.startsWith('wart0')) part.visible = false;
  }
  cuff.scale.set(.86, .84, .84);
  cuff.position.y = .031;
  watch.scale.set(.82, 1, .72);
  watch.position.y = .029;
  pivot.add(cuff, watch);

  const pos = g.getAttribute('position'), rest = pos.array.slice();
  const previous = new T.Quaternion(), turn = new T.Quaternion(), point = new T.Vector3();
  return () => {
    if (Math.abs(previous.dot(pivot.quaternion)) > 1 - 1e-8) return;
    previous.copy(pivot.quaternion);
    let i = 0;
    for (const [y] of PROFILE) {
      turn.identity().slerp(previous, T.MathUtils.smoothstep(y, -26, 26));
      for (let j = 0; j <= SIDES; j++, i++) {
        point.fromArray(rest, 3 * i).applyQuaternion(turn);
        pos.setXYZ(i, point.x, point.y, point.z);
      }
    }
    pos.needsUpdate = true;
    g.computeVertexNormals();
  };
}

/** Shoulders and elbow hints stay in view space while the pistol pans
 * around the grip. The wrist solver expects both in the scaled rig. */
export function bindPistolArm(arm: T.Object3D, side: 'L' | 'R', rig: T.Object3D, hand: T.Object3D, heel?: T.Vector3) {
  const shoulder = new T.Vector3(), hint = new T.Vector3();
  const pose = bindPumpWrist(arm, side, shoulder, hint);
  const bend = bindWristSkin(arm, side, hand.scale.x);
  const upper = arm.getObjectByName('Upper_' + side)!;
  const reach = arm.getObjectByName('shoulder_' + side)!.position.length();
  const pivot = upper.parent!;
  const elbow = new T.Vector3();
  const toLocal = new T.Matrix4();
  return (gun: T.Object3D) => {
    const aim = rig.parent!;
    aim.updateMatrix();
    rig.updateMatrix();
    toLocal.multiplyMatrices(aim.matrix, rig.matrix).invert();
    if (side === 'L') {
      shoulder.set(-0.28, -0.41, 0.08);
      hint.set(-1.1, -1, 0);
    } else {
      shoulder.set(0.30, -0.39, 0.08);
      hint.set(1.15, -1, 0);
    }
    shoulder.applyMatrix4(toLocal);
    hint.transformDirection(toLocal);
    pose(hand, gun, heel);
    // When the wrist limit shifts the elbow, the far shoulder can be
    // beyond the authored sleeve. Keep its end behind the eye.
    elbow.copy(upper.position).applyQuaternion(pivot.quaternion).add(pivot.position)
      .applyQuaternion(arm.quaternion).add(arm.position);
    upper.scale.y = Math.max(1, elbow.distanceTo(shoulder) / reach);
    bend();
  };
}
