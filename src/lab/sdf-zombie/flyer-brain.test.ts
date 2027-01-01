import { describe, expect, it } from 'vitest';
import { FLYER, hurtFlyerBrain, makeFlyerBrain, playerGap, stepFlyerBrain, type FlyerBrain, type FlyerMode, type FlyerWorld } from './flyer-brain';
import type { Vec3 } from './types';

const DT = 1 / 60, WALK = 6.5;
/** An empty box room, its walls at +-halfX and +-halfZ. */
const room = (halfX = 12, halfZ = 12, ceil = 2.6): FlyerWorld => {
  const r = FLYER.body.radius;
  const opening = (x: number, z: number) => Math.abs(x) <= halfX - r && Math.abs(z) <= halfZ - r ? { floor: 0, ceil } : null;
  return { opening, clear: (_a, b) => opening(b[0], b[2]) !== null };
};
/** A fixed shuffle, so a run is the same every time. */
const dice = (seed: number) => { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; };

interface Sim { brain: FlyerBrain; at: Vec3; player: { x: number; y: number; z: number } | null; contacts: number; log: FlyerMode[] }
function sim(world: FlyerWorld, at: Vec3, player: Sim['player'], seed = 7, sight = true) {
  const next = dice(seed), s: Sim = { brain: makeFlyerBrain(), at: [...at], player, contacts: 0, log: ['drift'] };
  const step = (dt = DT) => {
    const out = stepFlyerBrain(s.brain, { dt, self: { x: s.at[0], z: s.at[2] }, player: s.player, sight, goal: null, roll: next(), roll2: next(), world });
    s.brain = out.brain;
    s.at = [s.at[0] + out.move[0], out.command.y, s.at[2] + out.move[2]];
    if (out.contact) s.contacts++;
    if (s.log.at(-1) !== out.command.mode) s.log.push(out.command.mode);
    return out;
  };
  const until = (mode: FlyerMode, max = 900) => { for (let i = 0; i < max; i++) if (step().command.mode === mode) return i; throw new Error(`never ${mode}: ${s.log.join(' ')}`); };
  return { s, step, until };
}

describe('the flyer', () => {
  it('drifts, winds up, charges, hits a player who stands still once, and gathers itself to go again', () => {
    const f = sim(room(), [0, 0, 5], { x: 0, y: 0, z: 0 });
    f.until('charge');
    f.until('recover');
    expect(f.s.contacts).toBe(1);
    f.until('charge');
    expect(f.s.log.slice(0, 6)).toEqual(['drift', 'windup', 'charge', 'recover', 'drift', 'windup']);
  });

  it('shows the whole windup before it moves, brighter all the way', () => {
    const f = sim(room(), [0, 0, 6], { x: 0, y: 0, z: 0 });
    f.until('windup');
    const glow: number[] = [];
    let out = f.step(), n = 1;
    while (out.command.mode === 'windup') { glow.push(out.command.glow); out = f.step(); n++; }
    expect(n * DT).toBeGreaterThan(0.6);
    expect(glow.at(-1)).toBeGreaterThan(0.9);
    expect(glow.every((g, i) => i === 0 || g >= glow[i - 1]!)).toBe(true);
  });

  it('flies a straight line, and a sidestep at a walk once it goes clears it from 3 m out', () => {
    for (const z of [3, 5, 8]) {
      const f = sim(room(), [0, 0, z], { x: 0, y: 0, z: 0 });
      f.until('charge');
      const from = f.s.at, heading = Math.atan2(f.s.brain.dir[0], f.s.brain.dir[2]);
      // Square across the line it is on.
      const ax = Math.cos(heading), az = -Math.sin(heading), p = f.s.player!;
      let out = f.step(), off = 0;
      while (out.command.mode === 'charge') {
        const d = [f.s.at[0] - from[0], f.s.at[2] - from[2]];
        off = Math.max(off, Math.abs(d[0]! * ax + d[1]! * az));
        p.x += ax * WALK * DT; p.z += az * WALK * DT;
        out = f.step();
      }
      expect(f.s.contacts, `from ${z} m`).toBe(0);
      expect(off).toBeLessThan(1e-6);
      expect(out.command.mode).toBe('recover');
    }
  });

  it('catches a player who only backs away', () => {
    const f = sim(room(40, 40), [0, 0, 5], { x: 0, y: 0, z: 0 });
    f.until('charge');
    const d = f.s.brain.dir, p = f.s.player!;
    while (f.s.brain.mode === 'charge') { p.x += d[0] * WALK * DT * 0.6; p.z += d[2] * WALK * DT * 0.6; f.step(); }
    expect(f.s.contacts).toBe(1);
  });

  it('bounces off a wall, stunned and dim, and comes back to its height', () => {
    const f = sim(room(1.2, 12), [0, 0, 5], { x: 0, y: 0, z: 9 });
    f.until('charge');
    f.s.player = { x: 0, y: 0, z: -9 };   // gone: the line runs on into the end wall
    f.s.brain = { ...f.s.brain, dir: [0, 0, 1], lockDist: 20 };
    f.until('stunned');
    expect(f.s.brain.vel[2]).toBeLessThan(-2);
    expect(f.s.at[2]).toBeLessThanOrEqual(12 - FLYER.body.radius);
    for (let i = 0; i < 40; i++) f.step();
    expect(f.s.brain.glow).toBeLessThan(0.3);
    f.until('drift');
    for (let i = 0; i < 60; i++) f.step();
    expect(f.s.at[1]).toBeGreaterThan(1.2);
  });

  it('a graze turns back only the axis the wall stands across', () => {
    const f = sim(room(1.2, 30), [0, 0, 0], { x: 0, y: 0, z: 5 });
    f.until('charge');
    f.s.brain = { ...f.s.brain, dir: [0.3, 0, 0.954], lockDist: 40 };
    f.s.player = { x: 0, y: 0, z: -20 };
    f.until('stunned');
    expect(f.s.brain.vel[0]).toBeLessThan(0);
    expect(f.s.brain.vel[2]).toBeGreaterThan(0);
  });

  it('never leaves the room or goes through a wall, at any frame rate', () => {
    for (const dt of [1 / 144, 1 / 60, 1 / 20]) for (let seed = 1; seed <= 12; seed++) {
      const world = room(1.1, 5, 2.4), f = sim(world, [0, 0, 3], { x: 0.5, y: 0, z: -3 }, seed);
      for (let t = 0; t < 25; t += dt) {
        f.s.player = { x: Math.sin(t * 2) * 0.7, y: 0, z: -3 + Math.sin(t) };
        f.step(dt);
        expect(world.opening(f.s.at[0], f.s.at[2])).not.toBeNull();
        expect(f.s.at[1]).toBeGreaterThanOrEqual(FLYER.body.below - 1e-6);
        expect(f.s.at[1]).toBeLessThanOrEqual(2.4 - FLYER.body.above + 1e-6);
      }
      expect(f.s.log).toContain('charge');
    }
  });

  it('rises over a step in its way and is stopped by a ledge it cannot clear', () => {
    const stepped = (top: number): FlyerWorld => ({ opening: (_x, z) => ({ floor: z > 2 ? top : 0, ceil: 4 }), clear: () => true });
    const run = (top: number) => {
      const f = sim(stepped(top), [0, 0, -2], { x: 0, y: 0, z: 1 });
      f.until('charge');
      f.s.player = { x: 30, y: 0, z: 30 };
      f.s.brain = { ...f.s.brain, dir: [0, -0.1, 0.995], lockDist: 4 };
      while (f.s.brain.mode === 'charge') f.step();
      return f.s;
    };
    expect(run(0.9).brain.mode).toBe('recover');
    expect(run(2.6).brain.mode).toBe('stunned');
  });

  it('a pellet breaks a windup but not a charge; a slug or a blast stuns it out of either', () => {
    const f = sim(room(), [0, 0, 6], { x: 0, y: 0, z: 0 });
    f.until('windup');
    expect(hurtFlyerBrain(f.s.brain, false).mode).toBe('recover');
    f.until('charge');
    expect(hurtFlyerBrain(f.s.brain, false).mode).toBe('charge');
    expect(hurtFlyerBrain(f.s.brain, true).mode).toBe('stunned');
  });

  it('four of them do not charge on one beat', () => {
    const starts = [1, 2, 3, 4].map(seed => { const f = sim(room(), [0, 0, 5], { x: 0, y: 0, z: 0 }, seed * 99991); return f.until('windup') * DT; });
    starts.sort((a, b) => a - b);
    expect(starts.at(-1)! - starts[0]!).toBeGreaterThan(0.35);
  });

  it('leaves a player it cannot see alone, stays by its post, and goes where it is sent', () => {
    const f = sim(room(), [0, 0, 5], null);
    for (let i = 0; i < 1800; i++) { f.step(); expect(Math.hypot(f.s.at[0], f.s.at[2] - 5)).toBeLessThan(FLYER.drift.leash + 0.6); }
    expect(f.s.log).toEqual(['drift']);
    let b = makeFlyerBrain(), x = 0, z = 0;
    for (let i = 0; i < 240; i++) {
      const o = stepFlyerBrain(b, { dt: DT, self: { x, z }, player: null, sight: false, goal: [6, 0, 0], roll: 0.5, roll2: 0.5, world: room() });
      b = o.brain; x += o.move[0]; z += o.move[2];
    }
    expect(Math.hypot(x - 6, z)).toBeLessThan(1);
  });

  it('measures the gap to the player along the whole step', () => {
    const p = { x: 0, y: 0, z: 0 };
    expect(playerGap([0.5, 1, -2], [0.5, 1, 2], p)).toBeCloseTo(0.5);
    expect(playerGap([0, 2.2, -2], [0, 2.2, 2], p)).toBeCloseTo(0.5);
  });
});
