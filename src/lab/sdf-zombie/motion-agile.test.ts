// src/lab/sdf-zombie/motion-agile.test.ts
//
// The agile soldier: recoil that settles without ringing, velocity steering, the run, and the upper-body hold.
import { describe, expect, it } from 'vitest';
import { makeActorMotion, emptyActorSignals } from './actor';
import { buildBody } from './build-body';
import { compileBlob } from './blob-compile';
import { parseBlob } from './blob-parse';
import soldierSrc from './characters/soldier.blob?raw';
import { AGILE, steerVelocity } from './motion/agile';
import { GUN_RECOIL, makeGunRecoil, stepGunRecoil, type RecoilChannel } from './motion/gun-recoil';
import { makeStumble, offBalance, stepStumble, stumblePose, type StumbleHit } from './motion/stumble';
import { stepMotion, type MotionConfig, type MotionSignals } from './motion';
import { SOLDIER_PROFILE } from './motion-profile';
import { STANDING_RIG } from './motion/tuning';
import { stepRig } from './rig';
import { stepSoldierFootwork, type SoldierFootwork } from './soldier-footwork';
import { PACE, soldierPace } from './soldier-pace';
import { headingDir, makeRng } from './wander';
import { dot, len, qRotate, sub } from './vec';
import type { FirePose } from './soldier-poses';
import { gunPoint, GUN_GRIP } from './carry';
import type { Vec3 } from './types';

const BOUNDS = { minX: -40, maxX: 40, minZ: -40, maxZ: 40 };

describe('gun recoil', () => {
  const trace = (channel: RecoilChannel, hz: number, shots: number[], secs = 1.2) => {
    let r = makeGunRecoil();
    const out: number[] = [];
    for (let i = 0; i < secs * hz; i++) {
      r = stepGunRecoil(r, 1 / hz, shots.includes(i));
      out.push(r.x[channel]);
    }
    return out;
  };

  it('is zero on the firing tick, then never swings past rest', () => {
    for (const c of ['arm', 'twist', 'trunk', 'head', 'hips'] as const) {
      const t = trace(c, 60, [0]);
      expect(t[0]).toBe(0);
      expect(Math.min(...t)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...t)).toBeGreaterThan(GUN_RECOIL[c].peak * 0.7);
      expect(t.at(-1)!).toBeLessThan(GUN_RECOIL[c].peak * 0.01);
    }
  });

  it('travels from the arm down to the hips', () => {
    const peak = (c: RecoilChannel) => { const t = trace(c, 240, [0]); return t.indexOf(Math.max(...t)); };
    expect(peak('arm')).toBeLessThan(peak('twist'));
    expect(peak('twist')).toBeLessThan(peak('trunk'));
    expect(peak('trunk')).toBeLessThan(peak('hips'));
  });

  it('is the same kick at 30 and 120 Hz', () => {
    const slow = trace('trunk', 30, [0]), fast = trace('trunk', 120, [0]);
    slow.forEach((x, i) => expect(x).toBeCloseTo(fast[i * 4]!, 6));
  });

  it('varies from round to round, the same way every time', () => {
    const peaks = (shots: number[]) => { const t = trace('trunk', 60, shots, 4); return shots.map(s => Math.max(...t.slice(s, s + 50))); };
    const a = peaks([0, 60, 120]);
    expect(new Set(a.map(x => x.toFixed(4))).size).toBe(3);
    expect(peaks([0, 60, 120])).toEqual(a);
  });
});

describe('steering', () => {
  it('reaches a run in under half a second and pulls up on the spot he was sent to', () => {
    let pos: Vec3 = [0, 0, 0], vel: Vec3 = [0, 0, 0], reached = Infinity, far = 0;
    for (let i = 0; i < 240; i++) {
      vel = steerVelocity(vel, pos, [0, 0, 5], 3.1, 1 / 60);
      pos = [pos[0] + vel[0] / 60, 0, pos[2] + vel[2] / 60];
      if (len(vel) > 3) reached = Math.min(reached, i / 60);
      far = Math.max(far, pos[2]);
    }
    expect(reached).toBeLessThan(0.5);
    expect(far).toBeLessThan(5.05);
    expect(pos[2]).toBeGreaterThan(4.8);
  });

  it('never changes velocity faster than his legs can', () => {
    let vel: Vec3 = [0, 0, 3];
    for (let i = 0; i < 60; i++) {
      const next = steerVelocity(vel, [0, 0, 0], i < 30 ? [5, 0, 0] : null, 3.1, 1 / 60);
      expect(len(sub(next, vel))).toBeLessThanOrEqual(AGILE.brake / 60 + 1e-9);
      vel = next;
    }
    expect(len(vel)).toBe(0);
  });
});

describe('agile footwork', () => {
  // A leg out of reach used to hold the body still: a hitch on the first stride, and at a run for good.
  it.each([[0, 1.9], [0, 3.1], [0, -1.9]])('never holds the body back from a standing start (%f, %f m/s)', (vx, vz) => {
    const dt = 1 / 60, full = Math.hypot(vx, vz);
    const hips: [Vec3, Vec3] = [[-0.07, 0.82, 0], [0.07, 0.82, 0]], homes: [Vec3, Vec3] = [[-0.22, 0.13, 0.03], [0.22, 0.13, 0.03]];
    let s: SoldierFootwork | undefined;
    for (let i = 0; i < 180; i++) {
      const share = Math.min(1, (i + 1) * AGILE.accel * dt / full), root: Vec3 = s?.root ?? [0, 0, 0];
      const next = stepSoldierFootwork(s, { fromRoot: root, desiredRoot: [root[0] + vx * share * dt, 0, root[2] + vz * share * dt],
        yaw: 0, feet: s?.feet ?? homes, hips, homes, reach: [0.8, 0.8], lift: [0.07, 0.07], groundY: 0.13, dt, agile: true });
      expect(len(sub(next.root, root)) / dt, `frame ${i}`).toBeGreaterThan(full * share * 0.9);
      s = next;
    }
  });
});

describe('pace', () => {
  const base = { self: { x: 0, z: 0 }, target: [4, 0, 0] as Vec3, halt: false, weaponUp: false,
    player: { x: 0, z: 5 }, hunting: false, easy: false };
  const speeds = SOLDIER_PROFILE.agile!;

  it('runs a long move facing where he is going, and walks a short one facing the player', () => {
    // He turns his way once he is properly under way, so a start cut short does not swing him round and back.
    expect(soldierPace(false, base, speeds)).toEqual({ running: true, runSpeed: speeds.runSpeed });
    expect(soldierPace(true, { ...base, sinceTurn: PACE.turnAfter }, speeds)).toEqual({ running: true, runSpeed: speeds.runSpeed, faceHeading: Math.PI / 2 });
    const walk = soldierPace(false, { ...base, target: [1, 0, 0] }, speeds);
    expect(walk).toEqual({ running: false, runSpeed: speeds.walkSpeed });
  });

  it('keeps running until nearly there, not back and forth over one distance', () => {
    const at = (d: number, was: boolean) => soldierPace(was, { ...base, target: [d, 0, 0] }, speeds).running;
    expect(at(PACE.runFrom - 0.2, false)).toBe(false);
    expect(at(PACE.runFrom - 0.2, true)).toBe(true);
    expect(at(PACE.runUntil - 0.1, true)).toBe(false);
  });

  it('does not run with the gun up, home, or in the player\'s face', () => {
    expect(soldierPace(true, { ...base, weaponUp: true }, speeds).running).toBe(false);
    expect(soldierPace(true, { ...base, easy: true }, speeds).running).toBe(false);
    expect(soldierPace(true, { ...base, player: { x: 1, z: 0 } }, speeds).running).toBe(false);
  });
});

describe('the agile soldier on his own rig', () => {
  const body = buildBody(compileBlob(parseBlob(soldierSrc)));
  const CALM = (dt: number): MotionSignals => ({ ...emptyActorSignals(), dt });
  function play(hz: number, secs: number, cfg: (t: number) => Partial<MotionConfig>, opts: { target?: Vec3; speed?: number; fire?: number[]; hit?: number } = {}) {
    const m = makeActorMotion(body, { seed: 5 }), j = m.motionJoints!;
    let state = m.motionState!, rig = m.bound.rig;
    state.wander = { ...state.wander, target: opts.target ?? null };
    const frames = [];
    for (let i = 0; i < secs * hz; i++) {
      const sig = { ...CALM(1 / hz), cruiseScale: (opts.speed ?? SOLDIER_PROFILE.cruise) / SOLDIER_PROFILE.cruise, fire: !!opts.fire?.includes(i) };
      if (i === opts.hit) sig.shot = { type: 'blast', dirWorld: [0, 0, -1], woundWorld: rig.points[j.index.chest]!.pos, torso: true };
      const r = stepMotion(state, j, { enabled: true, wander: !!opts.target, profile: SOLDIER_PROFILE, faceHeading: 0, ...cfg(i / hz) }, sig, rig.points, BOUNDS, makeRng(5));
      rig = stepRig({ ...rig, restPose: r.frame.restPose, posePins: r.frame.posePins, bodyYaw: r.frame.bodyYaw }, 1 / hz,
        { gravity: r.frame.gravity, restStiffness: STANDING_RIG.restStiffness * r.frame.restPull, damping: .06, iterations: 4 });
      state = r.state;
      frames.push({ state, frame: r.frame, points: rig.points.map(p => p.pos) });
    }
    return { frames, j };
  }

  it.each([30, 60, 120])('covers ground at a run with a planted, unstretched support leg (%i Hz)', hz => {
    const { frames, j } = play(hz, 4, () => ({}), { target: [0, 0, 30], speed: 3.1 });
    expect(frames.at(-1)!.state.wander.pos[2]).toBeGreaterThan(4 * 2.6);
    let stride = 0;
    for (let i = hz; i < frames.length; i++) {
      const { state, points: p } = frames[i]!, was = frames[i - 1]!;
      stride = Math.max(stride, Math.abs(p[j.index.footL]![2] - p[j.index.footR]![2]));
      for (const [n, side] of [[0, 'L'], [1, 'R']] as const) {
        if (state.footwork!.swing?.side === n || was.state.footwork!.swing?.side === n) continue;
        const foot = j.index[`foot${side}`];
        expect(len(sub(p[foot]!, was.points[foot]!))).toBeLessThan(0.02);
        expect(len(sub(p[foot]!, p[j.index[`hip${side}`]]!))).toBeLessThan(j.leg[side][0] + j.leg[side][1] + 0.01);
      }
    }
    expect(stride).toBeGreaterThan(0.6);
  });

  it('swings his shoulders against his hips, in step with his feet', () => {
    const { frames, j } = play(60, 4, () => ({}), { target: [0, 0, 30], speed: 3.1 });
    let against = 0, withFeet = 0, n = 0;
    for (const { points: p, frame } of frames.slice(60)) {
      const ahead = (a: number, b: number) => dot(sub(p[a]!, p[b]!), headingDir(frame.bodyYaw));
      const feet = ahead(j.index.footL, j.index.footR);
      if (Math.abs(feet) < 0.3) continue;
      n++;
      if (ahead(j.index.hipL, j.index.hipR) * feet > 0) withFeet++;
      if (ahead(j.index.shoulderL, j.index.shoulderR) * feet < 0) against++;
    }
    expect(n).toBeGreaterThan(40);
    expect(withFeet / n).toBeGreaterThan(0.95);
    expect(against / n).toBeGreaterThan(0.95);
  });

  it('hunches in combat and stands easy when nothing is up', () => {
    const height = (cfg: Partial<MotionConfig>) => { const { frames, j } = play(60, 2, () => cfg); return frames.at(-1)!.points[j.index.chest]![1]; };
    expect(height({ faceHeading: 0 })).toBeLessThan(height({ faceHeading: undefined }) - 0.05);
  });

  it('takes a burst without his head rocking: back once a round, never forward past the aim', () => {
    const { frames, j } = play(60, 4, () => ({ carryOverride: 'aim' }), { fire: [120, 141, 162] });
    const lean = frames.map(({ points: p }) => p[j.index.head]![2] - p[j.index.footL]![2]);
    const aim = lean[119]!, burst = lean.slice(120);
    expect(aim - Math.min(...burst)).toBeGreaterThan(0.03);
    expect(Math.max(...burst) - aim).toBeLessThan(0.03); // his breathing alone is 2 cm
    const hips = frames.map(({ points: p }) => p[j.index.pelvis]![1]);
    expect(hips[119]! - Math.min(...hips.slice(120))).toBeGreaterThan(0.01);
  });

  it('is in his firing pose before the shot can go off, both hands on a level gun, and steady once there', () => {
    const at = (firePose: FirePose) => {
      const walk = firePose === 'hip';
      const { frames, j } = play(60, 3, t => ({ wander: walk, ...(t >= 1 ? { carryOverride: 'aim', firePose } : {}) }), walk ? { target: [0, 0, 30], speed: 1.5 } : {});
      const shot = frames[89]!, y = (name: 'pelvis' | 'kneeR' | 'footR' | 'toeR' | 'footL') => shot.points[j.index[name]!]![1];
      expect(len(sub(gunPoint(shot.frame.gun!, GUN_GRIP.foreHand), shot.points[j.index.handL]!)), firePose).toBeLessThan(0.01);
      expect(len(sub(gunPoint(shot.frame.gun!, GUN_GRIP.gripHand), shot.points[j.index.handR]!)), firePose).toBeLessThan(0.002);
      const ahead = qRotate(shot.frame.gun!.quat, [0, 0, 1]);
      expect(Math.abs(ahead[0]), firePose).toBeLessThan(0.1);
      expect(Math.abs(ahead[1]), firePose).toBeLessThan(0.04);
      if (!walk) for (const name of ['pelvis', 'kneeR', 'footR', 'footL'] as const)
        expect(len(sub(shot.points[j.index[name]]!, frames.at(-1)!.points[j.index[name]]!)), `${firePose} ${name}`).toBeLessThan(0.03);
      return { pelvis: y('pelvis'), knee: y('kneeR'), foot: y('footR'), toe: y('toeR'), ground: y('footL') };
    };
    const stand = at('stand'), low = at('low'), kneel = at('kneel');
    at('hip');
    expect(stand.pelvis - low.pelvis).toBeGreaterThan(0.2);
    expect(low.pelvis - kneel.pelvis).toBeGreaterThan(0.12);
    // One knee down, that foot up on its toes, the other flat.
    expect(kneel.knee).toBeGreaterThan(0.06);
    expect(kneel.knee).toBeLessThan(0.16);
    expect(kneel.toe).toBeLessThan(kneel.foot - 0.08);
    expect(low.toe).toBeCloseTo(low.foot, 2);
  });

  it('gets up off his knee to move, and loses the pose when he is knocked off balance', () => {
    const { frames, j } = play(60, 3, t => t < 2 ? { carryOverride: 'aim', firePose: 'kneel', wander: false } : {}, { target: [0, 0, -30], speed: 3.1 });
    const height = (i: number) => frames[i]!.points[j.index.pelvis]![1];
    expect(height(150) - height(110)).toBeGreaterThan(0.3);
    expect(frames.at(-1)!.state.wander.pos[2]).toBeLessThan(-1.2);
    for (let i = 121; i < 180; i++) for (const name of ['pelvis', 'head'] as const)
      expect(len(sub(frames[i]!.points[j.index[name]]!, frames[i - 1]!.points[j.index[name]]!)), name).toBeLessThan(0.09);
    const hit = play(60, 2, () => ({ carryOverride: 'aim', firePose: 'kneel' }), { hit: 60 }).frames;
    expect(hit[62]!.state.agile!.taking).toBeNull();
    expect(hit.at(-1)!.state.agile!.taking).toBe('kneel');
  });

  it('keeps both hands on the gun, and comes back from a hit without a snap', () => {
    const { frames, j } = play(60, 5, () => ({ carryOverride: 'aim' }), { hit: 120 });
    const settled = frames.at(-1)!;
    expect(len(sub(gunPoint(settled.frame.gun!, GUN_GRIP.gripHand), settled.points[j.index.handR]!))).toBeLessThan(0.002);
    expect(len(sub(gunPoint(settled.frame.gun!, GUN_GRIP.foreHand), settled.points[j.index.handL]!))).toBeLessThan(0.01);
    expect(frames[125]!.frame.posePins ?? []).not.toContain(j.index.chest);
    expect(settled.frame.posePins).toContain(j.index.chest);
    const back = frames.findIndex((f, i) => i > 125 && f.frame.posePins?.includes(j.index.chest));
    for (const name of ['chest', 'head', 'handR'] as const)
      expect(len(sub(frames[back]!.points[j.index[name]]!, frames[back - 1]!.points[j.index[name]]!)), name).toBeLessThan(0.04);
  });

  it('pulls up out of a run when he is told to halt', () => {
    const { frames } = play(60, 2, t => ({ wander: t < 1 }), { target: [0, 0, 30], speed: 3.1 });
    const z = frames.map(f => f.state.wander.pos[2]);
    const slide = z.at(-1)! - z[59]!;
    expect(slide).toBeGreaterThan(0.1);
    expect(slide).toBeLessThan(0.6);
  });
});

describe('hits as momentum', () => {
  const hit = (p: Partial<StumbleHit> = {}): StumbleHit =>
    ({ dirWorld: [0, 0, -1], level: 'medium', at: { x: 0, y: 0.7 }, left: 1, ...p });
  const play = (hits: Record<number, StumbleHit>, hz = 60, secs = 5) => {
    let s = makeStumble(), back = 0, caught = 0, tier = 'steady';
    const peak = { pitch: 0, roll: 0, twist: 0, nod: 0, buckle: 0 }, poses = [];
    for (let i = 0; i < secs * hz; i++) {
      s = stepStumble(s, { dt: 1 / hz, yaw: 0, hit: hits[i] ?? null });
      back -= s.push[2] / hz;
      if (offBalance(s)) caught = i / hz;
      if (s.balance === 'stumble') tier = 'stumble';
      const p = stumblePose(s, 0, 0);
      poses.push(p);
      for (const k of Object.keys(peak) as (keyof typeof peak)[]) if (Math.abs(p[k]) > Math.abs(peak[k])) peak[k] = p[k];
    }
    return { s, back, caught, tier, peak, poses };
  };

  it('stacks: a second hit before he has caught himself carries him further than two apart', () => {
    const one = play({ 0: hit() }), two = play({ 0: hit(), 20: hit() }), four = play({ 0: hit(), 20: hit(), 40: hit(), 60: hit() });
    expect(two.back).toBeGreaterThan(one.back * 2.2);
    expect(four.back).toBeGreaterThan(two.back * 2);
    expect([one.tier, four.tier]).toEqual(['steady', 'stumble']);
    expect(four.caught).toBeGreaterThan(two.caught);
    expect(four.back).toBeLessThan(4);
  });

  it('always lets him get his balance back', () => {
    const r = play(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [i * 3, hit({ level: 'heavy' })])), 60, 9);
    expect(r.s.balance).toBe('steady');
    expect(len(r.s.push)).toBe(0);
    expect(Math.max(...Object.values(r.s.x).map(Math.abs))).toBeLessThan(0.01);
  });

  it('reads where he was hit', () => {
    const at = (x: number, y: number) => play({ 0: hit({ at: { x, y }, gain: 1.3 }) }).peak;
    expect(at(0, 0.8).pitch).toBeLessThan(-0.2);                                // the chest: thrown back
    expect(at(0, 0.15).pitch).toBeGreaterThan(0.15);                            // the gut: doubled over
    expect(at(0.9, 0.9).twist).toBeGreaterThan(0.3);                            // each shoulder: spun its own way
    expect(at(-0.9, 0.9).twist).toBeLessThan(-0.3);
    expect(at(0.5, -0.9).buckle).toBeGreaterThan(at(0, 0.8).buckle * 1.5);      // a leg: it gives
    expect(at(0, 1.6).nod).toBeLessThan(-0.2);                                  // the head: snapped back
  });

  it('never starts with a snap, and is the same at any frame rate', () => {
    const slow = play({ 0: hit({ level: 'heavy' }) }, 30), fast = play({ 0: hit({ level: 'heavy' }) }, 120);
    expect(Math.abs(slow.poses[0]!.pitch)).toBeLessThan(1e-6 + 0.24);
    slow.poses.slice(1, 40).forEach((p, i) => expect(p.twist).toBeCloseTo(fast.poses[(i + 1) * 4]!.twist, 2));
  });
});
