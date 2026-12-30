// src/lab/sdf-zombie/characters/windlass-blob.test.ts
//
// Pin Windlass's opposing arm silhouettes, ram attachment and heavy stride.

import { expect, it } from 'vitest';
import { emptyActorSignals, makeActorMotion, stepActorMotion } from '../actor';
import { buildFromBlob } from '../body-normal-bake/regions';
import { characterEntry } from '../character-registry';
import { motionProfileFor } from '../motion-profile';
import { applyRig, headQuatOf } from '../rig-bind';
import { sdBody } from '../validate';
import { dot, qRotate } from '../vec';
import { headingDir, makeRng } from '../wander';
import { windlassKitHead } from '../windlass';
import { bodyColourEnabled } from '../webgpu/march/body-colour-flag';

it('leaves a gap between the jaw arcades and lifts the sling clear of the abdomen', () => {
  const body = buildFromBlob(characterEntry('windlass-yoke').src);
  expect(sdBody([0,1.741,.609], body)).toBeGreaterThan(.03);
  expect(sdBody([0,1.644,.60], body)).toBeLessThan(0);
  expect(sdBody([0,1.84,.60], body)).toBeLessThan(0);
  expect(sdBody([0,1.10,.31], body)).toBeLessThan(0);
  expect(sdBody([0,1.29,.368], body)).toBeGreaterThan(0);
});

it('keeps an open bite between the two banks of teeth on Bore', () => {
  const body = buildFromBlob(characterEntry('windlass-bore').src);
  expect(sdBody([0,1.75,.72], body)).toBeGreaterThan(.06);
  expect(sdBody([0,1.60,.68], body)).toBeLessThan(0);
  expect(sdBody([0,1.91,.66], body)).toBeLessThan(0);
});

for (const name of ['windlass', 'windlass-yoke', 'windlass-bore', 'windlass-bristle', 'windlass-raker', 'windlass-orb', 'windlass-iris', 'windlass-augur'] as const) {
  const entry = characterEntry(name);
  const body = buildFromBlob(entry.src);

  it(name + ' keeps the authored eye lights and a small field with a lit relief atlas in both views', () => {
    expect(body.errors).toEqual([]);
    expect(body.prims.length).toBeLessThanOrEqual(name === 'windlass' ? 48 : 64);
    expect(body.prims.filter(p => p.glow)).toHaveLength(windlassKitHead(name) ? 0 : 2);
    expect(entry.bodyNormal?.url).toContain(name + '-body-n.png');
    expect(entry.kit).toContain(name + '-kit.gltf');
    expect(bodyColourEnabled('?spawn=' + name)).toBe(true);
    expect(bodyColourEnabled('?character=' + name)).toBe(true);
  });

  it(name + ' seats the press around a thin core and leaves a palm on the opposite wrist', () => {
    // The forward-tilted cannon has its own graft axis. Keep the flesh
    // inside the chamber so the guides stay clear of the skin.
    if (name !== 'windlass' && name !== 'windlass-yoke') {
      expect(sdBody([-.72,1.02,.49], body)).toBeLessThan(0);
      expect(sdBody([-.868,1.02,.49], body)).toBeGreaterThan(.07);
    } else {
      expect(sdBody([-.733,.87,.352], body)).toBeGreaterThan(.05);
      expect(sdBody([-.606,.87,.352], body)).toBeLessThan(0);
    }
    expect(sdBody([.712,.87,.352], body)).toBeLessThan(0);
    expect(motionProfileFor(name)).toBe(entry.profile);
    expect(entry.profile.armWeapon?.side).toBe('R');
    expect(entry.profile.gait.walk.armStyle).toBe('reach');
  });

  it(name + ' lifts both feet and keeps the wrists outside the waist during a walk', () => {
    const motion = makeActorMotion(body, { seed: 7 });
    const joints = motion.motionJoints!.index;
    const rng = makeRng(7);
    const profile = entry.profile;
    const lift = { L: 0, R: 0 };
    for (let frame = 0; frame < 180; frame++) {
      stepActorMotion(motion, {
        current: body, dt: 1/60, wander: false, armStyle: undefined,
        headingFollow: 1, gazeFollow: 1, bounds: { minX: -5, maxX: 5, minZ: -5, maxZ: 5 },
        rng, signals: emptyActorSignals(), profile, forceSpeed: profile.cruise,
      });
      for (const side of ['L','R'] as const) {
        const point = (index: number) => motion.bound.rig.points[index]!.pos;
        const ankle = point(joints[`foot${side}`]!);
        const wrist = point(joints[`hand${side}`]!);
        lift[side] = Math.max(lift[side], ankle[1]);
        expect(Math.abs(wrist[0])).toBeGreaterThan(.39);
      }
    }
    for (const peak of Object.values(lift)) expect(peak).toBeGreaterThan(.22);
  });
}

it('keeps the Iris pupil facing along the walk after a quarter turn', () => {
  const entry = characterEntry('windlass-iris');
  const body = buildFromBlob(entry.src);
  const motion = makeActorMotion(body, { seed: 7 });
  const rng = makeRng(7);
  for (const heading of [0, Math.PI / 2]) {
    motion.motionState!.wander.heading = heading;
    for (let frame = 0; frame < 150; frame++) {
      stepActorMotion(motion, {
        current: body, dt: 1/60, wander: false, armStyle: undefined,
        headingFollow: 1, gazeFollow: 1, bounds: { minX: -5, maxX: 5, minZ: -5, maxZ: 5 },
        rng, signals: emptyActorSignals(), profile: entry.profile, forceSpeed: entry.profile.cruise,
      });
      if (frame < 75) continue; // Let the body turn, then check a complete stomp cycle.
      const gaze = qRotate(headQuatOf(motion.bound, motion.lastBodyYaw)!, [0, 0, 1]);
      expect(dot(gaze, headingDir(heading))).toBeGreaterThan(Math.cos(12 * Math.PI / 180));
    }
  }
});

it.each(['windlass-yoke', 'windlass-bore'])('%s keeps the chin in front of the chest during a hook', name => {
  const entry = characterEntry(name);
  const body = buildFromBlob(entry.src);
  const chin = body.prims.findIndex(p => p.limb === 'head' && p.a[1] < 1.66 && p.a[2] > .53);
  expect(chin).toBeGreaterThanOrEqual(0);
  // Match the held hook in the orbit lab, after settling into the walk.
  for (const phase of [.45, .5]) {
    const motion = makeActorMotion(body, { seed: 7 });
    const rng = makeRng(7);
    for (let frame = 0; frame < 152; frame++) {
      stepActorMotion(motion, {
        current: body, dt: 1/60, wander: false, armStyle: undefined,
        headingFollow: 1, gazeFollow: 1, bounds: { minX: -5, maxX: 5, minZ: -5, maxZ: 5 },
        rng, signals: emptyActorSignals(), profile: entry.profile, forceSpeed: entry.profile.cruise,
        ...(frame >= 122 ? { attack: { phase, side: 'R' as const, variant: 'hook' as const } } : {}),
      });
    }
    const posed = applyRig(body, motion.bound);
    const torso = { ...posed, prims: posed.prims.filter(p => p.limb === 'torso') };
    expect(sdBody(posed.prims[chin]!.a, torso)).toBeGreaterThan(.02);
  }
});
