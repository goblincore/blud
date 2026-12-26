// src/lab/sdf-zombie/webgpu/dream-grip.test.ts
//
// Check the shotgun glove geometry and the view-only replacement of held fists.

import { expect, it } from 'vitest';
import { buildBody } from '../build-body';
import { compileBlob } from '../blob-compile';
import { parseBlob } from '../blob-parse';
import soldier from '../characters/soldier.blob?raw';
import * as THREE from 'three/webgpu';
import { GUN_GRIP } from '../carry';
import { cuffGeometry, gloveGeometry, gripBody, updateGrip } from './dream-grip';

it.each([true, false])('wraps a shaded glove around each grip (support %s)', support => {
  const geo = gloveGeometry(support);
  const pos = geo.getAttribute('position');
  const colors = geo.getAttribute('color');
  expect(colors.count).toBe(pos.count);
  expect(Array.from(geo.getAttribute('normal').array).every(Number.isFinite)).toBe(true);
  expect(Array.from(geo.index!.array).every(i => i < pos.count)).toBe(true);
  geo.computeBoundingBox();
  const { min, max } = geo.boundingBox!;
  // Both gloves extend on either side of the barrel, curl underneath it
  // and reach the upper side of the stock with the thumb.
  expect(min.x).toBeLessThan(-.032);
  expect(max.x).toBeGreaterThan(.032);
  expect(min.y).toBeLessThan(-.045);
  expect(max.y).toBeGreaterThan(.03);
  expect(Math.max(max.z, -min.z)).toBeLessThan(.1);
  geo.dispose();
});

it('hides just the attached fist and narrows its wrist without modifying the original body', () => {
  const body = buildBody(compileBlob(parseBlob(soldier)));
  const grip = gripBody(body, true, false);
  expect(grip.prims.filter(p => p.dead && p.bone?.startsWith('hand.'))).toHaveLength(1);
  const changed = grip.prims.filter((p,i) => p !== body.prims[i]);
  expect(changed.map(p => p.bone).sort()).toEqual(['forearm.l', 'hand.l']);
  expect(body.prims.find(p => p.bone === 'hand.l')!.dead).toBeFalsy();
  expect(gripBody(body, false, false).prims).toEqual(body.prims);
});

it('keeps the wrist guard between the palm and the first 8 cm of the forearm', () => {
  const cuff = cuffGeometry();
  cuff.computeBoundingBox();
  expect(cuff.boundingBox!.min.y).toBeGreaterThan(0);
  expect(cuff.boundingBox!.max.y).toBeLessThan(.08);
  expect(cuff.getAttribute('color').count).toBe(cuff.getAttribute('position').count);
  expect(Array.from(cuff.getAttribute('normal').array).every(Number.isFinite)).toBe(true);
  cuff.dispose();
});

it('follows the staggering wrist, re-seats on the grip and respects hand loss', () => {
  const body = buildBody(compileBlob(parseBlob(soldier)));
  const gun = new THREE.Group();
  gun.matrixWorld.makeRotationY(.9).setPosition(3,1,-4);
  const prop = { posed: true, released: false, object: gun };
  const world = (p: readonly number[]) => new THREE.Vector3().fromArray(p).applyMatrix4(gun.matrixWorld);
  const grip = world(GUN_GRIP.foreHand);
  const points = [grip.toArray(), [3,.85,-4.2], world(GUN_GRIP.gripHand).toArray(), [2.9,.9,-4.3]];
  const actor = {
    character: { prop }, body, drawnBody: () => body,
    rigJoints: () => ({ names: ['handL','elbowL','handR','elbowR'], points }),
    view: { update() {}, uniforms: {
      spotPos: { value: new THREE.Vector3() }, spotAxis: { value: new THREE.Vector3() },
      spotCfg: { value: new THREE.Vector4() },
    } },
  } as unknown as Parameters<typeof updateGrip>[0];
  updateGrip(actor,true);
  const pump = gun.getObjectByName('Pump glove')!;
  const cuff = gun.getObjectByName('Wrist guard')!;
  const trigger = gun.getObjectByName('Trigger glove')!;
  const wrist = grip.clone().add(new THREE.Vector3(.75,-.5,.1));
  points[0] = wrist.toArray();
  updateGrip(actor,true);
  expect(pump.visible && cuff.visible && trigger.visible).toBe(true);
  expect(world(cuff.position.toArray()).distanceTo(wrist)).toBeLessThan(1e-6);
  expect(world(pump.position.toArray()).distanceTo(wrist)).toBeLessThan(.07);
  expect(trigger.position.toArray()).toEqual(GUN_GRIP.gripHand);
  points[0] = grip.toArray();
  updateGrip(actor,true);
  expect(pump.position.toArray()).toEqual(GUN_GRIP.foreHand);
  expect(pump.quaternion.toArray()).toEqual([0,0,0,1]);
  updateGrip(actor,false);
  expect(gun.children.every(c => !c.visible)).toBe(true);
  body.prims.find(p => p.bone === 'hand.l')!.dead = true;
  updateGrip(actor,true);
  expect([pump.visible, cuff.visible, trigger.visible]).toEqual([false,false,true]);
  prop.released = true;
  updateGrip(actor,true);
  expect(gun.children.every(c => !c.visible)).toBe(true);
});
