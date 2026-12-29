// src/lab/sdf-zombie/stalk-brain.test.ts
//
// The stalker's decisions (stalk-brain.ts).
import { describe, expect, it } from 'vitest';
import { hurtStalkBrain, makeStalkBrain, STALK, stepStalkBrain, type StalkInput, type StalkState } from './stalk-brain';
import { makeRng } from './wander';

/** A hunt against a player who stands (or walks sideways) at the origin; the body is a point that goes where it is told. */
function hunt(sec: number, over: Partial<{ busy: boolean; sight: boolean; arm: boolean; strafe: number; seed: number; start: number }> = {}, hz = 60) {
  let brain = makeStalkBrain(), x = 0, z = over.start ?? 6, yaw = Math.PI, px = 0;
  const rng = makeRng(over.seed ?? 4), dt = 1 / hz;
  const seen = new Map<StalkState, number>(), log: { state: StalkState; fire: boolean; contact: string | null; dist: number; x: number; z: number }[] = [];
  for (let i = 0; i < sec * hz; i++) {
    px += (over.strafe ?? 0) * dt;
    const input: StalkInput = { dt, self: { x, z, yaw }, player: { x: px, z: 0, facing: Math.atan2(x - px, z), busy: over.busy ?? false },
      alerted: false, sight: over.sight ?? true, roll: rng(), roll2: rng(), clear: () => true, arm: over.arm ?? true };
    const out = stepStalkBrain(brain, input);
    brain = out.brain;
    if (out.advance) { x += out.advance[0]; z += out.advance[2]; }
    else if (out.target && !out.halt) {
      const d = Math.hypot(out.target[0] - x, out.target[2] - z), s = Math.min(d, out.speed * dt);
      if (d > 1e-6) { x += (out.target[0] - x) / d * s; z += (out.target[2] - z) / d * s; }
    }
    seen.set(brain.state, (seen.get(brain.state) ?? 0) + dt);
    log.push({ state: brain.state, fire: out.fire, contact: out.contact, dist: Math.hypot(x - px, z), x, z });
  }
  return { seen, log, brain };
}

describe('the stalker brain', () => {
  it('hunts with all of it: rushes, watches, throws and leaps', () => {
    const { seen, log } = hunt(40);
    for (const s of ['rush', 'watch', 'throw', 'load', 'air', 'land'] as const) expect(seen.get(s) ?? 0, s).toBeGreaterThan(0.2);
    expect(log.filter(l => l.fire).length).toBeGreaterThan(3);
  });

  it('warns before every leap and throws one ball a throw', () => {
    const { log } = hunt(40);
    log.forEach((l, i) => { if (i && l.state === 'air' && log[i - 1]!.state !== 'air') expect(log[i - 1]!.state).toBe('load'); });
    const throws = log.filter((l, i) => l.state === 'throw' && log[i - 1]?.state !== 'throw').length;
    expect(Math.abs(log.filter(l => l.fire).length - throws)).toBeLessThanOrEqual(1);
  });

  it('a leap lands on a player who stands still and misses one who runs aside after it is aimed', () => {
    expect(hunt(20, { busy: true }).log.some(l => l.contact === 'pounce')).toBe(true);
    // Aimed once: the player's change of direction after take-off is not followed.
    let brain = makeStalkBrain();
    const base = { dt: 1 / 60, self: { x: 0, z: 5, yaw: Math.PI }, alerted: false, sight: true, roll: 0, roll2: 0.5, clear: () => true, arm: true };
    brain = { ...brain, state: 'load', sec: STALK.leap.loadSec, t: STALK.leap.loadSec };
    let out = stepStalkBrain(brain, { ...base, player: { x: 0, z: 0 } });
    const vel = out.brain.leap!.vel;
    expect(out.brain.state).toBe('air');
    let x = 0, z = 5, hit = false;
    for (let i = 0; i < 60 && out.brain.state === 'air'; i++) {
      out = stepStalkBrain(out.brain, { ...base, self: { x, z, yaw: Math.PI }, player: { x: i / 60 * 4.3, z: 0 } });
      if (out.brain.leap) expect(out.brain.leap.vel).toEqual(vel);
      if (out.advance) { x += out.advance[0]; z += out.advance[2]; }
      hit ||= out.contact !== null;
    }
    expect(hit).toBe(false);
    expect(z).toBeLessThan(-0.5);
    expect(out.brain.sec).toBe(STALK.leap.missSec);
  });

  it('takes a reload as an opening', () => {
    const first = (busy: boolean) => [1, 2, 3, 4, 5, 6].map(seed => hunt(20, { busy, seed }).log.findIndex(l => l.state === 'load')).reduce((a, b) => a + (b < 0 ? 1200 : b), 0);
    expect(first(true)).toBeLessThan(first(false));
  });

  it('a heavy hit, or any hit in the air, puts him over; a light one only moves him on', () => {
    const b = makeStalkBrain();
    expect(hurtStalkBrain({ ...b, state: 'rush' }, true).state).toBe('down');
    expect(hurtStalkBrain({ ...b, state: 'air' }, false).state).toBe('down');
    const w = hurtStalkBrain({ ...b, state: 'watch', t: 0.1, sec: 0.8 }, false);
    expect(w.state).toBe('watch');
    expect(w.sec).toBeCloseTo(0.1 + STALK.flinchSec);
    // Already down, more shots do not hold him there for ever.
    expect(hurtStalkBrain({ ...b, state: 'down', t: 0.5, sec: 1 }, true).t).toBe(0.5);
  });

  it('neither throws nor claws without his throwing arm, and does nothing to a player he has never seen', () => {
    const { log } = hunt(30, { arm: false });
    expect(log.some(l => l.fire || l.state === 'throw' || l.state === 'claw')).toBe(false);
    expect(log.some(l => l.state === 'air')).toBe(true);
    expect(new Set(hunt(5, { sight: false }).log.map(l => l.state))).toEqual(new Set(['idle']));
  });
});
