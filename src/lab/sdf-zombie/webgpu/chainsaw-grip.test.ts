// @vitest-environment happy-dom
// src/lab/sdf-zombie/webgpu/chainsaw-grip.test.ts
//
// Check the exported fists, wrists and arm meshes against the saw through a complete attack and release.
// @ts-expect-error — node:fs is available in Vitest but not in the app tsconfig.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Box3, Euler, Mesh, Object3D, Quaternion, Texture, Vector3 } from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { SAW_LOOK } from './game-chainsaw';
import { SHOULDER_L_VIEW, SHOULDER_R_VIEW } from './game-weapon-rig';
import { GRIP_MIN, GRIP_MAX } from './chainsaw/angle';
import { bindSawGrip } from './chainsaw/grip';
import { makeSaw, sawPose, stepSaw } from './chainsaw/pose';

async function model(name: string) {
  const bytes = readFileSync(`public/assets/lab/${name}.glb`);
  const loader = new GLTFLoader().register(() => ({
    name: 'skipImageDecode', loadTexture: async () => new Texture(),
  }));
  return (await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '')).scene;
}

// Solid interiors of the tapered casting and raised lid in scripts/model_chainsaw.py.
const engine = new Box3(new Vector3(-0.045, -0.05, -0.25), new Vector3(0.045, 0.09, -0.079));
const cover = new Box3(new Vector3(-0.04, 0.09, -0.24), new Vector3(0.04, 0.111, -0.094));

function checkClearance(arm: Object3D, frame: number) {
  const p = new Vector3();
  arm.traverseVisible(o => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    const positions = mesh.geometry.getAttribute('position');
    for (let i = 0; i < positions.count; i++) {
      p.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld);
      if (engine.containsPoint(p) || cover.containsPoint(p)) {
        throw new Error(`${mesh.name} entered housing at ${p.toArray()} on frame ${frame}`);
      }
    }
  });
}

describe('chainsaw grips', () => {
  it.each(['L', 'R'] as const)('keeps the %s fist seated without wrist flips or arm clipping', async side => {
    const [arms, saw] = await Promise.all([model('goblin-arm'), model('chainsaw')]);
    const left = side === 'L';
    const arm = arms.getObjectByName(`Arm_${side}`)!.removeFromParent();
    arm.scale.setScalar(SAW_LOOK.handScale);
    const fist = arm.getObjectByName(left ? 'handgrip_L' : 'hand_R')!;
    const curl = arm.getObjectByName(left ? 'GripBar_L' : 'Grip_R')!;
    const forearm = arm.getObjectByName(`forearm_${side}`)!;
    if (left) {
      arm.getObjectByName('hand_L')!.visible = arm.getObjectByName('handhold_L')!.visible = false;
      fist.visible = true;
    }
    const pose = bindSawGrip(arm, side);
    const bar = saw.getObjectByName(left ? 'GripTop' : 'GripRear')!;
    const target = bar.getWorldPosition(new Vector3());
    const axis = new Vector3(-1, 0, 0).applyQuaternion(bar.quaternion);
    let state = makeSaw(), previous: Quaternion | undefined;
    // The full authored roll covers a wider range than the limited housing roll in play.
    for (let frame = 0; frame < 48; frame++) {
      state = stepSaw(state, { held: frame < 25, biting: frame >= 12 && frame < 24, through: frame === 24 }, 1 / 60);
      const { grip, rot } = sawPose(state);
      const lean = GRIP_MIN + (GRIP_MAX - GRIP_MIN) * frame / 47;
      const toEngine = new Quaternion().setFromEuler(new Euler(rot[0], rot[1], lean)).invert();
      const shoulder = (left ? SHOULDER_L_VIEW : SHOULDER_R_VIEW).clone().sub(new Vector3(...grip)).applyQuaternion(toEngine);
      pose(target, shoulder, bar.quaternion);
      arm.updateMatrixWorld(true);
      const hand = fist.getWorldQuaternion(new Quaternion());
      const fore = forearm.getWorldQuaternion(new Quaternion());
      expect(curl.getWorldPosition(new Vector3()).distanceTo(target)).toBeLessThan(0.0001);
      expect(new Vector3(1, 0, 0).applyQuaternion(hand).dot(axis)).toBeGreaterThan(0.999);
      expect(hand.angleTo(fore)).toBeLessThanOrEqual(40 * Math.PI / 180 + 1e-6);
      if (previous) expect(previous.angleTo(hand)).toBeLessThan(Math.PI / 4);
      previous = hand;
      checkClearance(arm, frame);
    }
  });
});
