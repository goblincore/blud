// src/lab/sdf-zombie/webgpu/game-blood-mix.test.ts
//
// The game wiring against a fake context: the switch creates nothing while off, a hit emits through the layer
// with the recipe's layers and the real floor, and landings go to the surface stains or to the sim's splats.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ground = { current: null as null | { floorAt(x: number, z: number): number; bounce(): null } };
const ensure = vi.fn();
vi.mock('./game-wound-vfx', () => ({ ensureImpactSplashLayer: (ctx: unknown) => ensure(ctx) }));
vi.mock('./game-hit-trace', () => ({ debrisGround: () => ground.current }));

import { BLOOD_MIX_RECIPES, bloodMixSplashLayers } from '../blood-mix';
import type { BloodSheetLanding } from '../blood-sheet-cards';
import type { GameContext } from './game-context';
import { bloodMixFloorY, bloodMixReport, emitBloodMixBurst, emitBloodMixHit, setBloodMix, stepBloodMixMarks } from './game-blood-mix';
import { makePanelsState } from './game-state-panels';

function fakeLayer(landings: BloodSheetLanding[]) {
  const layer = {
    spriteMode: 'procedural' as string, visible: false, eventCount: 0, sheetsReady: true, sheetsFailed: false,
    emitted: [] as { origin: number[]; direction: number[]; seed: number; opts: Record<string, unknown> }[],
    setSpriteMode: vi.fn((m: string) => { layer.spriteMode = m; }),
    setVisible: vi.fn((v: boolean) => { layer.visible = v; }),
    emit: vi.fn((origin: number[], direction: number[], seed: number, opts: Record<string, unknown>) => {
      layer.emitted.push({ origin, direction, seed, opts }); layer.eventCount++;
      return { origin, direction, seed, lifetime: 1.15, time: 0, floorY: opts.floorY, layers: opts.layers };
    }),
    sheetLandingsOf: vi.fn(() => landings),
  };
  return layer;
}

function fakeCtx(opts: { decals?: boolean; landings?: BloodSheetLanding[]; hitAt?: (from: number[], to: number[]) => unknown } = {}) {
  const layer = fakeLayer(opts.landings ?? []);
  const surfaceBlood = {
    enabled: opts.decals ?? false,
    sweep: vi.fn((from: number[], to: number[]) => (opts.hitAt ? opts.hitAt(from, to) : { pos: to, normal: [0, 1, 0], receiver: 0, t: 1 })),
    deposit: vi.fn(),
  };
  const panels = makePanelsState();
  const ctx = { panels, vfx: { bleedEnabled: true, surfaceBlood, bloodSim: { droplets: [], splats: [] as { pos: number[]; size: number; yaw: number }[], clocks: {} } } };
  // the layer appears only when something asks for it, as ensureImpactSplashLayer does
  ensure.mockImplementation(() => { (panels as unknown as { impactSplashLayer: unknown }).impactSplashLayer ??= layer; });
  return { ctx: ctx as unknown as GameContext, layer, surfaceBlood, sim: ctx.vfx.bloodSim, panels };
}

const marks = (n: number): BloodSheetLanding[] => Array.from({ length: n }, (_, i) => ({
  time: 0.3 + i * 0.02, pos: [i * 0.1, 0, 0] as [number, number, number], size: 0.05 + i * 0.01, yaw: i,
}));

beforeEach(() => { ensure.mockReset(); ground.current = null; });

describe('the switch', () => {
  it('off: creates no layer and steps nothing', () => {
    const { ctx, layer, panels } = fakeCtx();
    expect(setBloodMix(ctx, false)).toMatchObject({ enabled: false, recipe: 'off', available: false, pending: 0 });
    expect(ensure).not.toHaveBeenCalled();
    expect(panels.impactSplashLayer).toBeNull();
    stepBloodMixMarks(ctx, 1 / 60);
    expect(layer.setSpriteMode).not.toHaveBeenCalled();
    expect(layer.sheetLandingsOf).not.toHaveBeenCalled();
  });

  it('on: makes the layer, puts it in sheets mode and shows it; off again: procedural, hidden', () => {
    const { ctx, layer } = fakeCtx();
    expect(setBloodMix(ctx, true)).toMatchObject({ enabled: true, recipe: 'per-hit', available: true });
    expect(ensure).toHaveBeenCalledTimes(1);
    expect(layer.spriteMode).toBe('sheets');
    expect(layer.visible).toBe(true);
    expect(setBloodMix(ctx, 'stump').recipe).toBe('stump');
    expect(setBloodMix(ctx, { base: 'slug', mist: 0.1 }).recipe).toBe('custom');
    expect(setBloodMix(ctx, 'off')).toMatchObject({ enabled: false, recipe: 'off' });
    expect(layer.spriteMode).toBe('procedural');
    expect(layer.visible).toBe(false);
  });

  it('keeps the old switch when the recipe cannot be read', () => {
    const { ctx } = fakeCtx();
    setBloodMix(ctx, 'slug');
    expect(() => setBloodMix(ctx, 'nope')).toThrow();
    expect(bloodMixReport(ctx).recipe).toBe('slug');
  });
});

describe('a hit', () => {
  it('emits with the recipe layers, the slug profile and the floor, and queues its marks', () => {
    const { ctx, layer, panels } = fakeCtx();
    emitBloodMixHit(ctx, BLOOD_MIX_RECIPES.stump, [1, 1.4, 2], [0, 0, 1], 77, 0.25);
    expect(layer.spriteMode).toBe('sheets');
    expect(layer.emitted).toHaveLength(1);
    expect(layer.emitted[0]!.opts.floorY).toBe(0.25);
    expect(layer.emitted[0]!.opts.layers).toEqual(bloodMixSplashLayers(BLOOD_MIX_RECIPES.stump));
    expect(panels.bloodMixPending).toHaveLength(1);
    expect(panels.bloodMixPending[0]!.clock.budget).toBe(16);
    // a pellet leaves no marks: nothing is queued
    emitBloodMixHit(ctx, BLOOD_MIX_RECIPES.pellet, [1, 1.4, 2], [0, 0, 1], 78, 0);
    expect(layer.emitted).toHaveLength(2);
    expect(panels.bloodMixPending).toHaveLength(1);
  });

  it('a burst outside the bleed path (a body blown apart): nothing with the switch off or bleeding frozen', () => {
    const { ctx, layer, panels } = fakeCtx();
    emitBloodMixBurst(ctx, 'stump', [0, 1, 0], [0, 1, 0], 9);
    expect(ensure).not.toHaveBeenCalled();
    expect(panels.impactSplashLayer).toBeNull();
    setBloodMix(ctx, true);
    (ctx.vfx as unknown as { bleedEnabled: boolean }).bleedEnabled = false;
    emitBloodMixBurst(ctx, 'stump', [0, 1, 0], [0, 1, 0], 9);
    expect(layer.emitted).toHaveLength(0);
    (ctx.vfx as unknown as { bleedEnabled: boolean }).bleedEnabled = true;
    emitBloodMixBurst(ctx, 'stump', [0, 1, 0], [0, 1, 0], 9);
    emitBloodMixBurst(ctx, 'stump', [0, 1, 0], [0, 1, 0], 9);
    expect(layer.emitted).toHaveLength(2);
    expect(layer.emitted[0]!.opts.layers).toEqual(bloodMixSplashLayers(BLOOD_MIX_RECIPES.stump));
    // the same seed twice still gives two different bursts
    expect(layer.emitted[0]!.seed).not.toBe(layer.emitted[1]!.seed);
    expect(bloodMixReport(ctx).bursts).toEqual({ stump: 2 });
  });

  it('cannot queue more marks than the in-flight cap however many stumps land at once', () => {
    const { ctx, panels } = fakeCtx();
    for (let i = 0; i < 8; i++) emitBloodMixHit(ctx, BLOOD_MIX_RECIPES.stump, [0, 1, 0], [0, 0, 1], i, 0);
    expect(panels.bloodMixPending.reduce((n, p) => n + p.clock.budget, 0)).toBe(48);
  });

  it('takes the floor from the level: y 0 in a room, the sector floor under the hit otherwise', () => {
    const { ctx } = fakeCtx();
    expect(bloodMixFloorY(ctx, [3, 1.5, 4], undefined)).toBe(0);
    ground.current = { floorAt: (x: number) => (x > 2 ? -1.5 : NaN), bounce: () => null };
    expect(bloodMixFloorY(ctx, [3, 1.5, 4], 0.5)).toBe(-1.5);
    expect(bloodMixFloorY(ctx, [0, 1.5, 4], 0.5)).toBe(0.5);
  });
});

describe('landings', () => {
  it('decals off: the thinned marks become floor splats as their time comes, and the splat cap holds', () => {
    const { ctx, sim, surfaceBlood, panels } = fakeCtx({ landings: marks(30) });
    emitBloodMixHit(ctx, BLOOD_MIX_RECIPES.slug, [0, 1.4, 0], [0, 0, 1], 5, 0);
    stepBloodMixMarks(ctx, 0.2);
    expect(sim.splats).toHaveLength(0);
    for (let i = 0; i < 300; i++) sim.splats.push({ pos: [9, 0, 9], size: 0.1, yaw: 0 });
    for (let i = 0; i < 120; i++) stepBloodMixMarks(ctx, 1 / 60);
    expect(sim.splats).toHaveLength(256);
    const ours = sim.splats.filter(s => s.pos[0] !== 9);
    expect(ours).toHaveLength(8);
    // the eight largest of the thirty
    expect(Math.min(...ours.map(s => s.size))).toBeCloseTo(0.05 + 22 * 0.01, 6);
    expect(surfaceBlood.deposit).not.toHaveBeenCalled();
    expect(panels.bloodMixPending).toHaveLength(0);
    expect(bloodMixReport(ctx).laid).toEqual({ stains: 0, splats: 8, missed: 0 });
  });

  it('decals off on a sector level: a splat goes only on a floor within 2 cm of the burst\'s, else it is missed', () => {
    // marks of the eight largest sit at x = 2.2 .. 2.9: the burst's own floor to 2.35, a ledge 0.5 m up to 2.65, then off the map
    ground.current = { floorAt: (x: number) => (x < 2.35 ? 0.01 : x < 2.65 ? 0.5 : NaN), bounce: () => null };
    const { ctx, sim } = fakeCtx({ landings: marks(30) });
    emitBloodMixHit(ctx, BLOOD_MIX_RECIPES.slug, [0, 1.4, 0], [0, 0, 1], 5, 0);
    stepBloodMixMarks(ctx, 2);
    expect(sim.splats).toHaveLength(2);
    for (const s of sim.splats) { expect(s.pos[1]).toBe(0); expect(s.pos[0]).toBeLessThan(2.35); }
    expect(bloodMixReport(ctx).laid).toEqual({ stains: 0, splats: 2, missed: 6 });
  });

  it('decals on, both sweeps miss: the mark falls back to a floor splat, under the same floor rule', () => {
    const { ctx, sim, surfaceBlood } = fakeCtx({ decals: true, landings: marks(30), hitAt: () => null });
    emitBloodMixHit(ctx, BLOOD_MIX_RECIPES.slug, [0, 1.4, 0], [0, 0, 1], 5, 0);
    stepBloodMixMarks(ctx, 2);
    expect(surfaceBlood.deposit).not.toHaveBeenCalled();
    expect(sim.splats).toHaveLength(8);
    expect(bloodMixReport(ctx).laid).toEqual({ stains: 0, splats: 8, missed: 0 });
    ground.current = { floorAt: () => 0.5, bounce: () => null };
    const again = fakeCtx({ decals: true, landings: marks(30), hitAt: () => null });
    emitBloodMixHit(again.ctx, BLOOD_MIX_RECIPES.slug, [0, 1.4, 0], [0, 0, 1], 5, 0);
    stepBloodMixMarks(again.ctx, 2);
    expect(again.sim.splats).toHaveLength(0);
    expect(bloodMixReport(again.ctx).laid).toEqual({ stains: 0, splats: 0, missed: 8 });
  });

  it('decals on: each mark is swept onto the level and deposited as a stain, never as a splat', () => {
    const { ctx, sim, surfaceBlood } = fakeCtx({ decals: true, landings: marks(30) });
    emitBloodMixHit(ctx, BLOOD_MIX_RECIPES.stump, [0, 1.4, 0], [0, 0, 1], 5, 0);
    stepBloodMixMarks(ctx, 2);
    expect(surfaceBlood.deposit).toHaveBeenCalledTimes(16);
    expect(sim.splats).toHaveLength(0);
    const [hit, drop] = surfaceBlood.deposit.mock.calls[0]! as [{ normal: number[] }, { vel: number[]; size: number }];
    expect(hit.normal).toEqual([0, 1, 0]);
    expect(drop.vel[1]).toBeLessThan(0);
    expect(drop.size).toBeGreaterThan(0);
    expect((drop as { burst?: boolean }).burst).toBe(true);
    expect(bloodMixReport(ctx)).toMatchObject({ decals: true, laid: { stains: 16, splats: 0, missed: 0 } });
  });

  it('decals on: falls back to the ray straight down, and counts a mark that finds no surface', () => {
    let calls = 0;
    ground.current = { floorAt: () => NaN, bounce: () => null };   // off the map: no floor splat to fall back to
    const { ctx, surfaceBlood } = fakeCtx({
      decals: true, landings: marks(30),
      // the flight ray never hits; the fall ray hits for every other mark
      hitAt: (from, to) => (from[0] === to[0] && from[2] === to[2] && calls++ % 2 === 0 ? { pos: to, normal: [0, 1, 0], receiver: 0, t: 1 } : null),
    });
    emitBloodMixHit(ctx, BLOOD_MIX_RECIPES.slug, [-1, 1.4, 0.5], [0, 0, 1], 5, 0);
    stepBloodMixMarks(ctx, 2);
    expect(surfaceBlood.sweep).toHaveBeenCalledTimes(16);
    expect(surfaceBlood.deposit).toHaveBeenCalledTimes(4);
    expect(bloodMixReport(ctx).laid).toEqual({ stains: 4, splats: 0, missed: 4 });
  });

  it('paused: a tick of no time lays nothing and keeps the hit pending', () => {
    const { ctx, sim, panels } = fakeCtx({ landings: marks(30) });
    emitBloodMixHit(ctx, BLOOD_MIX_RECIPES.slug, [0, 1.4, 0], [0, 0, 1], 5, 0);
    stepBloodMixMarks(ctx, 0.6);
    const n = sim.splats.length;
    for (let i = 0; i < 50; i++) stepBloodMixMarks(ctx, 0);
    expect(sim.splats).toHaveLength(n);
    expect(panels.bloodMixPending).toHaveLength(1);
  });
});
