// src/lab/sdf-zombie/webgpu/dream-husk.test.ts
//
// Check that Husk still lines up with the saved Iron capture as its skull turns.

// @ts-expect-error Vitest supplies node:fs outside the client type environment.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { buildFromBlob } from '../body-normal-bake/regions';
import { characterEntry } from '../character-registry';
import { applyRig, bindRig } from '../rig-bind';
import { add, qFromAxisAngle, qRotate, sub, type Quat } from '../vec';
import type { Vec3 } from '../types';
import { huskAppearance, ironNeck, poseMaulerSpine } from './dream-husk';
import { HUSK_SWATCHES } from './dream-husk.wgsl';
import { restoreLook, type DreamLook } from './dream-looks';
import { FRAME_FLOATS, packMotion, snapshotActor } from './dream-motion';

const iron = characterEntry('mauler-iron').src;
const refit = (id: string) => huskAppearance(iron, new URLSearchParams('dreamLook=' + id));

it('samples only covered skin even at the bilinear edges of the wrap swatches', () => {
  const look: DreamLook = JSON.parse(readFileSync('public/assets/character-skin-lab/mauler-iron-husk.json', 'utf8'));
  // The shoulder blend pairs these archived tags even when a live arm is gone.
  expect(look.actor.regions.slice(0, 6).map(p => p.bone ?? p.limb)).toEqual([
    'head', 'torso', 'upperArm.l', 'foreArm.l', 'upperArm.r', 'foreArm.r',
  ]);
  const { depth, width } = restoreLook(look);
  const regions = { chest: [2, 5], shoulder: [3], cords: [5, 6], grain: [1, 2] };
  for (const name of Object.keys(HUSK_SWATCHES) as (keyof typeof HUSK_SWATCHES)[]) {
    const { x, y, rx, ry, slope } = HUSK_SWATCHES[name];
    const seen = new Set<number>();
    // Texel centres are half integers. The forearm window shears as it
    // travels down the image, so check both extremes for each filter row.
    for (let j = -ry-1; j <= ry; j++) {
      const left = Math.floor(x - .5 - rx + slope*Math.max(-ry,j-.5));
      const right = Math.ceil(x - .5 + rx + slope*Math.min(ry,j+1.5));
      for (let i = left; i <= right; i++) seen.add(depth[2*((y+j)*width+i)]! >>> 28);
    }
    expect([...seen].sort(), name).toEqual(regions[name]);
  }
});

it('selects the refit for the two Husk IDs and allows a comparison with the original', () => {
  const husk = refit('mauler-iron-husk');
  expect(husk?.equipment.kit).toBe('/assets/lab/mauler-husk-kit.gltf');
  expect(refit('mauler-iron-1798375662387-0')).toEqual(husk);
  expect(refit('mauler-iron-husk&dreamHusk=0')).toBeUndefined();
  expect(refit('mauler-iron-fly')).toBeUndefined();
  expect(huskAppearance(iron)).toBeUndefined();
});

it.each(['rivet', 'snarl'])('keeps the original %s skull and only joins the neck on matching saves', name => {
  const id = 'mauler-iron-' + name;
  const take: DreamLook = JSON.parse(readFileSync('public/assets/character-skin-lab/' + id + '.json', 'utf8'));
  const enabled = (look: string) => ironNeck(new URLSearchParams('dreamLook=' + look));
  expect(enabled(id)).toBe(true);
  expect(enabled('mauler-iron-' + take.time + '-0')).toBe(true);
  expect(enabled(id + '&dreamNeck=0')).toBe(false);
  expect(enabled('mauler-iron-husk')).toBe(false);
  expect(enabled('mauler-iron-fly')).toBe(false);
  expect(refit(id)).toBeUndefined();

  const saved = take.actor;
  const data = new Float32Array(FRAME_FLOATS);
  expect(saved.regions.slice(0, 2).map(r => r.limb)).toEqual(['head', 'torso']);
  packMotion(data, [{ ...saved, ironNeck: true }], [saved], true);
  for (const [index, region] of saved.regions.entries()) {
    const at = 36 + 16 * index;
    expect(data[at + 15]).toBe([0, 1, 2, 4].includes(index) ? 1.125 : 1);
    expect(data.slice(at, at + 3)).toEqual(new Float32Array(region.center));
  }
  packMotion(data, [{ ...saved, ironNeck: true, regions: saved.regions.slice(1) }], [saved], true);
  expect(data[36 + 15]).toBe(1);
});

function rest(source: string) {
  const body = buildFromBlob(source);
  expect(body.errors).toEqual([]);
  const bound = bindRig(body);
  const pose = applyRig(body, bound, 0);
  return { body, rig: bound.rig.restPose, pose: snapshotActor(1, pose.clusters, 0, null) };
}

it('keeps the same skeleton, hands and field budget', () => {
  const base = rest(iron);
  const husk = rest(refit('mauler-iron-husk')!.bodySource);
  expect(husk.rig).toEqual(base.rig);
  expect(husk.body.prims.length).toBeLessThanOrEqual(base.body.prims.length);
  expect(husk.pose.regions.filter(p => p.limb !== 'head')).toEqual(base.pose.regions.filter(p => p.limb !== 'head'));
});

it('rotates the pivot correction with the head and skips it for a matching capture', () => {
  const base = rest(iron).pose;
  const husk = { ...rest(refit('mauler-iron-husk')!.bodySource).pose, husk: true };
  const head = husk.regions.findIndex(r => r.limb === 'head');
  const part = husk.regions[head]!;
  part.orientation = qFromAxisAngle([0, 1, 0], .85);
  part.center = qRotate(part.orientation, part.center);
  const data = new Float32Array(FRAME_FLOATS);
  const at = 36 + head * 16;
  packMotion(data, [husk], [base]);
  expect(data[at + 15]).toBe(1.5);
  const original = qRotate(part.orientation, base.regions[head]!.center);
  original.forEach((v, i) => expect(data[at + i]).toBeCloseTo(v, 3));
  packMotion(data, [husk], [husk]);
  part.center.forEach((v, i) => expect(data[at + i]).toBeCloseTo(v, 5));
});

it('keeps the high eye on the spine when the Mauler leans through a rake', () => {
  const { body, pose } = rest(refit('mauler-iron-husk')!.bodySource);
  const take: DreamLook = JSON.parse(readFileSync('public/assets/character-skin-lab/mauler-iron-husk.json', 'utf8'));
  const archive = take.actor;
  const part = pose.regions.findIndex(r => r.limb === 'torso');
  const origin = body.bones.get('spine')!.head;
  const socket: Vec3 = [-.124, 1.56, .489]; // spine|socket in iron.py
  const hips: Vec3 = [-4.78, .79, -4.70];
  const lean = qFromAxisAngle([1, 0, 0], .20);
  const swing = (p: Vec3) => add(hips, qRotate(lean, sub(p, origin)));
  poseMaulerSpine(pose, body, { names: ['hips', 'chest'], points: [hips, swing(body.bones.get('spine')!.tail)] }, 0);

  const data = new Float32Array(FRAME_FLOATS);
  packMotion(data, [{ ...pose, id: archive.id, husk: true }], [archive], true);
  const start = 36 + part * 16;
  const inverse = Array.from(data.slice(start + 8, start + 12)) as Quat;
  const local = qRotate(inverse, sub(swing(socket), pose.regions[part]!.center));
  const projected = add(local, [data[start + 4]!, data[start + 5]!, data[start + 6]!]);
  const expected = add(socket, [-4.8, 0, -7.25]);
  projected.forEach((v, i) => expect(v).toBeCloseTo(expected[i]!, 5));
});
