// @vitest-environment happy-dom
// src/lab/sdf-zombie/webgpu/game-spawn.test.ts
//
// Exercise cast assembly through the public API, recording the GPU and actor factory inputs.
import { makeInventory } from './pickups';
import { describe, expect, it, vi } from 'vitest';
import type { ActorOptions } from './game-actor';
import type { GameContext } from './game-context';
import type { RoomDef } from './game-level';
import { FLAT_GROUND } from './level-ground';
import { spawnAll, spawnEnemy, rebuildCast } from './game-spawn';
import { levelSkinLayers } from './level-skins';
import { decapitationRule } from '../head-burst';
import { makePlayerState } from './game-state-player';
import { makeVitals, VITALS } from './player-vitals';

const { build, create, crowdType, release } = vi.hoisted(() => ({
  build: vi.fn(), create: vi.fn(), crowdType: vi.fn(), release: vi.fn(),
}));
vi.mock('./character-view', async importOriginal => ({
  ...await importOriginal<typeof import('./character-view')>(), createCharacterView: build,
}));
vi.mock('./game-actor', () => ({ createZombieActor: create }));
vi.mock('./game-crowd-types', () => ({ crowdTypeFor: crowdType }));
vi.mock('./game-skeleton-actors', () => ({ releaseSkeletonActor: release }));
vi.mock('./game-wound-vfx', () => ({ applyWoundRamp: vi.fn(), faceFor: () => ({}) }));
vi.mock('./body-normal-load', () => ({ loadBodyNormal: () => new Promise(() => {}) }));
vi.mock('./game-chunk-pieces', () => ({ clearSawSlices: vi.fn() }));
vi.mock('./game-mesh-gibs', () => ({ clearMeshGibs: vi.fn() }));

const room = { id: 3, name: 'room3', minX: 0, maxX: 10, minZ: 0, maxZ: 10 } as RoomDef;
function fixture() {
  vi.clearAllMocks();
  const zero = [0, 0, 0];
  const enclosure = { box: { min: zero, max: zero }, walls: {
    negX: zero, negY: zero, negZ: zero, posX: zero, posY: zero, posZ: zero,
  } };
  const scene = { add: vi.fn(), remove: vi.fn() };
  const ctx = {
    boot: { nextId: 7, gameTiles: { createBinding: vi.fn(), track: vi.fn() }, handle: { scene } },
    crowd: { on: false, sourceView: new Map(), typeOfView: new Map(), volumeBound: new Set() },
    render: { sdfLayer: { shellEntry: {}, shellExit: {} }, occluderHull: { update: vi.fn() }, boneRatioOverride: null },
    world: {
      level: { ground: FLAT_GROUND, enclosureFor: () => enclosure, furniture: [],
        spawnList: () => [{ room, kind: 'zombie', pos: [2, 0, 3] }, { room, kind: 'soldier', pos: [3, 0, 2] }] },
      actors: [], roomProbes: { bind: vi.fn() }, encounterHomes: new Map(), encounter: { clear: vi.fn() },
    },
    gibs: { kitRemains: { clear: vi.fn() }, pendingGibs: [], pendingGibImpulses: [] },
    weapon: {}, probes: {}, lighting: { flashlight: {} }, telemetry: { normalGradientMode: 1, normalGradientDebug: 2 },
    vfx: { characterEffects: {}, fleshBase: new Map(), skinShift: new Map(), faceMean: new Map() },
  } as unknown as GameContext;
  const opts: ActorOptions[] = [];
  const object = () => ({ layers: { set: vi.fn() }, visible: true });
  const gpuInputs: { slot?: number; sinkTexture?: unknown }[] = [];
  build.mockImplementation(({ gpu }) => {
    const body = { clusters: [], prims: [] };
    gpuInputs.push(gpu(body));
    const uniforms = Object.fromEntries([
      'woundCfg2', 'perfCfg', 'marchCfg', 'normalGradientCfg', 'aaCfg', 'levelShadowCfg', 'faceCfg', 'faceCfg2',
      'faceGlowRedOnly', 'faceProj', 'boxMin', 'boxMax', 'wallNegX', 'wallNegY', 'wallNegZ', 'wallPosX',
      'wallPosY', 'wallPosZ', 'bounceCfg',
    ].map(key => [key, { value: { set: vi.fn(), setRGB: vi.fn() } }]));
    return { body, dispose: vi.fn(), gpu: {
      object: object(), coneObject: object(), depthPreObject: object(), instCfg: { value: {} }, uniforms,
      setPackBones: vi.fn(), applyMaterial: vi.fn(), setFaceTexture: vi.fn(), setBoneCullMode: vi.fn(), setRefineTail: vi.fn(),
    } };
  });
  create.mockImplementation((o: ActorOptions) => {
    opts.push(o);
    return { id: o.id, characterName: () => o.characterName, view: o.view, character: o.character, posed: () => o.body };
  });
  return { ctx, opts, gpuInputs };
}

describe('enemy spawning', () => {
  it('wires Iron Mauler damage to claw contact and exempts it from proximity bites', () => {
    const { ctx, opts } = fixture();
    const loop = { biteExempt: new Set<number>(), vitals: makeVitals(), inventory: makeInventory(), hurts: [], el: { status: {} } };
    Object.assign(ctx.world, { loop });
    Object.assign(ctx.telemetry, { telemetry: { event: vi.fn() } });
    ctx.player = makePlayerState();
    const actor = spawnEnemy(ctx, 'mauler-iron', room, [2, 0, 3], []);
    expect(loop.biteExempt.has(actor.id)).toBe(true);
    const { mind, onMeleeContact } = opts[0]!;
    const think = mind!.step({
      dt: 1 / 60, self: { x: 2, z: 3, yaw: 0, room: 3 }, player: { x: 2, z: 4.2, room: 3 },
      alerted: true, hasToken: true, drift: 0, roll: .2, rollDrift: .5,
    });
    expect(think.attack?.variant).toBe('rake');
    onMeleeContact!({ actorId: actor.id, variant: think.attack!.variant });
    expect(loop.vitals.health).toBe(VITALS.maxHealth - VITALS.maulerRake);
    expect(ctx.player.hitFeedback.shake).toBeGreaterThan(0);
  });

  it('seats feet on a finite sector floor only, preserves the ID seed and reads colliders live', () => {
    const { ctx, opts } = fixture();
    const spawn = () => spawnEnemy(ctx, 'zombie', room, [2, 7, 3], []);
    spawn();
    ctx.world.level.ground = { ...FLAT_GROUND, floorAt: x => x === 2 ? -3 : NaN };
    spawn();
    spawnEnemy(ctx, 'zombie', room, [5, 7, 3], []);
    expect(opts[0]).not.toHaveProperty('ground');
    expect(opts[1]!.ground).toBe(ctx.world.level.ground);
    expect(opts.map(o => o.start[1])).toEqual([7, -3, 7]);
    expect(opts[0]).toMatchObject({ id: 7, seed: 1337 + 8 * 101, characterName: 'zombie' });
    expect(ctx.world.encounterHomes.get(8)).toEqual([2, -3, 3]);
    ctx.world.colliders = [];
    expect(opts[0]!.colliders!()).toBe(ctx.world.colliders);
    expect(opts[0]!.view.uniforms.normalGradientCfg.value.set).toHaveBeenCalledWith(1, 2, 0, 0);
  });

  it('binds the archived layer and matching kit to the original level slots and late spawns', () => {
    const { ctx, opts } = fixture();
    const previous = location.href;
    try {
      history.replaceState(null, '', '?level=night-train');
      spawnAll(ctx, []);
      ctx.world.actors.push(spawnEnemy(ctx, 'soldier', room, [1, 0, 3], []));
      expect(opts.map(o => o.characterName)).toEqual(['zombie', 'soldier', 'soldier']);
      expect(ctx.world.actors.map(a => levelSkinLayers.get(a))).toEqual([3, 0, 1]);
      expect(build.mock.calls.map(([view]) => view.equipment?.kit))
        .toEqual([undefined, '/assets/lab/soldier-salvage.glb', '/assets/lab/soldier-undead.glb']);
    } finally {
      history.replaceState(null, '', previous);
    }
  });

  it('applies the override only to zombie slots and wires damage and firing by character', () => {
    const { ctx, opts } = fixture();
    ctx.boot.spawnOverride = 'cultist';
    spawnAll(ctx, []);
    expect(opts.map(o => o.characterName)).toEqual(['cultist', 'soldier']);
    expect(opts[0]!.onFire).toBeTypeOf('function');
    expect(opts[0]!.onDecapitate).toBeUndefined();
    expect(opts[0]!.onHeadPop).toBeTypeOf('function');
    spawnEnemy(ctx, 'zombie', room, [0, 0, 0], []);
    expect(opts[2]!.onFire).toBeUndefined();
    expect(opts[2]!.onHeadPop).toBeTypeOf('function');
    expect(opts[2]!.onDecapitate!({ weapon: 'slug', dir: [0, 0, 1] })).toBe(decapitationRule('slug'));
  });

  it('reserves the atlas before building the view, attaches before actor creation and falls back when full', () => {
    const { ctx, gpuInputs } = fixture();
    ctx.crowd.on = true;
    const type = { atlas: { stride: 256, texture: {}, sink: vi.fn() },
      reserveSlot: vi.fn().mockReturnValueOnce(3).mockReturnValue(-1), attachAt: vi.fn() };
    crowdType.mockReturnValue(type);
    const a = spawnEnemy(ctx, 'zombie', room, [0, 0, 0], []);
    expect(gpuInputs[0]!.sinkTexture).toBe(type.atlas.texture);
    expect(gpuInputs[0]!.slot).toBe(3);
    expect(type.attachAt).toHaveBeenCalledWith(a.view, 3);
    expect(type.attachAt.mock.invocationCallOrder[0]).toBeLessThan(create.mock.invocationCallOrder[0]!);
    expect(a.view.object.visible).toBe(false);
    expect(a.view.instCfg.value).toMatchObject({ z: 3 });
    const b = spawnEnemy(ctx, 'zombie', room, [1, 0, 0], []);
    expect(gpuInputs[1]!.slot).toBeUndefined();
    expect(b.view.object.visible).toBe(true);
    expect(type.attachAt).toHaveBeenCalledTimes(1);
  });

  it('releases the old cast before replacing it, keeps IDs monotonic and refreshes the hull', () => {
    const { ctx } = fixture();
    spawnAll(ctx, []);
    const old = ctx.world.actors[0]!;
    rebuildCast(ctx);
    expect(release).toHaveBeenCalledTimes(2);
    expect(old.character!.dispose).toHaveBeenCalledOnce();
    expect(release.mock.invocationCallOrder[1]).toBeLessThan(create.mock.invocationCallOrder[2]!);
    expect(ctx.world.actors.map(a => a.id)).toEqual([9, 10]);
    expect([...ctx.world.encounterHomes.keys()]).toEqual([9, 10]);
    expect(ctx.render.occluderHull.update).toHaveBeenCalledOnce();
  });
});
