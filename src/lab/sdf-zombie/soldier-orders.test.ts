import { describe, expect, it } from 'vitest';
import { makeSoldierBrain, stepSoldierBrain } from './soldier-brain';
import { PACE, soldierPace, type PaceInput } from './soldier-pace';
import { TEMPERAMENT_SPOTS, TEMPERAMENT_TUNING, type Temperament } from './soldier-temperament';
import type { Vec3 } from './types';
import { createEncounterDirector, type EncounterAgent } from './webgpu/encounter-director';
import { createEncounterNavigation, type EncounterNavigation } from './webgpu/encounter-navigation';
import { ROOMS, TUNNELS, levelColliders } from './webgpu/game-level';
import { createActorMovement } from './webgpu/actors/movement';
import { stepTurn } from './motion/agile';
import { SOLDIER_PROFILE } from './motion-profile';

// In a crowd every order was decided afresh each frame, and two equally good answers alternated: he turns to where he
// runs, so he flipped back and forth on the spot. These hold each order still.
const DT = 1 / 60;
const PLAYER = { x: 0, z: 0, room: 1 };
const openNav = { canStand: () => true, canTravel: () => true, route: (_: unknown, goal: Vec3) => [goal],
  follow: (_: unknown, path: Vec3[]) => path[0] ?? null, floorAt: () => 0, roomAt: () => 1 } as unknown as EncounterNavigation;
const agent = (id: number, x: number, z: number, lean: Temperament = 'rush'): EncounterAgent => ({ id, pos: [x, 0, z], home: [x, 0, z],
  yaw: Math.atan2(-x, -z), room: 1, soldier: true, ranged: true, disabled: false, spots: TEMPERAMENT_SPOTS[lean] });

describe('the encounter director gives a soldier orders that stick', () => {
  it('keeps him on the post he was sent to while someone crosses it', () => {
    const d = createEncounterDirector(openNav, []), shooter = agent(1, 0, -3), man = agent(2, 0, 7.5), passer = agent(3, 9, 9);
    const all = [shooter, man, passer];
    const post = [...d.update(all, PLAYER, false, DT).get(2)!.moveTarget!] as Vec3;
    for (let i = 0; i < 24; i++) {
      passer.pos = i % 2 ? [post[0], 0, post[2]] : [9, 0, 9];
      expect(d.update(all, PLAYER, false, DT).get(2)!.moveTarget).toEqual(post);
    }
  });

  it('does not switch between two corners when the further one flickers in and out of reach', () => {
    const near: Vec3 = [1, 0, 5], far: Vec3 = [-1, 0, 5];
    let clear = false;
    const nav = { ...openNav, canTravel: () => true, route: (_: unknown, goal: Vec3) => [near, far, goal],
      follow: () => clear ? far : near } as unknown as EncounterNavigation;
    const d = createEncounterDirector(nav, []), all = [agent(1, 0, -3), agent(2, 0, 7.5)];
    const step = () => d.update(all, PLAYER, false, DT).get(2)!.moveTarget;
    for (let i = 0; i < 30; i++) { clear = i % 2 === 1; expect(step()).toEqual(near); }
    clear = true;
    for (let i = 0; i < 12; i++) step();
    expect(step()).toEqual(far);
    clear = false;   // the way is shut: back at once
    expect(step()).toEqual(near);
  });

  it('does not lose the player for a single frame at the edge of a wall, and never fires blind', () => {
    const wall = { min: [-1, 0, 2] as Vec3, max: [1, 3, 2.2] as Vec3 };
    const d = createEncounterDirector(openNav, [wall]), man = agent(2, 5, 7), order = () => d.update([man], PLAYER, false, DT).get(2)!;
    expect(order().visible).toBe(true);
    for (let i = 0; i < 30; i++) {
      man.pos = i % 2 ? [5, 0, 7] : [0, 0, 7];
      const o = order();
      expect(o.visible).toBe(true);
      if (i % 2 === 0) expect(o.fireAllowed).toBe(false);
    }
    man.pos = [0, 0, 7];
    for (let i = 0; i < 20; i++) order();
    expect(order().visible).toBe(false);
  });

  it('makes way for a moment, not for single frames', () => {
    const d = createEncounterDirector(openNav, []), man = agent(2, 0, 7.5), ahead = agent(3, 9, 9);
    const all = [agent(1, 0, -3), man, ahead], modes: string[] = [];
    for (let i = 0; i < 20; i++) {
      const to = d.update(all, PLAYER, false, DT).get(2)!;
      modes.push(to.mode);
      if (i === 0) { const t = to.moveTarget!, l = Math.hypot(t[0], t[2] - 7.5); ahead.pos = [t[0] / l * 0.6, 0, 7.5 + (t[2] - 7.5) / l * 0.6]; }
      else ahead.pos = [9, 0, 9];
    }
    expect(modes.filter((m, i) => i && m !== modes[i - 1]).length).toBeLessThanOrEqual(1);
    expect(modes.at(-1)).toBe('yield');
  });
});

describe('how many shoot at once', () => {
  const men = (n: number, spots: boolean) => Array.from({ length: n }, (_, i) => {
    const a = (i - n / 2) * 0.7, m = agent(i + 1, Math.sin(a) * 5, Math.cos(a) * 5);
    return spots ? m : { ...m, spots: undefined };
  });
  const allowed = (all: EncounterAgent[], seconds: number) => {
    const d = createEncounterDirector(openNav, []), most: number[] = [];
    for (let i = 0; i < seconds / DT; i++) most.push([...d.update(all, PLAYER, false, DT).values()].filter(o => o.fireAllowed).length);
    return most;
  };

  it('lets the first soldier fire at once and two more join in a beat apart, never a fourth', () => {
    const n = allowed(men(5, true), 1.2);
    expect(n[0]).toBe(1);
    expect(n[Math.round(0.3 / DT)]).toBe(1);
    expect(n[Math.round(0.45 / DT)]).toBe(2);
    expect(Math.max(...n)).toBe(3);
  });

  it('keeps every other gunner to one at a time', () => {
    expect(Math.max(...allowed(men(5, false), 1.2))).toBe(1);
  });

  it('hands the lane on when a man stops shooting', () => {
    const d = createEncounterDirector(openNav, []), all = men(5, true), had = new Set<number>();
    for (let i = 0; i < 4 / DT; i++) for (const [id, o] of d.update(all, PLAYER, false, DT)) if (o.fireAllowed) had.add(id);
    expect(had.size).toBe(5);
  });
});

describe('getting to the shot', () => {
  const fight = (roll: number, seconds: number, tuning = TEMPERAMENT_TUNING.flank) => {
    let brain = makeSoldierBrain();
    const shots: number[] = [];
    for (let t = 0; t < seconds; t += DT) {
      const o = stepSoldierBrain(brain, { dt: DT, self: { x: 0, z: 5, yaw: Math.PI, room: 1 }, player: PLAYER, alerted: true, lineOfSight: true, mayFire: true, roll, rollDrift: 0.5 }, tuning);
      brain = o.brain;
      if (o.fire) shots.push(t);
    }
    return shots;
  };

  it('opens up as soon as he has the shot, after the aim and nothing else', () => {
    for (const lean of ['rush', 'flank', 'plant'] as const) {
      const first = fight(0.99, 2, TEMPERAMENT_TUNING[lean])[0]!;
      expect(first, lean).toBeGreaterThanOrEqual(TEMPERAMENT_TUNING[lean].aimSec - 2 * DT);
      expect(first, lean).toBeLessThan(TEMPERAMENT_TUNING[lean].aimSec + 0.1);
    }
  });

  it('does not go long without firing, however the roll falls', () => {
    const shots = fight(0.99, 12), gaps = shots.slice(1).map((t, i) => t - shots[i]!);
    expect(Math.max(...gaps)).toBeLessThan(TEMPERAMENT_TUNING.flank.patience + TEMPERAMENT_TUNING.flank.aimSec + 0.1);
  });
});

describe('the soldier under orders', () => {
  it('drops a move of his own instead of going back to it afterwards', () => {
    const brain = { ...makeSoldierBrain(), alert: true, state: 'engage' as const, moveGoal: [4, 0, 6] as Vec3, moveT: 1 };
    const input = { dt: DT, self: { x: 0, z: 6, yaw: Math.PI, room: 1 }, player: PLAYER, alerted: true, lineOfSight: true, mayFire: false, roll: 0.5, rollDrift: 0.5 };
    const under = stepSoldierBrain(brain, { ...input, ordered: true }, TEMPERAMENT_TUNING.rush);
    expect(under.brain.moveGoal).toBeNull();
    expect(under.target).toBeNull();
  });

  it('runs a long route through short corners, and does not run again the moment he stops', () => {
    const base: PaceInput = { self: { x: 0, z: 0 }, target: [0, 0, 0.5], halt: false, weaponUp: false, player: null, hunting: false, easy: false };
    const speeds = { walkSpeed: 1, runSpeed: 3 };
    expect(soldierPace(false, base, speeds).running).toBe(false);
    expect(soldierPace(false, { ...base, goal: [0, 0, 5] }, speeds).running).toBe(true);
    expect(soldierPace(false, { ...base, goal: [0, 0, 5], sinceTurn: PACE.dwell / 2 }, speeds).running).toBe(false);
    expect(soldierPace(true, { ...base, goal: [0, 0, 5], sinceTurn: 0 }, speeds).running).toBe(true);
  });
});

describe('doorways', () => {
  const ring = createEncounterNavigation(ROOMS, TUNNELS, levelColliders());
  const tunnel = TUNNELS.find(t => t.name === 'tunnel-4-1')!, x = (tunnel.minX + tunnel.maxX) / 2;

  it('knows a narrow doorway from the room beyond it', () => {
    for (const name of ['tunnel-1-2', 'tunnel-2-3', 'tunnel-3-4', 'tunnel-4-1']) {
      const t = TUNNELS.find(q => q.name === name)!;
      expect(ring.passageAt!([(t.minX + t.maxX) / 2, 0, (t.minZ + t.maxZ) / 2]), name).toBeGreaterThanOrEqual(0);
    }
    expect(ring.passageAt!([x, 0, 2])).toBe(-1);
  });

  /** Two men in the next room and a player round the corner in this one: both must come through. */
  const queue = (soldiers: boolean) => {
    const d = createEncounterDirector(ring, levelColliders()), player = { x: x + 2, z: -3.5, room: 1 };
    const men = [agent(1, x, 1.7), agent(2, x, 2.5)].map(m => soldiers ? m : { ...m, spots: undefined, soldier: false });
    return { step: () => d.update(men, player, true, DT), men };
  };

  it('sends soldiers through one at a time, the other holding back from it', () => {
    const { step, men } = queue(true);
    men[0]!.pos = [x, 0, 0];   // already in it
    for (let i = 0; i < 20; i++) {
      men[1]!.pos = [x, 0, 2.2];
      const o = step().get(2)!;
      expect(o.moveTarget).toBeNull();
      expect(o.halt).toBe(true);
    }
    men[0]!.pos = [x + 1.5, 0, -2.5];   // through
    let went = false;
    for (let i = 0; i < 60; i++) went ||= step().get(2)!.moveTarget !== null;
    expect(went).toBe(true);
  });

  it('lets everyone else crowd in as before', () => {
    const { step, men } = queue(false);
    men[0]!.pos = [x, 0, 0];
    men[1]!.pos = [x, 0, 2.2];
    expect(step().get(2)!.moveTarget).not.toBeNull();
  });
});

describe('nothing to run on the spot against', () => {
  const box = { min: [1, 0, -1] as Vec3, max: [2, 1.2, 1] as Vec3 };
  const move = (canTravel: (a: Vec3, b: Vec3) => boolean, from: Vec3, to: Vec3) => {
    const nav = { ...openNav, canTravel } as EncounterNavigation;
    const m = createActorMovement({ profile: SOLDIER_PROFILE, navigation: nav, furniture: [box], start: from, seed: 1 } as never);
    const frame = { rootShift: [...to], restPose: [], floorY: 0 } as never;
    return m.correct({ wander: { pos: to, target: null, speed: 3, idle: 0, heading: 0 }, lastShift: [0, 0, 0], floorY: 0, collapse: { phase: 'standing' },
      agile: { vel: [2, 0, 2] } } as never, frame, from, false, { target: [0, 0, 9] } as never);
  };

  it('slides along a door frame, and what he cannot use of his speed is gone', () => {
    const s = move((_, b) => b[0] <= 0, [0, 0, 0], [0.05, 0, 0.05]);
    expect(s.wander.pos).toEqual([0, 0, 0.05]);
    expect(s.agile!.vel).toEqual([0, 0, 2]);
    expect(move(() => false, [0, 0, 0], [0.05, 0, 0.05]).agile!.vel).toEqual([0, 0, 0]);
  });

  it('is not pushed out of a gap his route goes through', () => {
    expect(move(() => true, [0.6, 0, 0], [0.6, 0, 0.05]).wander.pos).toEqual([0.6, 0, 0.05]);
  });
});

describe('everyone else has the same room to move', () => {
  const box = { min: [1, 0, -1] as Vec3, max: [2, 1.2, 1] as Vec3 };
  const walker = (canTravel: (a: Vec3, b: Vec3) => boolean, from: Vec3, to: Vec3, chasing: boolean, advance: Vec3 | null = null) => {
    const m = createActorMovement({ navigation: { ...openNav, canTravel } as EncounterNavigation, furniture: [box], start: from, seed: 1 } as never);
    const state = { wander: { pos: to, target: [0, 0, 9], speed: 1, idle: 0, heading: 0 }, lastShift: [0, 0, 0], floorY: 0, collapse: { phase: 'standing' } } as never;
    const think = { target: chasing ? [0, 0, 9] : null, advance } as never;
    if (advance) return m.steer(state, think, 1 / 60, { player: null, down: false, panicking: false, meleeCapable: true }).state;
    return m.correct(state, { rootShift: [...to], restPose: [], floorY: 0 } as never, from, false, think);
  };

  it('is not pushed out of a gap his route goes through', () => {
    expect(walker(() => true, [0.6, 0, 0], [0.6, 0, 0.05], true).wander.pos).toEqual([0.6, 0, 0.05]);
  });

  it('slides along what stops him while he is after someone, and keeps his pace', () => {
    const s = walker((_, b) => b[0] <= 0, [0, 0, 0], [0.05, 0, 0.05], true);
    expect(s.wander.pos).toEqual([0, 0, 0.05]);
    expect(s.wander.speed).toBe(1);
  });

  it('stops and picks somewhere else when he was only wandering', () => {
    const s = walker((_, b) => b[0] <= 0, [0, 0, 0], [0.05, 0, 0.05], false);
    expect(s.wander.pos).toEqual([0, 0, 0]);
    expect(s.wander.target).toBeNull();
  });

  it('can lunge from as close to a crate as he can stand, but not into it', () => {
    expect(walker(() => true, [0.6, 0, 0], [0.6, 0, 0], true, [0, 0, 0.1]).wander.pos).toEqual([0.6, 0, 0.1]);
    expect(walker(() => false, [0.6, 0, 0], [0.6, 0, 0], true, [0.1, 0, 0]).wander.pos).toEqual([0.6, 0, 0]);
  });
});

describe('his turn has weight', () => {
  it('never jumps in speed, gets there, and does not go past', () => {
    for (const dt of [1 / 60, 1 / 25]) {
      let turn = 0, yaw = 0, t = 0;
      for (; t < 1; t += dt) {
        const next = stepTurn(turn, 2 - yaw, 7.5, dt);
        if (2 - yaw > 0.3) expect(Math.abs(next - turn)).toBeLessThanOrEqual(70 * dt + 1e-9);
        turn = next; yaw += turn * dt;
        expect(yaw).toBeLessThanOrEqual(2 + 1e-9);
        if (2 - yaw < 0.02) break;
      }
      expect(t).toBeLessThan(0.55);
    }
  });

  it('cannot reverse in one frame, and keeps the way he is turning when either will do', () => {
    expect(stepTurn(7.5, -1, 7.5, 1 / 60)).toBeGreaterThan(0);
    expect(stepTurn(5, -3.1, 7.5, 1 / 60)).toBeGreaterThan(5);
  });
});
