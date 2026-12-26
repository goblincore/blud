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
import { bindPistolArm, bindWristSkin } from './game-wrist-skin';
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

it.each(['L', 'R'] as const)('bends the %s pistol wrist between a fixed palm and a moving cuff', async side => {
  const source = (await model('goblin-arm')).getObjectByName('Arm_' + side)!;
  const arm = source.clone();
  bindPumpWrist(arm, side, new Vector3(), new Vector3(0, -1, 0));
  const update = bindWristSkin(arm, side, side === 'L' ? 1.19 : 1);
  const pivot = arm.getObjectByName('pump-wrist-' + side)!;
  const skin = arm.getObjectByName('wrist-skin-' + side) as Mesh;
  const pos = skin.geometry.getAttribute('position');
  const point = (i: number) => new Vector3().fromBufferAttribute(pos, i);
  const palm = point(0), elbow = point(pos.count - 1);
  expect(arm.getObjectByName('wrist_' + side)?.visible).toBe(false);
  expect(source.getObjectByName('wrist_' + side)?.visible).toBe(true);
  expect(arm.getObjectByName('forearm_' + side)?.visible).toBe(false);
  for (const angle of [-limit, 0, limit]) {
    pivot.rotation.x = angle;
    update();
    expect(point(0).distanceTo(palm)).toBeLessThan(1e-6);
    expect(point(pos.count - 1).distanceTo(elbow.clone().applyQuaternion(pivot.quaternion))).toBeLessThan(1e-6);
    expect(skin.geometry.getAttribute('normal').array.every(Number.isFinite)).toBe(true);
  }
});

it.each(['goblin-arm', 'machinegun-hand', 'pump-hand', 'pistol-hand'])('keeps the painted creases on %s', async name => {
  const asset = await model(name);
  let hands = 0;
  asset.traverse(o => {
    if (!(o instanceof Mesh) || o.material.name !== 'Skin') return;
    if (!o.parent?.children.some(m => m instanceof Mesh && m.material.name === 'Claw')) return;
    const color = o.geometry.getAttribute('color');
    expect(color.count).toBe(o.geometry.getAttribute('position').count);
    const green = Array.from({ length: color.count }, (_, i) => color.getY(i));
    expect(Math.max(...green) - Math.min(...green)).toBeGreaterThan(.4);
    hands++;
  });
  expect(hands).toBeGreaterThan(0);
});

it('exports matching slide and trigger poses on the skin and claws', async () => {
  const asset = await model('pistol-hand');
  for (const [name, poses] of [['pistol_hand', ['pull', 'index']], ['pistol_support', ['magazine', 'open', 'catch']]] as const) {
    const meshes: Mesh[] = [];
    asset.getObjectByName(name)!.traverse(o => { if (o instanceof Mesh) meshes.push(o); });
    expect(meshes).toHaveLength(2);
    for (const m of meshes) expect(Object.keys(m.morphTargetDictionary!)).toEqual(poses);
  }
});

it.each(['L', 'R'] as const)('keeps the %s pistol shoulder behind the eye at free-aim extremes', async side => {
  const arm = (await model('goblin-arm')).getObjectByName('Arm_' + side)!.removeFromParent();
  const aim = new Group(), rig = new Group(), gun = new Group(), hand = new Group();
  aim.add(rig);
  rig.add(arm, gun);
  rig.scale.set(1.18, 1.18, 1);
  gun.add(hand);
  gun.position.set(0, -0.032, -0.319);
  const left = side === 'L';
  hand.position.set(left ? -0.041 : 0.017, left ? -0.090 : -0.084, left ? 0.022 : 0.045);
  hand.quaternion.set(0.5, left ? -0.5 : 0.5, left ? -0.5 : 0.5, 0.5);
  hand.rotateOnWorldAxis(new Vector3(1, 0, 0), -0.19);
  hand.rotateOnWorldAxis(new Vector3(0, 1, 0), left ? 0.13 : -0.33);
  hand.scale.setScalar(left ? 1.19 : 1);
  const wrist = arm.getObjectByName('Wrist_' + side)!;
  const end = arm.getObjectByName('shoulder_' + side)!;
  const pose = bindPistolArm(arm, side, rig, hand, wrist.position.clone().multiply(hand.scale));
  const pivot = new Vector3(0.038, -0.115, -0.3);
  for (const pitch of [-1, 0, 1]) for (const yaw of [-1.12, 0, 1.12]) {
    aim.rotation.set(pitch, yaw, 0);
    aim.position.copy(pivot).applyQuaternion(aim.quaternion).negate().add(pivot);
    aim.position.x -= yaw * 0.1;
    aim.position.y += pitch * 0.06;
    gun.updateMatrix();
    pose(gun);
    expect(end.getWorldPosition(new Vector3()).z).toBeGreaterThan(0.06);
    const contact = hand.localToWorld(wrist.position.clone());
    expect(wrist.getWorldPosition(new Vector3()).distanceTo(contact)).toBeLessThan(1e-6);
  }
});
