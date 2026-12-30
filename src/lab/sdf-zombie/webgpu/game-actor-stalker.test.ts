// src/lab/sdf-zombie/webgpu/game-actor-stalker.test.ts
//
// The stalker (the imp) dies from the pose he is in: he is never pulled upright, and he keeps the speed he had.
import { describe, expect, it } from 'vitest';
import { buildBody, DEFAULT_BUILD_OPTS } from '../build-body';
import { parseBlob } from '../blob-parse';
import { compileBlob } from '../blob-compile';
import impSrc from '../characters/imp.blob?raw';
import { createZombieActor } from './game-actor';
import { makeStalkerMind } from './enemy-mind';
import { IMP_PROFILE } from '../motion-profile';
import { translateBody } from '../translate';
import type { Vec3 } from '../types';

const stubView = () => ({ setRootShift: () => {}, update: () => {}, setHeadRotation: () => {}, setTime: () => {} });
const built = buildBody(compileBlob(parseBlob(impSrc)), DEFAULT_BUILD_OPTS, {});

function spawn(start: Vec3) {
  return createZombieActor({
    id: 1, room: 1, body: translateBody(built, start), view: stubView() as never, start, seed: 4, profile: IMP_PROFILE, mind: makeStalkerMind(),
    bounds: { minX: -12, maxX: 12, minZ: -12, maxZ: 12 }, furniture: [],
  } as never);
}

function die(when: (state: string, t: number) => boolean) {
  const a = spawn([0, 0, -5]);
  const at = (n: string) => a.rigJoints().points[a.rigJoints().names.indexOf(n as never)]!;
  let t = 0, last = at('chest'), vel: Vec3 = [0, 0, 0];
  for (; t < 30 && !when(a.debug().state, t); t += 1 / 60) {
    a.setBrainInput({ x: 0, z: 0, visible: true } as never, true);
    a.step(1 / 60);
    const c = at('chest'); vel = [(c[0] - last[0]) * 60, 0, (c[2] - last[2]) * 60]; last = [...c] as Vec3;
  }
  expect(t).toBeLessThan(30);
  const from = [...at('chest')] as Vec3;
  a.blast({ wounds: [], meterCredit: 0, reaction: 'none', forceCollapse: true } as never);
  const chest: Vec3[] = [];
  for (let i = 0; i < 90; i++) { a.step(1 / 60); chest.push([...at('chest')] as Vec3); }
  return { from, vel, chest };
}

/** Where a rig joint is now. */
const joint = (a: ReturnType<typeof spawn>, n: string) => a.rigJoints().points[a.rigJoints().names.indexOf(n as never)]!;
function hunt(a: ReturnType<typeof spawn>, sec: number, each: () => void) {
  for (let i = 0; i < sec * 60; i++) { a.setBrainInput({ x: 0, z: 0, visible: true } as never, true); a.step(1 / 60); each(); }
}

describe('the stalker in one piece', () => {
  it('keeps his limbs on his trunk wherever in the level he spawns', () => {
    for (const start of [[4.8, 0, -4.7], [-4.7, 0, 4.8], [9, 0, 0]] as Vec3[]) {
      const a = spawn(start);
      hunt(a, 3, () => {
        for (const [from, to] of [['hips', 'hipL'], ['hips', 'hipR'], ['chest', 'shoulderL'], ['chest', 'shoulderR']]) {
          const p = joint(a, from!), q = joint(a, to!);
          expect(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]), `${to} at ${start}`).toBeLessThan(0.35);
        }
      });
    }
  });

  it('with both arms shot off goes down on his chest: nothing holds his shoulders up', () => {
    const a = spawn([0, 0, -5]);
    hunt(a, 1, () => {});
    a.debugSever('armL', 'full'); a.debugSever('armR', 'full');
    let ran = 0, high = 0;
    hunt(a, 1, () => {});
    hunt(a, 5, () => { if (a.debug().state === 'rush') { ran++; high = Math.max(high, joint(a, 'chest')[1]); } });
    expect(ran).toBeGreaterThan(30);
    expect(high).toBeLessThan(0.45);
  });
});

describe('the stalker dies from where he is', () => {
  it('on all fours: he drops, never standing up first', () => {
    const { from, chest } = die((_, t) => t > 0.5);
    expect(Math.max(...chest.map(c => c[1]))).toBeLessThan(from[1] + 0.04);
    expect(chest.at(-1)![1]).toBeLessThan(0.35);
  });

  it('out of a leap: he falls on along it, and does not swing upright in the air', () => {
    let air = 0;
    const { from, vel, chest } = die(state => state === 'air' && ++air > 12);
    const v = Math.hypot(vel[0], vel[2]), went = (chest[89]![0] - from[0]) * vel[0] / v + (chest[89]![2] - from[2]) * vel[2] / v;
    expect(v).toBeGreaterThan(4);
    expect(went).toBeGreaterThan(0.6);
    expect(Math.max(...chest.map(c => c[1]))).toBeLessThan(from[1] + 0.25);
    expect(chest.at(-1)![1]).toBeLessThan(0.35);
  });
});
