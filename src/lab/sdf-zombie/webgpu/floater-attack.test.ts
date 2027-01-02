import { describe, expect, it } from 'vitest';
import { FLOATER_TUNING, SPIT_TELL, breaksSpit, makeFloaterMind, spitCharge, spitGlow, stepSpitSwell } from './floater-attack';
import { ROCKET, spawnRocket, stepRockets } from '../rockets';
import type { MindInput } from './enemy-mind';

const dt = 1 / 60;
const input = (dist: number, more: Partial<MindInput> = {}): MindInput => ({
  dt, self: { x: 0, z: 0, yaw: 0, room: 1 }, player: { x: 0, z: dist, room: 1 }, alerted: true, lineOfSight: true, mayFire: true,
  hasToken: false, drift: 0, roll: .99, rollDrift: .5, ...more,
});
/** Seconds of every shot, and of every wind-up's start. */
function run(seconds: number, dist: number, more: Partial<MindInput> = {}) {
  const mind = makeFloaterMind(), shots: number[] = [], windups: number[] = [];
  let was: number | null = null;
  for (let i = 1; i * dt <= seconds; i++) {
    const out = mind.step(input(dist, more)), charge = spitCharge(mind.debug());
    if (charge !== null && was === null) windups.push(i * dt);
    if (out.fire) shots.push(i * dt);
    was = charge;
  }
  return { shots, windups };
}

describe('the floater\'s attack', () => {
  it('winds up the moment it may and fires within a second, even on the worst rolls', () => {
    for (const d of [4, 7, 9.9]) expect(run(1.2, d).shots[0]!).toBeLessThan(1);
  });
  it('warns before EVERY shot, long enough to step aside', () => {
    const { shots, windups } = run(12, 7);
    expect(shots.length).toBeGreaterThanOrEqual(4);
    expect(windups.length).toBeGreaterThanOrEqual(shots.length);
    shots.forEach((s, i) => expect(s - windups[i]!).toBeGreaterThan(.8));
    for (let i = 1; i < shots.length; i++) expect(shots[i]! - shots[i - 1]!).toBeLessThan(3.6);
  });
  it('goes on spitting with an arm shot off', () => {
    const missing = { armL: false, armR: true, legL: false, legR: false };
    expect(run(1.2, 7, { missing }).shots[0]!).toBeLessThan(1);
    expect(run(1.2, 7, { missing: { ...missing, armL: true } }).shots[0]!).toBeLessThan(1);
  });
  it('a hard hit breaks the wind-up and the shot never comes; the next one starts over', () => {
    const mind = makeFloaterMind();
    for (let i = 0; i < 40; i++) mind.step(input(7));
    expect(breaksSpit(mind.debug().state, { pellets: 6 })).toBe(true);
    expect(breaksSpit(mind.debug().state, { pellets: 3 })).toBe(false);
    expect(breaksSpit(mind.debug().state, 'blast')).toBe(true);
    expect(breaksSpit('engage', { pellets: 16 })).toBe(false);
    mind.stagger(.7);
    expect(spitCharge(mind.debug())).toBeNull();
    let fired = 0;
    for (let i = 1; i < 120 && !fired; i++) if (mind.step(input(7)).fire) fired = i * dt;
    expect(fired).toBeGreaterThan(.7 + FLOATER_TUNING.aimSec - .1);
  });
});

describe('what the player sees of it', () => {
  it('the glow is there from the start and ends several times bigger and brighter', () => {
    const a = spitGlow(0), b = spitGlow(1);
    expect(a.level).toBeGreaterThan(.2);
    expect(b.level).toBeCloseTo(1);
    expect(b.width / a.width).toBeGreaterThan(3);
  });
  it('the body swells with it and sags back soon after', () => {
    let s = 0;
    for (let c = 0; c <= 1; c += .02) s = stepSpitSwell(s, c, .018);
    expect(s).toBeGreaterThan(.99);
    for (let i = 0; i < 15; i++) s = stepSpitSwell(s, null, 1 / SPIT_TELL.deflate / 15 + 1e-6);
    expect(s).toBe(0);
  });
  it('the ball keeps its look in flight; the warbull\'s rocket has none', () => {
    const world = { hitsWorld: () => false, hitsPlayer: () => false, hitsActor: () => false };
    const { live } = stepRockets([spawnRocket([0, 0, 0], [0, 0, 1], 1, 'fire'), spawnRocket([0, 0, 0], [0, 0, 1], 2)], .1, world);
    expect(live.map(r => r.look)).toEqual(['fire', undefined]);
    expect(live[0]!.pos[2]).toBeCloseTo(ROCKET.speed * .1);
  });
});
