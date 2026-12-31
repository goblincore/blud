// @vitest-environment happy-dom
// Teleporters, kill events and a trigger that waits, through the real loop step (game-loop.ts stepLoop).
import { describe, expect, it, vi } from 'vitest';
import type { GameContext } from './game-context';
import { createLoop, stepLoop } from './game-loop';
import type { LevelDef } from './level-def';

const box = (x: number) => ({ min: [x - 1, 0, -1] as [number, number, number], max: [x + 1, 2, 1] as [number, number, number] });

function setup() {
  const def = {
    ammo: 'infinite', loadout: ['melee'], completeOn: 'level.end', pickups: [], gates: [], cues: [],
    triggers: [
      { id: 'pad-0', event: 'teleport.0', once: false, box: box(5) },
      { id: 'pad-1', event: 'teleport.1', once: false, box: box(20) },
      { id: 'exit', event: 'level.end', once: true, box: box(40), needs: 'kills.first' },
    ],
    teleports: [{ id: 't0', on: 'teleport.0', pos: [20, 0, 0], yaw: 1.5 }, { id: 't1', on: 'teleport.1', pos: [5, 0, 0], yaw: 0 }],
    kills: [{ event: 'kills.first', spawns: ['a', 'b'] }],
  } as unknown as LevelDef;
  const actor = (id: number) => ({ id, down: false, motionFrame() { return { collapsed: this.down }; } });
  const a = actor(1), b = actor(2);
  const player = { pos: [0, 0, 0], vel: [3, 0, 0], yaw: 0, pitch: 0, grounded: true, stepLag: 0.2 };
  const ctx = {
    world: { level: { def, ground: { floorAt: () => 0 } }, actors: [a, b], spawnActors: new Map([['a', a], ['b', b]]), openGates: new Set() },
    player: { player }, weapon: { slotState: { live: 'flail' } }, demo: { wanderFrozen: true },
    telemetry: { telemetry: { event: vi.fn() } },
  } as unknown as GameContext;
  const rt = createLoop(ctx);
  ctx.world.loop = rt;
  return { ctx, rt, player, a, b };
}

describe('stepLoop: level events', () => {
  it('a pad moves the player to its far end, still and facing its way, and the pad there does not send them back', () => {
    const { ctx, player } = setup();
    player.pos = [5, 0, 0];
    stepLoop(ctx, 1 / 60);
    expect(player).toMatchObject({ pos: [20, 0, 0], vel: [0, 0, 0], yaw: 1.5, stepLag: 0 });
    for (let i = 0; i < 5; i++) stepLoop(ctx, 1 / 60);
    expect(player.pos[0]).toBe(20);
  });
  it('the exit waits for the last kill, gibbed or down', () => {
    const { ctx, rt, player, a, b } = setup();
    player.pos = [40, 0, 0];
    stepLoop(ctx, 1 / 60);
    a.down = true;
    stepLoop(ctx, 1 / 60);
    expect(rt.done).toBe(false);
    ctx.world.actors.splice(ctx.world.actors.indexOf(b as never), 1);
    for (let i = 0; i < 3; i++) stepLoop(ctx, 1 / 60);
    expect(rt.fired.has('kills.first')).toBe(true);
    expect(rt.done).toBe(true);
  });
});
