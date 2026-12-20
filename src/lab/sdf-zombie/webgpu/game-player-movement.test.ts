// src/lab/sdf-zombie/webgpu/game-player-movement.test.ts
//
// Check that last tick's chainsaw pull goes through normal player input and collision.
import { describe, expect, it } from 'vitest';
import { SAW_CUT } from './chainsaw/cut';
import type { GameContext } from './game-context';
import { PLAYER, type PlayerState } from './game-player';
import { stepPlayerMovement } from './game-player-movement';
import { FLAT_GROUND } from './level-ground';

function walkWithSaw({ held = [], frozen = false, dead = false, wall = false }: {
  held?: string[]; frozen?: boolean; dead?: boolean; wall?: boolean;
} = {}) {
  const player: PlayerState = { pos: [0, 0, 0], vel: [0, 0, 0], yaw: 0, pitch: 0, grounded: true };
  const ctx = {
    player: { player, holdPlayerPose: frozen, bulletTime: { intensity: 0 } },
    weapon: { chainsaw: { pull: () => SAW_CUT.pull }, pellets: [] },
    world: {
      loop: { vitals: { dead } }, actors: [], level: { ground: FLAT_GROUND },
      colliders: wall ? [{ min: [-2, 0, -2], max: [2, 2, -1] }] : [],
    },
  } as unknown as GameContext;
  for (let i = 0; i < 60; i++) stepPlayerMovement(ctx, 1 / 60, held);
  return player;
}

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
