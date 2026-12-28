import { afterEach, describe, expect, it } from 'vitest';
import { makeSoldierBrain, SOLDIER_TUNING, stepSoldierBrain } from './soldier-brain';
import { setTemperament, TEMPERAMENT_SPOTS, TEMPERAMENT_TUNING, temperamentOf, type Temperament } from './soldier-temperament';
import { createEncounterDirector, type EncounterAgent } from './webgpu/encounter-director';
import type { EncounterNavigation } from './webgpu/encounter-navigation';
import { makeRng } from './wander';

afterEach(() => { setTemperament(null); });
const BOUNDS = { minX: -9, maxX: 9, minZ: -9, maxZ: 9 };

/** A point man on the brain alone, walking at 3 m/s, against a player standing at the origin. */
function play(lean: Temperament, start: [number, number], secs = 30) {
  let brain = { ...makeSoldierBrain(), alert: true }, x = start[0], z = start[1], round = 0, sum = 0, n = 0;
  const poses = new Set<string>(), rng = makeRng(4);
  let shots = 0;
  for (let t = 0; t < secs; t += 1 / 60) {
    const o = stepSoldierBrain(brain, { dt: 1 / 60, self: { x, z, yaw: Math.atan2(-x, -z), room: 1 }, player: { x: 0, z: 0, room: 1 },
      alerted: true, roll: rng(), rollDrift: rng(), lineOfSight: true, bounds: BOUNDS }, TEMPERAMENT_TUNING[lean]);
    brain = o.brain;
    if (o.fire) { shots++; poses.add(o.pose!); }
    if (o.target && !o.halt) {
      const dx = o.target[0] - x, dz = o.target[2] - z, d = Math.hypot(dx, dz), was = Math.atan2(x, z);
      if (d > 0.01) { const s = Math.min(d, (o.weaponUp ? 1.5 : 3) / 60); x += dx / d * s; z += dz / d * s; }
      const turn = Math.atan2(x, z) - was;
      round += Math.atan2(Math.sin(turn), Math.cos(turn));
    }
    if (t > 8) { sum += Math.hypot(x, z); n++; }
  }
  return { dist: sum / n, round: Math.abs(round), shots, poses };
}

describe('temperaments', () => {
  const rush = play('rush', [0, 7]), flank = play('flank', [0, 7]), plant = play('plant', [0, 7]);

  it('the rusher gets in close, the planter stands off, the flanker goes round', () => {
    expect(rush.dist).toBeLessThan(2.6);
    expect(plant.dist).toBeGreaterThan(4.5);
    expect(flank.round).toBeGreaterThan(Math.PI);
    expect(flank.round).toBeGreaterThan(3 * Math.max(plant.round, 0.5));
    for (const p of [rush, flank, plant]) expect(p.shots).toBeGreaterThan(15);
  });

  it('the rusher never kneels and the planter never fires on the walk', () => {
    expect(rush.poses.has('kneel')).toBe(false);
    expect(plant.poses.has('hip')).toBe(false);
  });

  it('gives none of them a shorter warning', () => {
    for (const t of Object.values(TEMPERAMENT_TUNING)) {
      expect(t.aimSec).toBe(SOLDIER_TUNING.aimSec);
      expect(t.followAimSec).toBe(SOLDIER_TUNING.followAimSec);
    }
  });

  it('makes three men spawned together one of each, and can hold them all to one', () => {
    expect(new Set([7, 8, 9].map(temperamentOf)).size).toBe(3);
    setTemperament('flank');
    expect([1, 2, 3].map(temperamentOf)).toEqual(['flank', 'flank', 'flank']);
    expect(() => setTemperament('brave')).toThrow(/rush, flank, plant/);
  });
});

describe('waiting for a firing lane', () => {
  const nav = { canStand: () => true, canTravel: () => true, route: (_: unknown, goal: unknown) => [goal], follow: (_: unknown, path: unknown[]) => path[0],
    floorAt: () => 0, roomAt: () => 1 } as unknown as EncounterNavigation;
  const agent = (id: number, x: number, z: number, lean?: Temperament): EncounterAgent => ({ id, pos: [x, 0, z], home: [x, 0, z], yaw: Math.atan2(-x, -z),
    room: 1, soldier: true, ranged: true, disabled: false, ...(lean ? { spots: TEMPERAMENT_SPOTS[lean] } : {}) });
  /** Where a man 7 m off is sent while another holds the lane. */
  const sent = (id: number, lean?: Temperament) => {
    const orders = createEncounterDirector(nav, []).update([agent(1, 0, -3), agent(id, 0, 7, lean)], { x: 0, z: 0, room: 1 }, false, 0.1);
    const p = orders.get(id)!.moveTarget!;
    return { range: Math.hypot(p[0], p[2]), bearing: Math.atan2(p[0], p[2]) };
  };

  it('sends each lean to its own kind of place', () => {
    expect(sent(2, 'rush').range).toBeCloseTo(2.4, 5);
    expect(sent(2, 'plant').range).toBeCloseTo(5, 5);
    expect(Math.abs(sent(2, 'flank').bearing)).toBeGreaterThan(0.8);
    expect(sent(2).range).toBeCloseTo(3.8, 5);
  });

  it('sends two flankers round opposite sides', () => {
    expect(Math.sign(sent(2, 'flank').bearing)).toBe(-Math.sign(sent(3, 'flank').bearing));
  });
});
