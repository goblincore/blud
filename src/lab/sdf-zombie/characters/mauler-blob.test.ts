// src/lab/sdf-zombie/characters/mauler-blob.test.ts
//
// Pin the Mauler's silhouette, open bite and budget independently of the baked surface.

import { expect, it } from 'vitest';
import { makeActorMotion } from '../actor';
import { buildFromBlob } from '../body-normal-bake/regions';
import { characterEntry } from '../character-registry';
import { sdBody } from '../validate';

const entry = characterEntry('mauler');
const body = buildFromBlob(entry.src);

it('keeps the muscle bake and kit outside the marched body', () => {
  expect(body.errors).toEqual([]);
  expect(body.prims.length).toBeLessThanOrEqual(40);
  expect(entry.bodyNormal?.url).toContain('mauler-body-n.png');
  expect(entry.kit).toContain('mauler-kit.gltf');
  expect(entry.profile.gait.walk.armStyle).toBe('swing');
  expect(makeActorMotion(body, { seed: 7 }).motionJoints).not.toBeNull();
});

it('leaves air between the jaws and hooks the wrists in front of the elbows', () => {
  expect(sdBody([0, 1.18, .76], body)).toBeLessThan(0);
  expect(sdBody([0, 1.07, .76], body)).toBeGreaterThan(.035);
  expect(sdBody([0, .96, .76], body)).toBeLessThan(0);
  for (const side of ['l', 'r']) {
    const { head, tail } = body.bones.get('foreArm.' + side)!;
    expect(tail[2] - head[2]).toBeGreaterThan(.28);
    expect(Math.abs(tail[0])).toBeLessThan(Math.abs(head[0]));
  }
});

it('keeps Iron hunched above its skull, with clear wrists and an open bite', () => {
  const iron = characterEntry('mauler-iron');
  const model = buildFromBlob(iron.src);
  expect(model.errors).toEqual([]);
  expect(model.prims.length).toBeLessThanOrEqual(43);
  expect(model.prims.filter(p => p.glow)).toHaveLength(2);
  expect(sdBody([0, 1.68, .10], model)).toBeLessThan(0);
  expect(sdBody([0, 1.18, .76], model)).toBeLessThan(0);
  expect(sdBody([0, 1.07, .76], model)).toBeGreaterThan(.025);
  expect(sdBody([0, .96, .76], model)).toBeLessThan(0);
  for (const side of ['l', 'r']) {
    const wrist = model.bones.get('foreArm.' + side)!.tail;
    expect(Math.abs(wrist[0])).toBeGreaterThan(.52);
    expect(wrist[1]).toBeLessThan(.67);
  }
  expect(iron.bodyNormal?.url).toContain('mauler-iron-body-n.png');
  expect(iron.kit).toContain('mauler-iron-kit.gltf');
  expect(makeActorMotion(model, { seed: 7 }).motionJoints).not.toBeNull();
});
