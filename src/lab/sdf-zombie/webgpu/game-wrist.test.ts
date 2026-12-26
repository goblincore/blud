// @vitest-environment happy-dom
// src/lab/sdf-zombie/webgpu/game-wrist.test.ts
//
// Exercise hand contacts and joint limits on the exported goblin arm.
// @ts-expect-error Node is only available in the test runner.
import { readFileSync } from 'node:fs';
import { Group, Mesh, Quaternion, Vector3 } from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { expect, it } from 'vitest';
import { aimArm, seatOnBar } from './game-arms';
import { bindPumpWrist } from './game-wrist';

async function model(name: string) {
  const bytes = readFileSync('public/assets/lab/' + name + '.glb');
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  return (await new GLTFLoader().parseAsync(buffer, '')).scene;
}

const identity = new Quaternion();
const limit = Math.PI / 5 + 1e-6;

it.each(['L', 'R'] as const)('pins the %s grip while the elbow swings behind the wrist', async side => {
  const arm = (await model('goblin-arm')).getObjectByName('Arm_' + side)!.removeFromParent();
  const grip = arm.getObjectByName('Grip_' + side)!;
  const wrist = arm.getObjectByName('Wrist_' + side)!;
  const axis = side === 'R' ? new Vector3(0, 1, 0) : new Vector3(0, 0, -1);
  const point = new Vector3(0.04, -0.08, -0.28);
  const bend = new Vector3(side === 'R' ? 1 : -1, -0.8, 0);
  arm.scale.setScalar(side === 'R' ? 1.3 : 1);
  let previous: Quaternion | undefined;
  for (let i = 0; i <= 40; i++) {
    const shoulder = new Vector3(0.22 * bend.x, -0.3 + i / 100, 0.12);
    seatOnBar(arm, point, axis, side === 'R' ? 1 : -1, dorsal => aimArm(arm, shoulder, bend, null, dorsal));
    const pivot = arm.getObjectByName('bar-wrist-' + side)!;
    expect(arm.getObjectByName('forearm_' + side)!.parent).toBe(pivot);
    expect(grip.getWorldPosition(new Vector3()).distanceTo(point)).toBeLessThan(1e-6);
    expect(pivot.position.distanceTo(wrist.position)).toBeLessThan(1e-6);
    expect(pivot.quaternion.angleTo(identity)).toBeLessThan(limit);
    if (previous) expect(previous.angleTo(arm.quaternion)).toBeLessThan(0.15);
    previous = arm.quaternion.clone();
  }
});

it('keeps the wrist centred on the changing heel as the pump rolls over', async () => {
  const arm = (await model('goblin-arm')).getObjectByName('Arm_L')!.removeFromParent();
  const wrist = arm.getObjectByName('Wrist_L')!;
  const hand = await model('pump-hand');
  const grip = hand.getObjectByName('PumpWrist_L')!;
  const gun = new Group();
  gun.add(hand);
  gun.position.set(0.13, -0.08, -0.29);
  const pose = bindPumpWrist(arm, 'L', new Vector3(-0.2, -0.32, 0.01), new Vector3(-0.62, -1, 0));
  const joint = arm.getObjectByName('pump-wrist-L')!;
  for (let i = 0; i <= 40; i++) {
    const t = i / 40;
    gun.rotation.set(0.05 + 0.31 * t, 0.11 + 0.21 * t, -0.08 - 1.66 * t, 'YXZ');
    gun.updateMatrix();
    hand.position.set(-0.04 + 0.08 * t, -0.09, -0.33 + 0.23 * t);
    hand.quaternion.set(0.5, -0.5, 0.5, 0.5);
    hand.rotateOnWorldAxis(new Vector3(0, 1, 0), Math.PI * t);
    const heel = grip.position.clone().lerp(wrist.position, t);
    pose(hand, gun, heel);
    expect(wrist.getWorldPosition(new Vector3()).distanceTo(hand.localToWorld(heel))).toBeLessThan(1e-6);
    expect(joint.quaternion.angleTo(identity)).toBeLessThan(limit);
  }
});

it('braces the hammer fist without moving the scaled heel off the joint', async () => {
  const arm = (await model('goblin-arm')).getObjectByName('Arm_L')!.removeFromParent();
  const wrist = arm.getObjectByName('Wrist_L')!;
  const gun = new Group(), hand = new Group();
  gun.add(hand);
  gun.position.set(0.14, -0.14, -0.32);
  gun.rotation.set(-0.16, 0.4, 0.2, 'YXZ');
  gun.updateMatrix();
  hand.scale.set(1.34, 1.23, 1.3);
  hand.position.set(-0.05, 0.12, -0.18);
  hand.quaternion.set(-0.5, 0.5, 0.5, 0.5);
  const pose = bindPumpWrist(arm, 'L', new Vector3(-0.165, -0.35, 0.01), new Vector3(-0.36, -1, 0));
  const pivot = arm.getObjectByName('pump-wrist-L')!;
  const heel = wrist.position.clone().multiply(hand.scale);
  const contact = hand.localToWorld(wrist.position.clone());
  pose(hand, gun, heel);
  const free = pivot.quaternion.angleTo(identity);
  expect(free).toBeGreaterThan(0.1);
  for (const brace of [0.5, 0.9, 1, 0]) {
    pose(hand, gun, heel, brace);
    expect(pivot.quaternion.angleTo(identity)).toBeCloseTo(free * (1 - brace), 5);
    expect(wrist.getWorldPosition(new Vector3()).distanceTo(contact)).toBeLessThan(1e-6);
  }
});

it('exports the same belt, curl and hammer controls on the automatic skin and claws', async () => {
  const hand = await model('machinegun-hand');
  const parts: string[] = [];
  hand.traverse(node => {
    if (!(node instanceof Mesh)) return;
    expect(node.morphTargetDictionary).toMatchObject({ open: 0, curl: 1, hammer: 2 });
    if (!Array.isArray(node.material)) parts.push(node.material.name);
  });
  expect(parts.sort()).toEqual(['Claw', 'Skin']);
});
