// src/lab/sdf-zombie/webgpu/machinegun-cycle.test.ts
//
// Cadence and trigger tests for the opt-in automatic.
import { describe, expect, it } from 'vitest';
import {
  changeMachineRate,
  freshMachineGun,
  loadMachineGun,
  machineRate,
  machineTrigger,
  MG_CAPACITY,
  MG_RELOAD,
  stepMachineGun,
} from './machinegun-cycle';
import { spawnRound, MACHINEGUN_ROUND, CHAINGUN_ROUND } from './game-weapon';

const press = (rpm?: number) => machineTrigger(freshMachineGun(rpm), 'press');
const tick = (s: ReturnType<typeof press>, dt = 1 / 35) => stepMachineGun(s, dt, dt, true);

describe('automatic fire', () => {
  it.each([30, 35, 60, 144])('keeps the cadence across %i ticks per second', (hz) => {
    for (const rpm of [180, 525, 900]) {
      let s = press(rpm);
      for (let i = 0; i < hz * 2; i++) s = tick(s, 1 / hz);
      expect(s.shots).toBe(Math.ceil(rpm / 30));
      expect(s.loaded).toBe(MG_CAPACITY - s.shots);
    }
  });

  it('changes a live interval without replenishing the magazine or retriggering', () => {
    const half = tick(tick(press(300)), 0.1);
    const faster = changeMachineRate(half, 600);
    expect(faster.cooldown).toBeCloseTo(0.05);
    expect(tick(faster, 0.049).shots).toBe(1);
    expect(tick(faster, 0.05)).toMatchObject({ shots: 2, loaded: MG_CAPACITY - 2 });
    expect(changeMachineRate(loadMachineGun(half), 180).reload).toBe(MG_RELOAD);
  });

  it('keeps a same-frame tap, respects cooldown and cancels on lost focus', () => {
    let s = tick(machineTrigger(press(), 'release'));
    expect(s.shots).toBe(1);
    s = tick(machineTrigger(machineTrigger(s, 'press'), 'release'));
    expect(tick(s, 1).shots).toBe(1);
    expect(tick(machineTrigger(press(), 'cancel')).shots).toBe(0);
    expect(tick(tick(press()), 1).shots).toBe(2);
  });

  it('uses reload time, resumes held fire on an empty mag and never grants ammo on a switch', () => {
    const last = tick({ ...press(), loaded: 1 });
    const empty = tick(last, 0.15);
    expect(empty.reload).toBe(MG_RELOAD);
    expect(stepMachineGun(empty, 2, 0, true).shots).toBe(1);
    const resumed = stepMachineGun(empty, 0.02, MG_RELOAD, true);
    expect(resumed).toMatchObject({ shots: 2, loaded: MG_CAPACITY - 1, reload: 0 });
    const interrupted = stepMachineGun(loadMachineGun(resumed), 0.05, 0.05, false);
    expect(tick(interrupted, 2)).toMatchObject({ shots: 2, held: false, loaded: MG_CAPACITY - 1, reload: 0 });
  });

  it('clamps rate overrides and defaults to four ticks per shot', () => {
    expect([0, NaN, 100, 1200].map(machineRate)).toEqual([525, 525, 180, 900]);
    let s = press();
    const times = [];
    for (let i = 0; i < 17; i++) {
      s = tick(s);
      if (s.age === 0) times.push(i);
    }
    expect(times).toEqual([0, 4, 8, 12, 16]);
  });

  it('gives successive bullets distinct wound groups and keeps enemy ballistics', () => {
    const a = spawnRound([0, 0, 0], [0, 0, -1], 1, MACHINEGUN_ROUND);
    const b = spawnRound([0, 0, 0], [0, 0, -1], 1, MACHINEGUN_ROUND);
    const enemy = spawnRound([0, 0, 0], [0, 0, -1], 1);
    if (a.shot?.weapon !== 'shotgun' || b.shot?.weapon !== 'shotgun') throw new Error('missing pellet provenance');
    expect(a.shot.shotId).not.toBe(b.shot.shotId);
    expect(a.gravity).toBe(MACHINEGUN_ROUND.gravity);
    expect(Math.hypot(...a.vel)).toBeCloseTo(MACHINEGUN_ROUND.speed);
    expect(enemy.gravity).toBeUndefined();
    expect(Math.hypot(...enemy.vel)).toBeCloseTo(CHAINGUN_ROUND.speed);
  });
});
