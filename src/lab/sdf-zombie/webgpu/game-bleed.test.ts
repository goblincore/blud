// src/lab/sdf-zombie/webgpu/game-bleed.test.ts
//
// throwSawFlesh (game-bleed.ts): the chainsaw's torn meat, through the smallest ctx it reads (ctx.boot.meatGib and, for
// the spawn centre, ctx.world.level: a room level here, so no centre).
import { describe, expect, it, vi } from 'vitest';
import { throwSawFlesh } from './game-bleed';
import { SAW_FLESH } from './chainsaw/cut';
import { FLESH_BITS } from '../flesh-bits';
import type { GameContext } from './game-context';
import type { ZombieActor } from './game-actor';
import type { MeatGibLeaf } from './game-meat-gib';
import type { Wound } from '../damage';
import type { Primitive, Vec3 } from '../types';

type Throw = Parameters<MeatGibLeaf['throw']>;

function fixture(opts: { ready?: boolean; takes?: (n: number) => boolean } = {}) {
  const state = { ready: opts.ready ?? true };
  const calls: Throw[] = [];
  const meat = {
    ready: () => state.ready,
    throw: vi.fn((...args: Throw) => { calls.push(args); return opts.takes ? opts.takes(calls.length) : true; }),
  };
  const ctx = { boot: { meatGib: meat }, world: { level: { def: {} } } } as unknown as GameContext;
  const prims: Primitive[] = [{ a: [0, 1.2, 0], b: [0, 1.5, 0], radius: 0.16, scale: [1, 1, 1], blendK: 0.05, limb: 'torso', cluster: 0 } as unknown as Primitive];
  const actor = (id: number) => ({
    id, pose: () => ({ pos: [0, 0, 0] as Vec3, yaw: 0 }), posed: () => ({ prims, split: null }),
  }) as unknown as ZombieActor;
  const wound: Wound = { primIdx: 0, local: [0, 0, 0.16], radius: 0.05, type: 'blast', ageSec: 0 } as Wound;
  const point: Vec3 = [0, 1.35, 0.16], chain: Vec3 = [0, -1, 0];
  const go = (a: ZombieActor) => throwSawFlesh(ctx, a, wound, point, chain);
  return { state, calls, meat, actor, go };
}

describe('throwSawFlesh', () => {
  it('throws nothing, and rolls nothing, until the meat mesh is ready', () => {
    const f = fixture({ ready: false }), a = f.actor(3);
    for (let i = 0; i < 5; i++) expect(f.go(a)).toBe(0);
    expect(f.meat.throw).not.toHaveBeenCalled();
    // The stream was not spent while it waited: the first throw once ready is a fresh actor's first throw.
    f.state.ready = true;
    f.go(a);
    const g = fixture();
    g.go(g.actor(3));
    expect(f.calls).toEqual(g.calls);
  });

  it('with no meat leaf at all it throws nothing', () => {
    const f = fixture();
    const ctx = { boot: {}, world: { level: { def: {} } } } as unknown as GameContext;
    expect(throwSawFlesh(ctx, f.actor(1), { primIdx: 0, local: [0, 0, 0], radius: 0.05, type: 'blast', ageSec: 0 } as Wound, [0, 1, 0], [0, -1, 0])).toBe(0);
  });

  it('every chunk goes to the saw\'s own pool, at the saw\'s size, from the bar\'s contact', () => {
    const f = fixture(), a = f.actor(3);
    for (let i = 0; i < 20; i++) f.go(a);
    expect(f.calls).toHaveLength(20 * SAW_FLESH.count);
    for (const [pos, vel, angVel, r, from, tag] of f.calls) {
      expect(tag).toBe('saw-meat');
      expect(from).toBeNull();   // a room level: no sector clamp
      expect(r).toBeGreaterThanOrEqual(FLESH_BITS.size[0] * SAW_FLESH.scale - 1e-9);
      expect(r).toBeLessThanOrEqual(FLESH_BITS.size[1] * SAW_FLESH.scale + 1e-9);
      for (const v of [pos, vel, angVel]) expect(v.every(Number.isFinite)).toBe(true);
      expect(Math.hypot(pos[0] - 0, pos[1] - 1.35, pos[2] - 0.16)).toBeLessThan(0.1);
    }
  });

  it('the stream is the actor\'s own: two runs on the same actor id are identical, another id differs', () => {
    const run = (id: number) => { const f = fixture(), a = f.actor(id); for (let i = 0; i < 12; i++) f.go(a); return f.calls; };
    expect(run(3)).toEqual(run(3));
    expect(run(3)).not.toEqual(run(4));
  });

  it('one actor\'s throws do not move another\'s stream', () => {
    const alone = fixture(), a = alone.actor(3);
    for (let i = 0; i < 6; i++) alone.go(a);
    const mixed = fixture(), b = mixed.actor(3), other = mixed.actor(9);
    for (let i = 0; i < 6; i++) { mixed.go(other); mixed.go(b); }
    expect(mixed.calls.filter((_, i) => i % 2 === 1)).toEqual(alone.calls);
  });

  it('returns the chunks actually thrown, not the chunks asked', () => {
    const all = fixture();
    expect(all.go(all.actor(3))).toBe(SAW_FLESH.count);
    const none = fixture({ takes: () => false });
    expect(none.go(none.actor(3))).toBe(0);
    expect(none.meat.throw).toHaveBeenCalledTimes(SAW_FLESH.count);
  });
});
