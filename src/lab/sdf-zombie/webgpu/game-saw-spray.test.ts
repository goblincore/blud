// @vitest-environment happy-dom
// src/lab/sdf-zombie/webgpu/game-saw-spray.test.ts
//
// Check the split pulse on the real zombie with each effect enabled independently.
import { expect, it, vi } from 'vitest';
import { createBloodSim } from '../blood-sim';
import { ZOMBIE } from '../body';
import { buildBody, DEFAULT_BUILD_OPTS } from '../build-body';
import type { Vec3 } from '../types';
import { cross, dot, normalize, sub } from '../vec';
import type { ZombieActor } from './game-actor';
import type { GameContext } from './game-context';
import { spraySawSlice } from './chainsaw/spray';
import { rngStreams } from './rng';

const body = buildBody(ZOMBIE, DEFAULT_BUILD_OPTS);
const actor = { id: 4, posed: () => body } as unknown as ZombieActor;
const point: Vec3 = [0, 1.2, 0], bar: Vec3 = [0, 0, -1], vertical: Vec3 = [1, 0, 0];

function fixture(bleedEnabled: boolean) {
  const bloodSim = createBloodSim();
  const meatGib = { ready: () => true, throw: vi.fn(() => true) };
  const boot = { nextEmitterStream: 10, meatGib };
  const ctx = { vfx: { bleedEnabled, bloodSim }, boot } as unknown as GameContext;
  return { ctx, bloodSim, boot };
}

it('fans out to both sides from the cut without filling the gap with meat', () => {
  const { ctx, bloodSim, boot } = fixture(true);
  expect(spraySawSlice(ctx, actor, point, vertical, bar, false)).toBe(0);
  expect(boot.meatGib.throw).not.toHaveBeenCalled();
  const drops = bloodSim.droplets;
  expect(drops.length).toBeLessThanOrEqual(40);
  expect(drops.some(d => d.vel[0] > 0)).toBe(true);
  expect(drops.some(d => d.vel[0] < 0)).toBe(true);
  expect(drops.every(d => Math.abs(d.pos[0]) <= 0.02 && d.vel[2] > 0)).toBe(true);
  const heights = drops.map(d => d.pos[1]);
  expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(0.14);
});

it('respects the bleed switch without suppressing the saw meat pool', () => {
  const { ctx, bloodSim, boot } = fixture(false);
  const draw = vi.spyOn(rngStreams, 'bleed');
  try {
    expect(spraySawSlice(ctx, actor, point, vertical, bar, true)).toBe(2);
    expect(boot.meatGib.throw).toHaveBeenCalledTimes(2);
    expect(draw).not.toHaveBeenCalled();
    expect(boot.nextEmitterStream).toBe(10);
    expect(bloodSim.droplets).toHaveLength(0);
  } finally { draw.mockRestore(); }
});

for (const normal of [[0, 1, 0] as Vec3, normalize([1, 1, 0])]) {
  it('spaces the pulse along the chain for ' + normal.join(','), () => {
    const { ctx, bloodSim, boot } = fixture(true);
    expect(spraySawSlice(ctx, actor, point, normal, bar, true)).toBe(2);
    expect(boot.nextEmitterStream - 10).toBeLessThanOrEqual(4);
    const drops = bloodSim.droplets;
    expect(drops.length).toBeLessThanOrEqual(40);
    expect(drops.some(d => dot(d.vel, normal) > 0)).toBe(true);
    expect(drops.some(d => dot(d.vel, normal) < 0)).toBe(true);
    expect(drops.every(d => Math.abs(dot(sub(d.pos, point), normal)) <= 0.02)).toBe(true);
    const widths = drops.map(d => dot(d.pos, cross(bar, normal)));
    expect(Math.max(...widths) - Math.min(...widths)).toBeGreaterThan(0.12);
  });
}

it('skips planes missing the torso', () => {
  const { ctx, boot } = fixture(true);
  expect(spraySawSlice(ctx, actor, [0, 3, 0], [0, 1, 0], bar, true)).toBe(0);
  expect(spraySawSlice(ctx, actor, [1, 1.2, 0], vertical, bar, true)).toBe(0);
  expect(boot.nextEmitterStream).toBe(10);
  expect(boot.meatGib.throw).not.toHaveBeenCalled();
});
