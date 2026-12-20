// src/lab/sdf-zombie/webgpu/saw-pose.test.ts
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../types';
import { SAW_POSE, chainSpeed, makeSaw, sawPhase, sawPose, stepSaw, type SawState } from './chainsaw/pose';

const DT = 1 / 120;
const run = (s: SawState, input: { held: boolean; biting: boolean; through?: boolean }, sec: number): SawState => {
  for (let i = 0; i < Math.round(sec / DT); i++) s = stepSaw(s, input, DT);
  return s;
};
const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

describe('saw state', () => {
  it('starts idle at rest', () => {
    const s = makeSaw();
    expect(sawPhase(s)).toBe('idle');
    expect(s.rev).toBe(0);
  });

  it('revs up to 1 in revUpSec while held, and back to 0 in revDownSec once released', () => {
    let s = run(makeSaw(), { held: true, biting: false }, SAW_POSE.revUpSec / 2);
    expect(s.rev).toBeGreaterThan(0.4);
    expect(s.rev).toBeLessThan(0.6);
    expect(sawPhase(s)).toBe('rev');
    s = run(s, { held: true, biting: false }, SAW_POSE.revUpSec);
    expect(s.rev).toBe(1);
    s = run(s, { held: false, biting: false }, SAW_POSE.revDownSec + DT);
    expect(s.rev).toBe(0);
    expect(sawPhase(s)).toBe('idle');
  });

  it('bites only while held and in contact, and the bite eases in and out', () => {
    let s = run(makeSaw(), { held: true, biting: false }, 0.3);
    expect(sawPhase(s)).toBe('rev');
    s = stepSaw(s, { held: true, biting: true }, DT);
    expect(s.bite).toBeGreaterThan(0);
    expect(s.bite).toBeLessThan(1);
    s = run(s, { held: true, biting: true }, 0.4);
    expect(s.bite).toBeCloseTo(1, 2);
    expect(sawPhase(s)).toBe('bite');
    s = run(s, { held: false, biting: true }, 0.4);
    expect(s.bite).toBeCloseTo(0, 2);
  });

  it('a through event starts a kickback that lasts throughSec and outranks the bite', () => {
    let s = run(makeSaw(), { held: true, biting: true }, 0.4);
    s = stepSaw(s, { held: true, biting: true, through: true }, DT);
    expect(sawPhase(s)).toBe('through');
    s = run(s, { held: true, biting: true }, SAW_POSE.throughSec + DT);
    expect(sawPhase(s)).toBe('bite');
  });

  it('is the same after the same steps (no wall clock, no random)', () => {
    const a = run(makeSaw(), { held: true, biting: true }, 0.5);
    const b = run(makeSaw(), { held: true, biting: true }, 0.5);
    expect(a).toEqual(b);
    expect(sawPose(a)).toEqual(sawPose(b));
  });

  it('a slower dt (bullet time) takes proportionally longer to rev', () => {
    let s = makeSaw();
    for (let i = 0; i < Math.round(SAW_POSE.revUpSec / DT); i++) s = stepSaw(s, { held: true, biting: false }, DT * 0.35);
    expect(s.rev).toBeCloseTo(0.35, 1);
  });
});

describe('saw pose', () => {
  it('the shake stays smooth through a rev-up however long the saw has idled', () => {
    // Ten minutes at idle, then the trigger: frame to frame the grip must move by no more than the shake itself can.
    let s = makeSaw();
    for (let i = 0; i < 600 * 60; i++) s = stepSaw(s, { held: false, biting: false }, 1 / 60);
    let worst = 0, prev = sawPose(s).grip[1];
    const base = (rev: number) => SAW_POSE.rest.grip[1] + (SAW_POSE.out.grip[1] - SAW_POSE.rest.grip[1]) * rev * rev * (3 - 2 * rev);
    for (let i = 0; i < Math.round(SAW_POSE.revUpSec / DT); i++) {
      const before = base(s.rev);
      s = stepSaw(s, { held: true, biting: false }, DT);
      const y = sawPose(s).grip[1];
      worst = Math.max(worst, Math.abs((y - base(s.rev)) - (prev - before)));
      prev = y;
    }
    // One step at the fastest rate turns the phase 2 pi 23 / 120 = 1.2 rad: under 1.2 amplitudes of change.
    expect(worst).toBeLessThan(SAW_POSE.revAmp * 1.2);
  });

  it('rests near SAW_POSE.rest and reaches SAW_POSE.out when revved', () => {
    expect(dist(sawPose(makeSaw()).grip, SAW_POSE.rest.grip)).toBeLessThan(SAW_POSE.idleAmp * 2);
    const out = run(makeSaw(), { held: true, biting: false }, 0.5);
    expect(dist(sawPose(out).grip, SAW_POSE.out.grip)).toBeLessThan(SAW_POSE.revAmp * 2);
    // Pushed out: farther forward (more negative view z) and rolled toward flat.
    expect(sawPose(out).grip[2]).toBeLessThan(sawPose(makeSaw()).grip[2]);
    expect(Math.abs(sawPose(out).rot[2])).toBeGreaterThan(1.2);
  });

  it('shakes harder while biting than while revving, and harder revving than idle', () => {
    const spread = (s0: SawState, input: { held: boolean; biting: boolean }) => {
      let s = s0, lo = Infinity, hi = -Infinity;
      for (let i = 0; i < 120; i++) { s = stepSaw(s, input, DT); const y = sawPose(s).grip[1]; lo = Math.min(lo, y); hi = Math.max(hi, y); }
      return hi - lo;
    };
    const idle = spread(makeSaw(), { held: false, biting: false });
    const rev = spread(run(makeSaw(), { held: true, biting: false }, 0.5), { held: true, biting: false });
    const bite = spread(run(makeSaw(), { held: true, biting: true }, 0.5), { held: true, biting: true });
    expect(idle).toBeGreaterThan(0);
    expect(rev).toBeGreaterThan(idle);
    expect(bite).toBeGreaterThan(rev * 1.5);
  });

  it('backs the complete saw out and slows the chain before driving it back into the cut', () => {
    const s = run(makeSaw(), { held: true, biting: true }, 0.4);
    const stop = { brake: 1, run: 0 }, runOut = { brake: 0, run: 1 };
    expect(chainSpeed(s, stop)).toBeLessThan(0.3 * chainSpeed(s));
    expect(chainSpeed(s, runOut)).toBeGreaterThan(chainSpeed(s));
    expect(sawPose(s, stop).grip[2]).toBeGreaterThan(sawPose(s).grip[2] + 0.025);
    expect(sawPose(s, runOut).grip[2]).toBeLessThan(sawPose(s).grip[2]);
  });

  it('the kickback pulls the saw back toward the eye', () => {
    const biting = run(makeSaw(), { held: true, biting: true }, 0.4);
    const kicked = stepSaw(stepSaw(biting, { held: true, biting: true, through: true }, DT), { held: true, biting: true }, SAW_POSE.throughSec * 0.2);
    expect(sawPose(kicked).grip[2]).toBeGreaterThan(SAW_POSE.out.grip[2] + SAW_POSE.kick * 0.3);
  });
});

describe('chain speed', () => {
  it('idles slow, runs fast at full rev, and bogs down a little in flesh', () => {
    const idle = chainSpeed(makeSaw());
    const full = chainSpeed(run(makeSaw(), { held: true, biting: false }, 0.5));
    const bite = chainSpeed(run(makeSaw(), { held: true, biting: true }, 0.5));
    expect(idle).toBeCloseTo(SAW_POSE.chainIdle, 5);
    expect(full).toBeCloseTo(SAW_POSE.chainFull, 5);
    expect(bite).toBeLessThan(full);
    expect(bite).toBeGreaterThan(full * 0.5);
  });
});
