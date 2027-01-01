// src/lab/sdf-zombie/characters/kiln-blob.test.ts
//
// The kiln (kiln.blob, kiln.ts): a second imp that is plainly not the first one. Bigger and fleshier, on his feet most of the
// time, down on his hands for short rushes. Whether he reads is a question for frames; this pins what those rest on.
import { describe, expect, it } from 'vitest';
import kilnSrc from './kiln.blob?raw';
import impSrc from './imp.blob?raw';
import { parseBlob } from '../blob-parse';
import { compileBlob, compileFace } from '../blob-compile';
import { buildBody } from '../build-body';
import { bindRig } from '../rig-bind';
import { characterEntry } from '../character-registry';
import { emptyActorSignals } from '../actor';
import { makeMotionJoints, makeMotionState, stepMotion } from '../motion';
import type { StalkCommand } from '../motion/stalker';
import { KILN_PROFILE } from '../motion-profile';
import { FIREBALL } from '../fireball';
import { KILN_BALL, KILN_FORM, KILN_STALK } from '../kiln';
import { makeStalkBrain, stepStalkBrain, type StalkInput } from '../stalk-brain';
import { makeRng } from '../wander';
import { len, sub } from '../vec';
import type { Vec3 } from '../types';

const built = (src: string) => { const doc = parseBlob(src); return buildBody(compileBlob(doc, compileFace(doc))); };
const kiln = built(kilnSrc), imp = built(impSrc);
const JOINTS = makeMotionJoints(kiln, bindRig(kiln).rig.restPose)!;
const at = (pose: readonly Vec3[], n: string) => pose[JOINTS.index[n as 'chest']]!;
/** The thickest piece of flesh on those bones: what the eye takes for a limb's size. */
const widest = (b: typeof kiln, bone: RegExp) => Math.max(...b.prims.filter(p => p.bone && bone.test(p.bone)).map(p => Math.max(p.radius, p.radiusB ?? 0)));

function play(beats: { sec: number; cmd: (p: number) => StalkCommand; speed?: number }[], hz = 60) {
  let state = makeMotionState(3, [0, 0, 0]);
  const rng = makeRng(5), out: { pose: Vec3[]; root: Vec3; beat: number }[] = [];
  let points = JOINTS.base.map(p => ({ pos: p, prev: p, pinned: false }));
  beats.forEach((b, beat) => {
    const n = Math.round(b.sec * hz);
    for (let i = 0; i < n; i++) {
      const cmd = b.cmd((i + 1) / n), walks = cmd.mode === 'prowl' && (b.speed ?? 0) > 0;
      state = { ...state, wander: { ...state.wander, target: walks ? [0, 0, 60] : null } };
      if (cmd.mode === 'air') state.wander.pos = [state.wander.pos[0] + cmd.vel![0] / hz, 0, state.wander.pos[2] + cmd.vel![2] / hz];
      const r = stepMotion(state, JOINTS, { enabled: true, wander: walks, profile: KILN_PROFILE, stalk: cmd },
        { ...emptyActorSignals(), dt: 1 / hz, cruiseScale: (b.speed ?? 0) / KILN_PROFILE.cruise }, points, { minX: -90, maxX: 90, minZ: -90, maxZ: 90 }, rng);
      state = r.state;
      points = r.frame.restPose.map((p, k) => ({ pos: p, prev: points[k]!.pos, pinned: false }));
      out.push({ pose: r.frame.restPose.map(p => [...p] as Vec3), root: [...state.wander.pos] as Vec3, beat });
    }
  });
  return out;
}
const WALK = { sec: 2.5, cmd: () => ({ mode: 'prowl', phase: 0 }) as StalkCommand, speed: KILN_STALK.upright!.pace };
const RUSH = { sec: 1, cmd: () => ({ mode: 'prowl', phase: 0, fours: true }) as StalkCommand, speed: KILN_STALK.run };
const THROW = { sec: KILN_STALK.throw.sec, cmd: (p: number) => ({ mode: 'throw', phase: p }) as StalkCommand };
const LEAP = [{ sec: 0.5, cmd: (p: number) => ({ mode: 'load', phase: p }) as StalkCommand },
  { sec: 0.6, cmd: (p: number) => ({ mode: 'air', phase: p, vel: [0, 0, 7], rise: 0.6, sec: 0.6 }) as StalkCommand },
  { sec: 0.6, cmd: (p: number) => ({ mode: 'land', phase: p }) as StalkCommand }];

describe('the kiln\'s body', () => {
  it('builds clean and is fleshier than the imp wherever the brief asked', () => {
    expect(kiln.errors).toEqual([]);
    for (const part of [/^spine/, /^upperArm/, /^foreArm/, /^thigh/]) expect(widest(kiln, part) / widest(imp, part), String(part)).toBeGreaterThan(1.2);
  });

  it('is a stalker like the imp, with his own form, temper and ball', () => {
    const p = characterEntry('kiln').profile;
    expect(p.stalker && p.throws).toBe('fireball');
    expect(p.stalkerForm).toBe(KILN_FORM);
    expect(p.stalkTuning).toBe(KILN_STALK);
    expect(KILN_BALL.damage).toBeGreaterThan(FIREBALL.playerDamage);
  });
});

describe('how he moves', () => {
  it('walks on his hind legs, goes down on his hands to rush, and gets up again', () => {
    const f = play([WALK, RUSH, WALK]), last = (b: number) => f.filter(x => x.beat === b).at(-1)!.pose;
    const rise = (p: Vec3[]) => at(p, 'chest')[1] - at(p, 'hips')[1];
    for (const beat of [0, 2]) { expect(rise(last(beat))).toBeGreaterThan(0.25); expect(Math.min(at(last(beat), 'handL')[1], at(last(beat), 'handR')[1])).toBeGreaterThan(0.5); }
    expect(rise(last(1))).toBeLessThan(0.12);
    expect(Math.min(at(last(1), 'handTipL')[1], at(last(1), 'handTipR')[1])).toBeLessThan(0.2);
  });

  it('keeps every bone its own length and every joint above the floor, through all of it', () => {
    const bones = [['hipL', 'kneeL'], ['kneeL', 'footL'], ['footL', 'toeL'], ['shoulderL', 'elbowL'], ['elbowL', 'handL'], ['handL', 'handTipL'],
      ['hipR', 'kneeR'], ['kneeR', 'footR'], ['shoulderR', 'elbowR'], ['elbowR', 'handR'], ['hips', 'chest'], ['chest', 'neck'], ['neck', 'head']] as const;
    for (const { pose, beat } of play([WALK, THROW, RUSH, ...LEAP, WALK])) {
      for (const [a, b] of bones) expect(Math.abs(len(sub(at(pose, a), at(pose, b))) - len(sub(at(JOINTS.base, a), at(JOINTS.base, b)))), `${a}-${b} in beat ${beat}`).toBeLessThan(2e-3);
      pose.forEach((p, i) => expect(p[1], `${JOINTS.names[i]} in beat ${beat}`).toBeGreaterThan(-0.02));
    }
  });

  it('stands under a 2.4 m ceiling, raised fist and horns and all', () => {
    // The horn tips stand 0.30 m over the head joint and the claws 0.13 m past the hand's tip (kiln-kit).
    for (const { pose } of play([WALK, THROW])) {
      expect(at(pose, 'head')[1] + 0.3).toBeLessThan(2.35);
      expect(at(pose, 'handTipR')[1] + 0.13).toBeLessThan(2.4);
    }
  });
});

describe('how he hunts', () => {
  function hunt(sec: number, seed: number) {
    let brain = makeStalkBrain(KILN_STALK), x = 0, z = 9, upright = 0, longest = 0, down = 0, fired = 0;
    const seen = new Set<string>(), rng = makeRng(seed), dt = 1 / 60;
    for (let i = 0; i < sec * 60; i++) {
      const input: StalkInput = { dt, self: { x, z, yaw: Math.PI }, player: { x: 6 * Math.sin(i / 300), z: 0, facing: 0, busy: false },
        alerted: false, sight: true, roll: rng(), roll2: rng(), clear: () => true, arm: true };
      const out = stepStalkBrain(brain, input, KILN_STALK);
      brain = out.brain; seen.add(brain.state); if (out.fire) fired++;
      if (out.advance) { x += out.advance[0]; z += out.advance[2]; }
      else if (out.target && !out.halt) {
        const d = Math.hypot(out.target[0] - x, out.target[2] - z), s = Math.min(d, out.speed * dt);
        if (d > 1e-6) { x += (out.target[0] - x) / d * s; z += (out.target[2] - z) / d * s; }
      }
      const c = out.command, low = !!c && ((c.mode === 'prowl' && c.fours) || c.mode === 'load' || c.mode === 'air' || c.mode === 'land');
      if (low) { down += dt; longest = Math.max(longest, down); } else { down = 0; upright += dt; }
    }
    return { share: upright / sec, longest, seen, fired };
  }

  it('is on his feet at least three quarters of the time, and never down for long', () => {
    for (const seed of [1, 2, 3, 4]) {
      const h = hunt(60, seed);
      expect(h.share, `seed ${seed}`).toBeGreaterThan(0.75);
      expect(h.longest, `seed ${seed}`).toBeLessThan(3);
      for (const s of ['rush', 'throw', 'load', 'air']) expect(h.seen.has(s), `${s}, seed ${seed}`).toBe(true);
      expect(h.fired).toBeGreaterThan(4);
    }
  });
});
