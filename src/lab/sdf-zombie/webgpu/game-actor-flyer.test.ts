// src/lab/sdf-zombie/webgpu/game-actor-flyer.test.ts
//
// The flyer (the homunculus) as an actor: it stays one rigid skull in the air, its charge lands once, and a blow ends it.
import { describe, expect, it } from 'vitest';
import { buildBody, DEFAULT_BUILD_OPTS } from '../build-body';
import { parseBlob } from '../blob-parse';
import { compileBlob } from '../blob-compile';
import homunculusSrc from '../characters/homunculus.blob?raw';
import { createZombieActor } from './game-actor';
import { makeFlyerMind } from './enemy-mind';
import { HOMUNCULUS_PROFILE } from '../motion-profile';
import { translateBody } from '../translate';
import { skinnedTraceField } from '../body-field';
import { sdBody } from '../validate';
import { GRAPESHOT, traceProjectile } from './game-weapon';
import type { Vec3 } from '../types';

const stubView = () => ({ setRootShift: () => {}, update: () => {}, setHeadRotation: () => {}, setTime: () => {} });
const built = buildBody(compileBlob(parseBlob(homunculusSrc)), DEFAULT_BUILD_OPTS, {});

function spawn(start: Vec3) {
  return createZombieActor({
    id: 1, room: 1, body: translateBody(built, start), view: stubView() as never, start, seed: 4, profile: HOMUNCULUS_PROFILE, mind: makeFlyerMind(),
    bounds: { minX: -12, maxX: 12, minZ: -12, maxZ: 12 }, furniture: [],
  } as never);
}
type Actor = ReturnType<typeof spawn>;
const joint = (a: Actor, n: string): Vec3 => a.rigJoints().points[a.rigJoints().names.indexOf(n as never)]! as Vec3;
const gap = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
function hunt(a: Actor, sec: number, each: () => void = () => {}) {
  for (let i = 0; i < sec * 60; i++) { a.setBrainInput({ x: 0, z: 0, visible: true } as never, true); a.step(1 / 60); each(); }
}

describe('the flyer as an actor', () => {
  it('flies: off the floor, in one piece, through every state', () => {
    const a = spawn([0, 0, -5]), rest = gap(joint(a, 'pelvis'), joint(a, 'head')), states = new Set<string>();
    let low = Infinity;
    hunt(a, 20, () => {
      states.add(a.debug().state);
      low = Math.min(low, joint(a, 'pelvis')[1]);
      expect(Math.abs(gap(joint(a, 'pelvis'), joint(a, 'head')) - rest)).toBeLessThan(0.01);
      // The chain never lets go of the skull.
      expect(gap(joint(a, 'pelvis'), joint(a, 'hem'))).toBeLessThan(0.4);
    });
    expect(low).toBeGreaterThan(0.5);
    for (const s of ['drift', 'windup', 'charge', 'recover']) expect(states).toContain(s);
  });

  it('shows its fire where its skull is', () => {
    const a = spawn([0, 0, -5]);
    hunt(a, 4, () => expect(gap(a.flight!()!.at, joint(a, 'pelvis'))).toBeLessThan(0.1));
  });

  it('is done for by any blast that reaches it, and then flies no more', () => {
    const a = spawn([0, 0, -5]);
    hunt(a, 2);
    a.blast({ wounds: [], meterCredit: 0.8, reaction: 'none' } as never);
    hunt(a, 0.5);
    expect(a.motionFrame()?.collapsed).toBe(true);
    expect(a.flight!()).toBeNull();
  });

  it('is hit on its skull and not in the air beside it', () => {
    const SKIN = 0.07, field = skinnedTraceField(built, GRAPESHOT.hitEps, SKIN);
    const c = built.prims.find(p => p.op === 'add')!.a;
    const shot = (off: number) => traceProjectile([c[0] + off, c[1], c[2] + 2], [c[0] + off, c[1], c[2] - 2], field);
    expect(shot(0)).not.toBeNull();
    for (const off of [0.25, 0.4, 0.8, 1.3]) for (const s of [-1, 1]) expect(shot(s * off), `${s * off} m aside`).toBeNull();
    const hit = shot(0)!;
    expect(Math.abs(sdBody(hit, built) - SKIN)).toBeLessThan(0.012);
  });
});
