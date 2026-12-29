// src/lab/sdf-zombie/motion-stalker.test.ts
//
// The stalker's body (motion/stalker.ts): four planted limbs, no wobble, a leap that leaves the ground and comes back.
import { describe, expect, it } from 'vitest';
import { applyRig, bindRig, kitFrames } from './rig-bind';
import { buildBody } from './build-body';
import { compileBlob } from './blob-compile';
import { parseBlob } from './blob-parse';
import impSrc from './characters/imp.blob?raw';
import { emptyActorSignals } from './actor';
import { makeMotionJoints, makeMotionState, stepMotion, type MotionSignals } from './motion';
import { IMP_PROFILE } from './motion-profile';
import { kneeUnder, type StalkCommand } from './motion/stalker';
import { solveElbow } from './burn-flail';
import { STALK } from './stalk-brain';
import { makeRng } from './wander';
import { translateBody } from './translate';
import { add, len, qRotate, sub } from './vec';
import type { Vec3 } from './types';

const body = buildBody(compileBlob(parseBlob(impSrc)));
const JOINTS = makeMotionJoints(body, bindRig(body).rig.restPose)!, joints = JOINTS;
const BOUNDS = { minX: -60, maxX: 60, minZ: -60, maxZ: 60 };
const at = (pose: readonly Vec3[], n: string) => pose[joints.index[n as 'chest']]!;

interface Beat { sec: number; cmd: StalkCommand | ((p: number) => StalkCommand); target?: Vec3 | null; speed?: number; shot?: MotionSignals['shot'] }
function play(beats: Beat[], hz = 60, joints = JOINTS) {
  let state = makeMotionState(3, [0, 0, 0]);
  const rng = makeRng(5), out: { pose: Vec3[]; root: Vec3; limbs: { down: boolean; at: Vec3 }[]; beat: number; yaw: number }[] = [];
  let points = joints.base.map(p => ({ pos: p, prev: p, pinned: false }));
  beats.forEach((b, beat) => {
    const n = Math.round(b.sec * hz);
    for (let i = 0; i < n; i++) {
      const cmd = typeof b.cmd === 'function' ? b.cmd((i + 1) / n) : b.cmd;
      state = { ...state, wander: { ...state.wander, target: b.target ?? null } };
      if (cmd.mode === 'air') state.wander.pos = [state.wander.pos[0] + cmd.vel![0] / hz, 0, state.wander.pos[2] + cmd.vel![2] / hz];
      const r = stepMotion(state, joints, { enabled: true, wander: !!b.target, profile: IMP_PROFILE, stalk: cmd },
        { ...emptyActorSignals(), dt: 1 / hz, cruiseScale: (b.speed ?? STALK.run) / IMP_PROFILE.cruise, shot: i === 0 ? b.shot ?? null : null },
        points, BOUNDS, rng);
      state = r.state;
      points = r.frame.restPose.map((p, k) => ({ pos: p, prev: points[k]!.pos, pinned: false }));
      out.push({ pose: r.frame.restPose.map(p => [...p] as Vec3), root: state.wander.pos, beat, yaw: r.frame.bodyYaw,
        limbs: state.stalker!.limbs!.map(l => ({ down: l.t >= l.sec, at: l.at })) });
      expect(r.frame.posePins).toHaveLength(joints.names.length);
    }
  });
  return out;
}
const run: Beat = { sec: 3, cmd: { mode: 'prowl', phase: 0 }, target: [0, 0, 40] };
const leap: Beat[] = [{ sec: 0.5, cmd: p => ({ mode: 'load', phase: p }) },
  { sec: 0.6, cmd: p => ({ mode: 'air', phase: p, vel: [0, 0, 7], rise: 0.6, sec: 0.6 }) }, { sec: 0.6, cmd: p => ({ mode: 'land', phase: p }) }];
const SHOT = { type: 'blast' as const, dirWorld: [0, 0, -1] as Vec3, woundWorld: [0.1, 0.6, 0.3] as Vec3, torso: true };

const BONES = [['hipL', 'kneeL'], ['kneeL', 'footL'], ['footL', 'toeL'], ['toeL', 'toeTipL'], ['shoulderL', 'elbowL'], ['elbowL', 'handL'], ['handL', 'handTipL'],
  ['hipR', 'kneeR'], ['kneeR', 'footR'], ['shoulderR', 'elbowR'], ['elbowR', 'handR'], ['hips', 'chest'], ['chest', 'neck'], ['neck', 'head'],
  ['pelvis', 'hips']] as const;

describe('the stalker body', () => {
  const everything: Beat[] = [run, { sec: 0.6, cmd: { mode: 'prowl', phase: 0, low: 0.7 } }, { sec: 1.15, cmd: p => ({ mode: 'throw', phase: p }) },
    { sec: 0.62, cmd: p => ({ mode: 'claw', phase: p }) }, ...leap, { sec: 1.05, cmd: p => ({ mode: 'down', phase: p }), shot: SHOT }, { ...run, target: [30, 0, 0] }];

  it('keeps every bone its own length through everything he does', () => {
    for (const { pose, beat } of play(everything)) for (const [a, b] of BONES)
      expect(Math.abs(len(sub(at(pose, a), at(pose, b))) - len(sub(at(joints.base, a), at(joints.base, b)))), `${a}-${b} in beat ${beat}`).toBeLessThan(2e-3);
  });

  it('never puts a joint through the floor, and never jumps one', () => {
    let last: { pose: Vec3[]; root: Vec3 } | null = null;
    for (const { pose, root, beat } of play(everything)) {
      pose.forEach((p, i) => {
        expect(p[1], `${joints.names[i]} in beat ${beat}`).toBeGreaterThan(-0.02);
        if (last) expect(len(sub(sub(p, root), sub(last.pose[i]!, last.root))) * 60, `${joints.names[i]} speed in beat ${beat}`).toBeLessThan(beat === 2 ? 37 : 33);   // beat 2: the throw's whip
      });
      last = { pose, root };
    }
  });

  it('keeps the kit on the flesh: a claw, a spine or a talon rides the same turn as the hide under it', () => {
    const rest = bindRig(body);
    const worst: Record<string, number> = {};
    for (const { pose, yaw } of play(everything).filter((_, i) => i % 3 === 0)) {
      const bound = { ...rest, rig: { ...rest.rig, trunkFollows: true, points: rest.rig.points.map((p, i) => ({ ...p, pos: pose[i]!, prev: pose[i]! })) } };
      const flesh = applyRig(body, bound, yaw).prims, frames = kitFrames(body, bound, yaw);
      body.prims.forEach((p, i) => {
        if (!p.bone || !/^(foot|toes|hand|spine|pelvis)/.test(p.bone)) return;
        const f = frames.get(p.bone)!, on = add(f.pos, qRotate(f.quat, sub(p.b, body.bones.get(p.bone)!.head)));
        worst[p.bone] = Math.max(worst[p.bone] ?? 0, len(sub(on, flesh[i]!.b)));
      });
    }
    for (const [bone, off] of Object.entries(worst)) expect(off, `${bone}: kit off the flesh (${JSON.stringify(worst)})`).toBeLessThan(0.02);
  });

  it('lays his feet flat on the floor: creeping, running, low, and reared up', () => {
    const sole = joints.base[joints.index.toeL]![1];
    let stood = 0;
    for (const beat of [run, { ...run, speed: 1.2 }, everything[1]!, everything[2]!]) for (const s of play([beat]).slice(20))
      for (const [k, x] of [[0, 'L'], [1, 'R']] as const) {
        if (!s.limbs[k]!.down) continue;
        stood++;
        expect(at(s.pose, `toe${x}`)[1]).toBeCloseTo(sole, 2);
        expect(at(s.pose, `toeTip${x}`)[1]).toBeCloseTo(sole, 2);
      }
    expect(stood).toBeGreaterThan(100);
  });

  it('runs on four legs: his hind feet land in turn, never together', () => {
    const lands: number[][] = [[], [], [], []];
    const f = play([run]);
    f.forEach((s, i) => s.limbs.forEach((l, k) => { if (i > 60 && l.down && !f[i - 1]!.limbs[k]!.down) lands[k]!.push(i); }));
    const period = lands[0]![2]! - lands[0]![1]!;
    for (const t of lands[1]!.slice(1, -1)) expect(Math.min(...lands[0]!.map(o => Math.abs(o - t))) / period).toBeGreaterThan(0.35);
  });

  it('keeps his arms out of his legs, creeping, running, turning and leaping', () => {
    const arm = [['shoulder', 'elbow'], ['elbow', 'hand'], ['hand', 'handTip']], leg = [['hip', 'knee', 0.062], ['knee', 'foot', 0.055], ['foot', 'toe', 0.075]] as const;
    const gap = (a: Vec3, b: Vec3, c: Vec3, d: Vec3) => {
      let m = Infinity;
      const on = (p: Vec3, q: Vec3, t: number): Vec3 => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
      for (let i = 0; i <= 10; i++) for (let j = 0; j <= 10; j++) m = Math.min(m, len(sub(on(a, b, i / 10), on(c, d, j / 10))));
      return m;
    };
    let deepest = 0, where = '';
    for (const [name, beats] of Object.entries({ everything, creep: [{ ...run, speed: 1.2 }], trot: [{ ...run, speed: 2.8 }] }))
      for (const s of play(beats)) for (const x of 'LR') for (const y of 'LR') for (const [a, b] of arm) for (const [c, d, r] of leg) {
        const deep = 0.045 + r - gap(at(s.pose, a + x), at(s.pose, b + x), at(s.pose, c + y), at(s.pose, d + y));
        if (deep > deepest) { deepest = deep; where = `${name} beat ${s.beat}: ${b}${x} in ${d}${y}`; }
      }
    expect(deepest, where).toBeLessThan(0.015);
  });

  it('runs on all fours: a level back, and hands and feet that stay where they are put', () => {
    const f = play([run]).slice(90);
    let last: (typeof f)[number] | null = null, slid = 0, held = 0;
    for (const s of f) {
      expect(at(s.pose, 'chest')[1]).toBeLessThan(0.8);
      if (last) (['toeL', 'toeR', 'handTipL', 'handTipR'] as const).forEach((n, k) => {
        if (!s.limbs[k]!.down || !last!.limbs[k]!.down) return;
        held++;
        slid = Math.max(slid, Math.hypot(at(s.pose, n)[0] - at(last!.pose, n)[0], at(s.pose, n)[2] - at(last!.pose, n)[2]));
      });
      last = s;
    }
    expect(held).toBeGreaterThan(60);
    expect(slid).toBeLessThan(0.02);
    expect((f.at(-1)!.root[2] - f[0]!.root[2]) / ((f.length - 1) / 60)).toBeGreaterThan(4.5);
  });

  it('rears up to throw: his chest at least 35 cm higher than on all fours', () => {
    const f = play([{ sec: 1, cmd: { mode: 'prowl', phase: 0 } }, { sec: 1.15, cmd: p => ({ mode: 'throw', phase: p }) }]);
    expect(at(f[60 + 25]!.pose, 'chest')[1] - at(f[59]!.pose, 'chest')[1]).toBeGreaterThan(0.35);
  });

  it('leaves the ground in a leap and is back on it after', () => {
    const f = play(leap), low = (s: (typeof f)[number]) => Math.min(...['toeL', 'toeR', 'handTipL', 'handTipR'].map(n => at(s.pose, n)[1]));
    expect(low(f[30 + 18]!)).toBeGreaterThan(0.25);
    expect(low(f.at(-1)!)).toBeLessThan(0.06);
  });

  it('takes a hard hit from any side: a claw torn up and slapped back down, never rolled over, never hanging in the air', () => {
    const still = { mode: 'prowl', phase: 0 } as const, tips = ['toeL', 'toeR', 'handTipL', 'handTipR'];
    for (const dir of [[0, 0, -1], [0, 0, 1], [1, 0, 0], [-0.7, 0, -0.7]] as Vec3[]) for (const low of [0, 0.5]) {
      const f = play([{ sec: 0.7, cmd: { ...still, low } }, { sec: STALK.downSec, cmd: p => ({ mode: 'down', phase: p }), shot: { ...SHOT, dirWorld: dir } }, { sec: 0.5, cmd: still }]);
      const reel = f.slice(42, 42 + Math.round(STALK.downSec * 60));
      const hop = reel.map(s => Math.min(...tips.map(n => at(s.pose, n)[1])));
      expect(Math.max(...hop), `${dir}: floats`).toBeLessThan(0.2);
      reel.forEach((s, i) => {
        const across = sub(at(s.pose, 'shoulderL'), at(s.pose, 'shoulderR'));
        expect(Math.abs(across[1]) / len(across), `${dir}: rolled`).toBeLessThan(0.65);
        if (i > 0.3 * reel.length) for (const n of tips) expect(at(s.pose, n)[1], `${dir}: ${n} off the floor`).toBeLessThan(0.12);
      });
      if (dir[2] < -0.9) expect(Math.max(...reel.map(s => at(s.pose, 'handTipL')[1])), 'claws torn loose').toBeGreaterThan(0.2);
      const lowest = reel[Math.round(reel.length * 0.5)]!.pose, chest = at(lowest, 'chest')[1], hips = at(lowest, 'hips')[1];
      if (dir[2] < -0.9) expect(chest).toBeLessThan(hips - 0.1);   // from the front his shoulders go down...
      if (dir[2] > 0.9) expect(hips).toBeLessThan(chest - 0.1);    // ...from behind his hips
      // Down once and up once.
      const y = reel.map(s => at(s.pose, 'chest')[1] + at(s.pose, 'hips')[1]);
      const turns = y.filter((v, i) => i > 1 && Math.abs(v - y[i - 1]!) > 2e-3 && Math.abs(y[i - 1]! - y[i - 2]!) > 2e-3 && (v - y[i - 1]!) * (y[i - 1]! - y[i - 2]!) < 0).length;
      expect(turns, `${dir}: bobbing`).toBeLessThan(2);
    }
  });

  it('shot out of a leap he drops onto his belly', () => {
    const f = play([leap[0]!, { sec: 0.25, cmd: p => ({ mode: 'air', phase: p / 2, vel: [0, 0, 7], rise: 0.6, sec: 0.5 }) }, { sec: STALK.downSec, cmd: p => ({ mode: 'down', phase: p }), shot: SHOT }]);
    const down = f.slice(45);
    expect(at(down[0]!.pose, 'chest')[1]).toBeGreaterThan(0.8);
    // His legs trail out behind him: neither knee nor hock stands up over his back.
    for (const s of down.slice(12, 26)) for (const n of ['footL', 'footR', 'kneeL', 'kneeR'])
      expect(at(s.pose, n)[1], n).toBeLessThan(at(s.pose, 'hips')[1] + 0.05);
    const landed = down.findIndex(s => at(s.pose, 'chest')[1] < 0.42 && at(s.pose, 'hips')[1] < 0.42);
    expect(landed).toBeGreaterThan(5);
    expect(landed).toBeLessThan(24);
  });

  it('settles from a hit without ringing', () => {
    const still = { mode: 'prowl', phase: 0 } as const;
    const plain = play([{ sec: 1.5, cmd: still }]), hit = play([{ sec: 0.5, cmd: still }, { sec: 1, cmd: still, shot: { ...SHOT, type: 'pellet' } }]);
    const off = hit.map((s, i) => at(s.pose, 'chest')[1] - at(plain[i]!.pose, 'chest')[1]).slice(30);
    expect(Math.max(...off.map(Math.abs))).toBeGreaterThan(0.01);
    const turns = off.filter((x, i) => i > 1 && Math.abs(x - off[i - 1]!) > 1e-4 && (x - off[i - 1]!) * (off[i - 1]! - off[i - 2]!) < 0).length;
    expect(turns).toBeLessThan(2);
    expect(Math.abs(off.at(-1)!)).toBeLessThan(2e-3);
  });

  it('moves the same wherever he was spawned: his body is built standing at that spot', () => {
    const start: Vec3 = [4.8, 0, -4.7], away = translateBody(body, start), there = makeMotionJoints(away, bindRig(away).rig.restPose)!;
    const here = play(everything), far = play(everything, 60, there);
    here.forEach((s, i) => s.pose.forEach((p, k) => expect(len(sub(p, far[i]!.pose[k]!)), `${joints.names[k]} in beat ${s.beat}`).toBeLessThan(1e-6)));
  });

  it('is the same run at 30 and 120 Hz', () => {
    const a = play([run], 30).at(-1)!, b = play([run], 120).at(-1)!;
    expect(Math.abs(a.root[2] - b.root[2])).toBeLessThan(0.3);
  });
});

describe('kneeUnder', () => {
  it('swings a knee that stands over his back down on its own side, keeping both bones their length', () => {
    const hip: Vec3 = [0.13, 0.7, 0], hock: Vec3 = [0.15, 0.42, 0.22], from = (a: Vec3, b: Vec3) => len(sub(a, b));
    const over = solveElbow(hip, hock, 0.33, 0.4, [0.1, 0.6, 1]).elbow;
    expect(over[1]).toBeGreaterThan(hip[1] + 0.03);
    const knee = kneeUnder(hip, hock, over);
    expect(knee[1]).toBeLessThan(hip[1] + 0.03);
    expect(knee[0]).toBeGreaterThan(over[0]);
    expect(from(knee, hip)).toBeCloseTo(from(over, hip), 6);
    expect(from(knee, hock)).toBeCloseTo(from(over, hock), 6);
  });
  it('leaves a low knee alone', () => {
    const knee: Vec3 = [0.2, 0.5, 0.2];
    expect(kneeUnder([0.13, 0.7, 0], [0.13, 0.4, 0], knee)).toBe(knee);
  });
});
