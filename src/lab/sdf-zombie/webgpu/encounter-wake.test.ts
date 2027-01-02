// Who wakes, and who stays asleep (encounter-director.ts WAKE). The ring's rooms 1-2-3-4 stand in a square round a solid
// block: 1 and 3 are two rooms apart on foot and about 9 m apart through it.
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../types';
import { createEncounterDirector, type EncounterAgent } from './encounter-director';
import { createEncounterNavigation } from './encounter-navigation';
import { ROOMS, TUNNELS, levelColliders } from './game-level';
import { roomReach } from './room-reach';

const boxes = levelColliders(), nav = createEncounterNavigation(ROOMS, TUNNELS, boxes);
const director = (gates: { min: Vec3; max: Vec3 }[] = []) => createEncounterDirector(nav, boxes, undefined, roomReach(nav.roomAt, TUNNELS, () => gates));
/** Facing away from the middle of the ring, so it sees nothing. */
const body = (id: number, x: number, z: number, more: Partial<EncounterAgent> = {}): EncounterAgent =>
  ({ id, pos: [x, 0, z], home: [x, 0, z], yaw: Math.atan2(x, z), room: nav.roomAt([x, 0, z]), soldier: false, disabled: false, ...more });
const player = { x: -3, z: -3, room: 1 };
const sameRoom = body(1, -7, -7), joined = body(2, 4.8, -4.8), twoAway = body(3, 3, 3);

describe('who wakes', () => {
  it('gunfire wakes the same room and the one joined to it, and nobody two rooms away however near', () => {
    const d = director(), agents = [sameRoom, joined, twoAway];
    expect(Math.hypot(twoAway.pos[0] - player.x, twoAway.pos[2] - player.z)).toBeLessThan(12);
    expect([...d.update(agents, player, false, .1).values()].map(o => o.mode)).toEqual(['idle', 'idle', 'idle']);
    for (let i = 0; i < 60; i++) {
      const orders = d.update(agents, player, i % 5 === 0, .1);
      expect(orders.get(3)).toMatchObject({ mode: 'idle', moveTarget: null, player: null });
      expect(orders.get(1)!.mode).not.toBe('idle');
      expect(orders.get(2)!.mode).not.toBe('idle');
    }
  });
  it('a closed gate keeps gunfire out of the next room', () => {
    const t = TUNNELS.find(q => q.name === 'tunnel-1-2')!;
    const orders = director([{ min: [-.1, 0, t.minZ], max: [.1, 2, t.maxZ] }]).update([sameRoom, joined], player, true, .1);
    expect(orders.get(1)!.mode).not.toBe('idle');
    expect(orders.get(2)!.mode).toBe('idle');
  });
  it('being hurt wakes that one alone, from any distance', () => {
    const d = director(), other = body(4, 7, 7);
    const orders = d.update([{ ...twoAway, hurt: true }, other], player, false, .1);
    expect(orders.get(3)!.mode).toBe('pursue');
    expect(orders.get(4)!.mode).toBe('idle');
  });
  it('notices a player at its back only from very near', () => {
    const at = (m: number) => director().update([body(1, -6, -6)], { x: -6 + m, z: -6 + m * .01, room: 1 }, false, .1).get(1)!.visible;
    expect(at(2)).toBe(true);
    expect(at(4)).toBe(false);
  });
  it('a woken body still gives chase through the rooms', () => {
    const d = director(), agents = [joined];
    d.update(agents, player, true, .1);
    const order = d.update(agents, { x: -3, z: 3, room: 4 }, false, .1).get(2)!;
    expect(order.mode).toBe('pursue');
    expect(order.moveTarget).not.toBeNull();
  });
  it('a sealed group waiting to be sent in still hears through the wall', () => {
    expect(director().update([{ ...twoAway, hearsThroughWalls: true }], player, true, .1).get(3)!.mode).not.toBe('idle');
  });
});

describe('a floater takes its own turn to fire', () => {
  const open = createEncounterDirector(nav, []);
  const gunner = (id: number, x: number, z: number, more: Partial<EncounterAgent> = {}) => body(id, x, z, { soldier: true, ranged: true, yaw: Math.atan2(-1 - x, -8 - z), ...more });
  const target = { x: -1.5, z: -8, room: 1 };
  it('may fire from beyond the shared lane\'s 6 m, where another gunner may not', () => {
    open.clear();
    expect(open.update([gunner(1, -8, -2, { fireRange: 11 })], target, false, .1).get(1)!.fireAllowed).toBe(true);
    open.clear();
    expect(open.update([gunner(1, -8, -2)], target, false, .1).get(1)!.fireAllowed).toBe(false);
  });
  it('two do not start on one beat', () => {
    open.clear();
    const two = [gunner(1, -8, -2, { fireRange: 11 }), gunner(2, -2, -1.5, { fireRange: 11 })];
    const firing = () => [...open.update(two, target, false, .1).values()].filter(o => o.fireAllowed).length;
    expect(firing()).toBe(1);
    for (let i = 0; i < 4; i++) firing();
    expect(firing()).toBe(2);
  });
});
