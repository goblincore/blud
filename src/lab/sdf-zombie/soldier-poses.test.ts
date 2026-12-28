import { afterEach, describe, expect, it } from 'vitest';
import { firingWalk, pickFirePose, setFirePose, type FirePose } from './soldier-poses';
import { GUNNER_TUNING, makeSoldierBrain, SOLDIER_TUNING, stepSoldierBrain, type SoldierBrain, type SoldierInput, type SoldierOutput } from './soldier-brain';

afterEach(() => { setFirePose(null); });

const share = (dist: number, last: FirePose | null = null) => {
  const n: Record<string, number> = { stand: 0, low: 0, kneel: 0, hip: 0 };
  for (let i = 0; i < 1000; i++) n[pickFirePose(dist, i / 1000, last)]!++;
  return n;
};

describe('picking a pose', () => {
  it('kneels far off, never up close, and uses all four in between', () => {
    expect(share(6).kneel).toBeGreaterThan(share(3).kneel!);
    expect(share(1.8)).toMatchObject({ kneel: 0, low: 0 });
    for (const n of Object.values(share(3))) expect(n).toBeGreaterThan(100);
  });

  it('seldom repeats himself', () => {
    expect(share(3, 'low').low).toBeLessThan(share(3).low! / 2);
  });

  it('can be held to one, and refuses a name it does not know', () => {
    setFirePose('kneel');
    expect(share(1).kneel).toBe(1000);
    expect(() => setFirePose('lying')).toThrow(/stand, low, kneel, hip/);
  });

  it('walks in from afar, back when crowded, and round at a good range', () => {
    expect(firingWalk(6, 1.6, 1)).toMatchObject({ along: 1, across: 0 });
    expect(firingWalk(1.9, 1.6, 1)).toMatchObject({ along: -1 });
    expect(firingWalk(2.6, 1.6, -1)).toMatchObject({ along: 0, across: -1 });
    expect(5 - firingWalk(3.4, 1.6, 1).metres).toBeGreaterThan(2);
  });
});

describe('a burst fired in a pose', () => {
  const INPUT: SoldierInput = {
    dt: 1 / 60, self: { x: 0, z: 0, yaw: 0, room: 1 }, player: { x: 0, z: 5, room: 1 }, alerted: true, roll: 0, rollDrift: 0.5, lineOfSight: true,
  };
  /** Steps one whole burst, from the first aim to the end of the settle. */
  const burst = (over: Partial<SoldierInput> = {}, tuning = SOLDIER_TUNING): SoldierOutput[] => {
    let brain: SoldierBrain = { ...makeSoldierBrain(), alert: true, driftT: 0 };
    const out: SoldierOutput[] = [];
    for (let i = 0; i < 600; i++) {
      const o = stepSoldierBrain(brain, { ...INPUT, ...over }, tuning);
      brain = o.brain;
      if (o.weaponUp) out.push(o); else if (out.length) return out;
    }
    throw new Error('the burst never ended');
  };

  it.each(['stand', 'low', 'kneel'] as const)('plants and holds "%s" until the burst is over', pose => {
    setFirePose(pose);
    const b = burst();
    expect(b.every(o => o.pose === pose && o.halt && o.target === null)).toBe(true);
    expect(b.filter(o => o.fire).length).toBeGreaterThan(1);
  });

  it('keeps walking at the player while he fires from the hip', () => {
    setFirePose('hip');
    const b = burst();
    expect(b.every(o => o.pose === 'hip' && !o.halt && o.target![2] > 2)).toBe(true);
    expect(b.filter(o => o.fire).length).toBeGreaterThan(1);
  });

  it('stands and fires when there is nowhere to walk', () => {
    setFirePose('hip');
    expect(burst({ canMoveTo: () => false }).every(o => o.halt && o.pose === 'stand')).toBe(true);
  });

  it.each(['low', 'kneel'] as const)('comes up out of "%s" when the player gets close, and stays up for that burst', pose => {
    setFirePose(pose);
    let brain: SoldierBrain = { ...makeSoldierBrain(), alert: true, driftT: 0 }, shots = 0;
    const seen: (FirePose | null)[] = [];
    for (let i = 0; i < 120 && shots < 2; i++) {
      // In to 2 m during the aim, then back out again.
      const o = stepSoldierBrain(brain, { ...INPUT, player: { x: 0, z: i > 15 && i < 40 ? 2 : 5, room: 1 } }, SOLDIER_TUNING);
      brain = o.brain;
      if (o.weaponUp) seen.push(o.pose);
      if (o.fire) shots++;
    }
    expect(shots).toBe(2);
    expect(seen[0]).toBe(pose);
    expect(seen.slice(20).every(p => p === 'stand')).toBe(true);
  });

  it('gives the same half second of warning whatever the pose', () => {
    for (const pose of ['stand', 'low', 'kneel', 'hip'] as const) {
      setFirePose(pose);
      expect(burst().findIndex(o => o.fire) / 60).toBeGreaterThanOrEqual(0.48);
    }
  });

  it('is the soldier\'s alone', () => {
    setFirePose('kneel');
    for (const [weapon, tuning] of Object.entries(GUNNER_TUNING)) {
      if (weapon !== 'shotgun') expect(burst({}, tuning).every(o => o.pose === null && o.halt), weapon).toBe(true);
    }
  });
});
