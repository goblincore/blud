// @vitest-environment happy-dom
// src/lab/sdf-zombie/webgpu/game-pellet-hits.test.ts
//
// Exercise player hitscan through the same clipping and wound dispatch as travelling rounds.
import { expect, it, vi } from 'vitest';
import { makeAdrenaline } from '../adrenaline';
import type { Vec3 } from '../types';
import type { GameContext } from './game-context';
import { stepPelletHits } from './game-pellet-hits';
import { PLAYER } from './game-player';
import { setProjectileSpeed, spawnSlug } from './game-weapon';

vi.mock('../body-field', () => ({
  traceField: (body: { clusters: { center: Vec3 }[] }) => (p: Vec3) => {
    const [x, y, z] = body.clusters[0]!.center;
    return Math.hypot(p[0] - x, p[1] - y, p[2] - z) - 0.2;
  },
}));

function fixture() {
  const actor = (dist: number) => ({
    posed: () => ({ clusters: [{ limb: 'torso', center: [0, PLAYER.eye - .05 * dist, -dist] }] }),
    beginHits: vi.fn(), endHits: vi.fn(), hitSlug: vi.fn(),
  });
  const near = actor(6), far = actor(12);
  const slug = setProjectileSpeed(spawnSlug([.2, 1.3, -.5], [0, -.05, -1], undefined, true), 'hitscan');
  const round = vi.fn();
  const ctx = {
    vfx: { damageMarks: { round } },
    player: { player: { pos: [0, 0, 0] }, adrenaline: makeAdrenaline() },
    world: { level: {}, actors: [far, near], colliders: [] },
    weapon: { pellets: [slug] }, bake: { chunks: [] }, render: {}, boot: {},
    telemetry: { telemetry: { begin: vi.fn(), end: vi.fn() } },
  } as unknown as GameContext;
  return { near, far, ctx, slug, round };
}

it.each([0, 1 / 120, 1 / 30])('hits the nearer torso once before the floor at dt %s', dt => {
  const { near, far, ctx, slug, round } = fixture();
  stepPelletHits(ctx, dt);
  expect(near.hitSlug).toHaveBeenCalledWith(expect.any(Array), expect.any(Array), slug.shot);
  expect(round).not.toHaveBeenCalled(); // a round in a body marks no wall
  expect(near.endHits).toHaveBeenCalledOnce();
  expect(far.hitSlug).not.toHaveBeenCalled();
  expect(ctx.weapon.pellets).toHaveLength(0);
});

it('stops at a thin wall between the eye and muzzle', () => {
  const { near, far, ctx, slug, round } = fixture();
  Object.assign(ctx.world, { colliders: [{ min: [-2, 0, -.25], max: [2, 3, -.2] }] });
  stepPelletHits(ctx, 1 / 60);
  expect(slug.pos[2]).toBeCloseTo(-.2);
  expect(round).toHaveBeenCalledWith(slug, expect.any(Array), slug.pos, true, 'slug'); // the wall is marked
  expect(near.hitSlug).not.toHaveBeenCalled();
  expect(far.hitSlug).not.toHaveBeenCalled();
  expect(ctx.weapon.pellets).toHaveLength(0);
});

it('discards an unobstructed miss in the same tick', () => {
  const { ctx } = fixture();
  ctx.weapon.pellets[0]!.vel = [1, 0, 0];
  stepPelletHits(ctx, .001);
  expect(ctx.weapon.pellets).toHaveLength(0);
});
