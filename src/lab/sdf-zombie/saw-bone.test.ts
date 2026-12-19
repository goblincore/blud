// src/lab/sdf-zombie/saw-bone.test.ts
//
// Exercises the saw's advancing edge on the game zombie, including the gaps between bones.
import { expect, it } from 'vitest';
import { compileBlob, compileFace } from './blob-compile';
import { parseBlob } from './blob-parse';
import { buildBody } from './build-body';
import zombie from './characters/zombie.blob?raw';
import { forcedSplit, splitWarpOf } from './head-split';
import { applyRig, bindRig } from './rig-bind';
import { sawHitsBone } from './saw-bone';
import type { Vec3 } from './types';
import { sdPrimitive } from './validate';
import { add, lerp } from './vec';

const doc = parseBlob(zombie);
const body = buildBody(compileBlob(doc, compileFace(doc)));
const arm = body.prims.findIndex(p => p.bone === 'foreArm.l');
const skull = body.prims.findIndex(p => p.bone === 'skull');
const torso = body.prims.findIndex(p => p.limb === 'torso');
const bar: Vec3 = [0, 0, -1], across: Vec3 = [1, 0, 0], up: Vec3 = [0, 1, 0];

it('loads and releases as the edge crosses a moving forearm', () => {
  const bound = bindRig(body);
  const wrist = bound.rig.points[bound.binding[arm]!.b.point]!;
  wrist.pos = add(wrist.pos, [0.2, 0.07, 0]);
  const posed = applyRig(body, bound);
  const p = posed.prims[arm]!;
  const skin = add(lerp(p.a, p.b, 0.5), [0, 0, p.radius]);
  const probe = (depth: number) => sawHitsBone(posed, arm, skin, bar, across, depth);
  expect(probe(0.02)).toBe(false);
  expect(probe(0.045)).toBe(true);
  expect(probe(0.08)).toBe(false);
  expect(sawHitsBone(body, arm, skin, bar, across, 0.045)).toBe(false);
});

it('catches the skull early and lets a vertical blade run through the opened gap', () => {
  const point: Vec3 = [0, 1.64, 0.213];
  expect(sawHitsBone(body, skull, point, bar, up, 0.02)).toBe(true);
  const split = splitWarpOf(forcedSplit('middle', 0, 0, 1)!, {
    centre: body.prims[skull]!.a, radius: 0.137, quat: [0, 0, 0, 1],
  });
  expect(sawHitsBone({ ...body, split }, skull, point, bar, up, 0.02)).toBe(false);
});

it('feels the sternum and ribs, with space for the teeth to run between ribs', () => {
  expect(sawHitsBone(body, torso, [0, 1.28, 0.148], bar, across, 0.03)).toBe(true);
  const gap: Vec3 = [0.09, 1.28, 0.134];
  expect(sawHitsBone(body, torso, gap, bar, across, 0.035)).toBe(false);
  expect(sawHitsBone(body, torso, gap, bar, up, 0.035)).toBe(true);
});

it('passes through gut tissue without bone resistance', () => {
  const gut: Vec3 = [0, 1.09, 0.139];
  expect(body.bonePrims.some(p => p.op === 'organ' && sdPrimitive(add(gut, [0, 0, -0.08]), p) <= 0)).toBe(true);
  expect(sawHitsBone(body, torso, gut, bar, across, 0.08)).toBe(false);
});

it('excludes severed bones, dead targets and other clusters behind the cut', () => {
  const skin: Vec3 = [0, 1.28, 0.148];
  const probe = (b: typeof body, target = torso) => sawHitsBone(b, target, skin, bar, across, 0.03);
  expect(probe(body, arm)).toBe(false);
  expect(probe(body, -1)).toBe(false);
  expect(probe({ ...body, bonePrims: body.bonePrims.map(b => ({ ...b, dead: true })) })).toBe(false);
  expect(probe({ ...body, prims: body.prims.map(p => ({ ...p, dead: true })) })).toBe(false);
  expect(probe({ ...body, clusters: body.clusters.map(c => ({ ...c, alive: false })) })).toBe(false);
});
