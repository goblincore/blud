// src/lab/sdf-zombie/webgpu/game-player-movement.test.ts
//
// Check that last tick's chainsaw pull goes through normal player input and collision.
import { describe, expect, it } from 'vitest';
import { SAW_CUT } from './chainsaw/cut';
import type { GameContext } from './game-context';
import { PLAYER, type PlayerState } from './game-player';
import { stepPlayerMovement } from './game-player-movement';
import { FLAT_GROUND } from './level-ground';

function walkWithSaw({ held = [], frozen = false, dead = false, wall = false, centerFovDeg = 46, pull = SAW_CUT.pull, strafePct, turnPct }: {
  held?: string[]; frozen?: boolean; dead?: boolean; wall?: boolean;
  centerFovDeg?: number; pull?: number; strafePct?: number; turnPct?: number;
} = {}) {
  const player: PlayerState = { pos: [0, 0, 0], vel: [0, 0, 0], yaw: 0, pitch: 0, grounded: true };
  const ctx = {
    player: { player, centerFovDeg, strafePct, turnPct, holdPlayerPose: frozen, bulletTime: { intensity: 0 } },
    weapon: { chainsaw: { pull: () => pull }, pellets: [] },
    world: {
      loop: { vitals: { dead } }, actors: [], level: { ground: FLAT_GROUND },
      colliders: wall ? [{ min: [-2, 0, -2], max: [2, 2, -1] }] : [],
    },
  } as unknown as GameContext;
  for (let i = 0; i < 60; i++) stepPlayerMovement(ctx, 1 / 60, held);
  return player;
}

describe('extreme fisheye movement', () => {
  it('eases both strafe directions without changing forward or backward speed', () => {
    for (const held of [['KeyW'], ['KeyS'], ['KeyA'], ['KeyD'], ['KeyW', 'KeyD'], ['KeyS', 'KeyA']]) {
      const walk = (centerFovDeg: number) => walkWithSaw({ held, centerFovDeg, pull: 0 }).vel;
      const normal = walk(46);
      expect(walk(38)).toEqual(normal);
      const extreme = walk(26);
      expect(extreme[0]).toBeCloseTo(normal[0] * 0.5);
      expect(extreme[2]).toBeCloseTo(normal[2]);
      const tuned = walkWithSaw({ held, centerFovDeg: 26, strafePct: 32, turnPct: 71, pull: 0 }).vel;
      expect(tuned[0]).toBeCloseTo(normal[0] * 0.32);
      expect(tuned[2]).toBeCloseTo(normal[2]);
    }
    expect(walkWithSaw({ centerFovDeg: 26 }).vel).toEqual(walkWithSaw().vel);
  });
});

describe('chainsaw pull', () => {
  it('adds forward intent that the player can counter without exceeding walk speed', () => {
    expect(walkWithSaw().vel[2]).toBeCloseTo(-PLAYER.walkSpeed * SAW_CUT.pull);
    expect(walkWithSaw({ held: ['KeyS'] }).vel[2]).toBeCloseTo(PLAYER.walkSpeed * (1 - SAW_CUT.pull));
    expect(walkWithSaw({ held: ['KeyW'] }).vel[2]).toBeCloseTo(-PLAYER.walkSpeed);
  });

  it('cannot drag the player through a wall or override blocked input', () => {
    expect(walkWithSaw({ wall: true }).pos[2]).toBeCloseTo(-1 + PLAYER.radius);
    expect(walkWithSaw({ frozen: true }).pos[2]).toBe(0);
    expect(walkWithSaw({ dead: true }).pos[2]).toBe(0);
  });
});
