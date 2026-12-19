// src/lab/sdf-zombie/webgpu/game-level-rooms.test.ts
//
// Lighting always needs a room, including where gameplay reports a tunnel.

import { describe, expect, it } from 'vitest';
import { makeGameContext } from './game-context';
import { lightingRoomIdAt, roomIdAt } from './game-level-rooms';

function fixture(key: string) {
  const ctx = makeGameContext();
  Object.assign(ctx.world, {
    level: {
      keyAt: () => key,
      rooms: [
        { id: 0, name: 'west', minX: -10, maxX: -2, minZ: -1, maxZ: 1 },
        { id: 1, name: 'east', minX: 2, maxX: 10, minZ: -1, maxZ: 1 },
      ],
    },
  });
  return ctx;
}

describe('room lookup', () => {
  it('uses the level key even when another centre is closer', () => {
    const ctx = fixture('west');
    expect(roomIdAt(ctx, 1, 0)).toBe(0);
    expect(lightingRoomIdAt(ctx, 1, 0)).toBe(0);
  });

  it('assigns tunnel lighting to the closest centre and resolves ties in level order', () => {
    const ctx = fixture('tunnel');
    expect(roomIdAt(ctx, 1, 0)).toBe(-1);
    expect(lightingRoomIdAt(ctx, 1, 0)).toBe(1);
    expect(lightingRoomIdAt(ctx, 0, 0)).toBe(0);
  });
});
