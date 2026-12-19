// src/lab/sdf-zombie/webgpu/game-tick.test.ts
//
// Exercise the frame schedule with real time scaling and lightweight substitutes for the game systems.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeGameContext, type GameContext } from './game-context';
import { scalesAt, worldScaleAt, BULLET_TIME } from '../bullet-time';
import { tick } from './game-tick';

const { calls, stage } = vi.hoisted(() => {
  const calls: unknown[][] = [];
  const stage = (name: string) => (_ctx: GameContext, ...args: unknown[]) => { calls.push([name, ...args]); };
  return { calls, stage };
});

vi.mock('./game-seams-capture-views', () => ({ restoreCaptureView: stage('restore') }));
vi.mock('./game-outdoor', () => ({ stepOutdoor: vi.fn() }));
vi.mock('./game-void', () => ({ stepVoid: vi.fn() }));
vi.mock('./game-train', () => ({ stepTrain: vi.fn(), lightSteam: vi.fn() }));
vi.mock('./game-dynamic-light', () => ({ stepDynamicLight: vi.fn() }));
vi.mock('./game-sector-light', () => ({ stepSectorLight: vi.fn() }));
vi.mock('./game-disco', () => ({ stepDisco: vi.fn() }));
vi.mock('./game-egg', () => ({ stepEgg: vi.fn() }));
vi.mock('./game-loop', () => ({ stepLoop: stage('loop') }));
vi.mock('./game-sequence', () => ({ stepSequence: vi.fn() }));
vi.mock('./game-emergence', () => ({ stepEmergence: vi.fn() }));
vi.mock('./gib-sprites', () => ({ billboardGib: vi.fn() }));
vi.mock('./sim-clock', () => ({ advance: vi.fn() }));
vi.mock('./game-demo-record', () => ({ readInputFrame: () => ({ keys: ['KeyW'] }), updateDemoHud: vi.fn() }));
vi.mock('./game-player-input', () => ({ applyInputFrame: stage('input') }));
vi.mock('./game-player-movement', () => ({ stepPlayerMovement: stage('movement') }));
vi.mock('./game-actor-visibility', () => ({ updateActorVisibility: stage('visibility') }));
vi.mock('./game-actor-step', () => ({ stepActors: stage('actors') }));
vi.mock('./game-weapon-step', () => ({ stepWeapons: stage('weapons') }));
vi.mock('./game-shotgun-pose', () => ({ stepShotgunPose: stage('shotgun') }));
vi.mock('./game-pellet-hits', () => ({ stepPelletHits: stage('pellets') }));
vi.mock('./game-projectile-step', () => ({ stepEnemyProjectiles: stage('enemy') }));
vi.mock('./game-projectile-views', () => ({ syncProjectileViews: stage('tracers') }));
vi.mock('./game-gib-step', () => ({ stepGibs: stage('gibs') }));
vi.mock('./game-blood-step', () => ({ stepGameBlood: stage('blood') }));
vi.mock('./game-camera-step', () => ({ stepCamera: stage('camera') }));

describe('frame schedule', () => {
  beforeEach(() => { calls.length = 0; });

  it('restores the capture camera even when the simulation is locked', () => {
    const ctx = makeGameContext();
    ctx.demo.simLocked = true;
    tick(ctx, 1 / 60);
    expect(calls).toEqual([['restore']]);
    expect(ctx.demo.simFrame).toBe(0);
  });

  it.each([false, true])('preserves order, raw recording time and scaled clocks with bullet time %s', on => {
    const ctx = makeGameContext();
    const push = vi.fn();
    Object.assign(ctx.demo, { recorder: { push } });
    Object.assign(ctx.telemetry, { telemetry: { lap: vi.fn() } });
    Object.assign(ctx.render, { postAa: { stepBlastDistort: vi.fn() } });
    Object.assign(ctx.world, { doors: { step: (dt: number) => calls.push(['doors', dt]) } });
    Object.assign(ctx.weapon, { flail: { timeScale: () => 0.5 } });
    const intensity = on ? 1 : 0;
    ctx.player.bulletTime = { on, intensity };

    // Hit-stop halves this long frame. The chunk cap applies only at normal world speed.
    tick(ctx, 0.1);
    expect(push).toHaveBeenCalledWith({ keys: ['KeyW'], dt: 0.1 });
    const world = 0.05 * worldScaleAt(intensity, BULLET_TIME.worldScale);
    const s = scalesAt(intensity);
    const moveDt = 0.05 * s.move, aimDt = 0.05 * s.aim, fireDt = 0.05 * s.fire, reloadDt = 0.05 * s.reload;
    const chunkDt = Math.min(world, 1 / 30);
    expect(calls).toEqual([
      ['restore'], ['loop', world], ['input', { keys: ['KeyW'] }],
      ['movement', moveDt, ['KeyW']], ['doors', world], ['visibility'], ['actors', world],
      ['weapons', world, { moveDt, aimDt, fireDt, reloadDt }], ['shotgun', world, fireDt, reloadDt],
      ['pellets', 0.05 * s.shot], ['enemy', world], ['tracers', world],
      ['gibs', world, chunkDt], ['blood', chunkDt], ['camera', aimDt],
    ]);
  });
});
