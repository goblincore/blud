// @vitest-environment happy-dom
// src/lab/sdf-zombie/webgpu/game-weapon-rig.test.ts
//
// The gun's fire path: a slug fired through fire() carries where the player was aiming (the eye and the crosshair's ray) on its provenance.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { GameContext } from './game-context';
import { aimDir, weaponAimPoint, convergedDir, fire, launchSingleRound, launchSlug, muzzleWorld } from './game-weapon-rig';
import { makeWeaponControls } from './game-weapon-settings';
import { selectRound } from './game-weapon-slots';
import { ownsSlot } from './game-loop';
import { eyeOf } from './game-player';
import { SLUG, type Projectile } from './game-weapon';
import type { Vec3 } from '../types';

/** A page with the gun up, loaded and at rest, a player at `pos` looking along (yaw, pitch), and nothing else: no
 *  HUD, no flash rig, no smoke, no game loop. The muzzle locators stand where the gun holds them, beside and under
 *  the eye. */
function page(o: { pos?: Vec3; yaw?: number; pitch?: number; freeAim?: boolean; aim?: { x: number; y: number }; slug?: boolean } = {}) {
  const pellets: Projectile[] = [];
  const player = { pos: o.pos ?? [1, 0, 2], vel: [0, 0, 0], yaw: o.yaw ?? 0.3, pitch: o.pitch ?? -0.05, grounded: true };
  const eye = eyeOf(player as never);
  const node = (dx: number) => { const n = new THREE.Object3D(); n.position.set(eye[0] + 0.2 + dx, eye[1] - 0.12, eye[2] - 0.5); n.updateMatrixWorld(true); return n; };
  const events: unknown[] = [];
  const ctx = {
    player: { player, freeAimOn: o.freeAim ?? false },
    boot: { hudEl: null, handle: { camera: { fov: 58, aspect: 4 / 3 } } },
    world: { loop: null },
    telemetry: { telemetry: { event: (...a: unknown[]) => { events.push(a); } } },
    vfx: { smokePuffs: [] },
    weapon: {
      slotState: { live: 'shotgun', phase: 'up' }, launcher: null, gunReady: true, cooldown: 0, reloadAge: Infinity,
      controls: makeWeaponControls(),
      roundChoices: { pump: 'standard', machinegun: 'standard', pistol: 'splash' },
      infiniteAmmo: true, shells: 2, slugMode: o.slug ?? true, shotAlert: false, recoilPitch: 0, flashAge: 9, fireAge: 9,
      fireBarrels: 0, flashGroup: null, flashTextures: [], muzzleNodes: [node(-0.02), node(0.02)], aim: o.aim ?? { x: 0, y: 0 }, pellets,
    },
  } as unknown as GameContext;
  return { ctx, pellets, eye, events };
}
const unit = (v: Vec3): Vec3 => { const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]; };

it('only the loaded chainsaw moves the shot and crosshair away from the steering input', () => {
  for (const freeAim of [true, false]) {
    const { ctx } = page({ freeAim });
    const original = aimDir(ctx);
    Object.assign(ctx.weapon, { chainsaw: { drift: { x: 0.04, y: 0.01 } } });
    expect(aimDir(ctx)).toEqual(original);
    ctx.weapon.slotState.live = 'chainsaw';
    expect(aimDir(ctx)).not.toEqual(original);
    expect(aimDir(ctx, true)).toEqual(original);
    expect(weaponAimPoint(ctx)).toEqual({ x: 0.04, y: 0.01 });
    ctx.weapon.aim = { x: -0.04, y: -0.01 };
    expect(aimDir(ctx)).toEqual(original);
    expect(ctx.weapon.aim.x).toBe(-0.04);
  }
});

describe('a fired slug carries the aim it was fired with', () => {
  it('fire() in slug mode puts one slug in flight whose provenance holds the eye and the crosshair\'s ray as the gun fired', () => {
    const p = page();
    const want = aimDir(p.ctx), muz = muzzleWorld(p.ctx), flight = convergedDir(p.ctx, muz);
    expect(fire(p.ctx, 1)).toBe(true);
    expect(p.pellets).toHaveLength(1);
    const s = p.pellets[0]!;
    expect(s.kind).toBe('slug');
    expect(s.shot).toMatchObject({ weapon: 'slug', shotId: expect.any(Number) });
    const aim = s.shot!.weapon === 'slug' ? s.shot!.aim : undefined;
    expect(aim).toBeDefined();
    expect(aim!.eye).toEqual(p.eye);
    expect(aim!.dir).toEqual(want);
    expect(Math.hypot(...aim!.dir)).toBeCloseTo(1, 12);
    // The slug itself leaves from the muzzle along the converged ray: not from the eye, and not along the aim.
    expect(s.pos).toEqual(muz);
    expect(unit(s.vel)[0]).toBeCloseTo(flight[0], 12);
    expect(Math.hypot(...s.vel)).toBeCloseTo(SLUG.speed, 9);
    expect(Math.hypot(s.pos[0] - aim!.eye[0], s.pos[1] - aim!.eye[1], s.pos[2] - aim!.eye[2])).toBeGreaterThan(0.3);
    const cos = flight[0] * want[0] + flight[1] * want[1] + flight[2] * want[2];
    expect(cos).toBeLessThan(1 - 1e-5);
    expect(cos).toBeGreaterThan(0.99);
  });
  it('the aim is a copy taken at the trigger: turning the player afterwards does not move it', () => {
    const p = page();
    fire(p.ctx, 1);
    const aim = (p.pellets[0]!.shot as { aim: { eye: Vec3; dir: Vec3 } }).aim, was = { eye: [...aim.eye], dir: [...aim.dir] };
    p.ctx.player.player.yaw += 1; p.ctx.player.player.pos[0] += 3;
    expect(aim).toEqual(was);
  });
  it('under free aim the recorded ray is the reticle\'s, not the camera\'s forward axis', () => {
    const centre = page({ freeAim: true, aim: { x: 0, y: 0 } }), off = page({ freeAim: true, aim: { x: 0.4, y: -0.2 } });
    fire(centre.ctx, 1); fire(off.ctx, 1);
    const a = (centre.pellets[0]!.shot as { aim: { dir: Vec3 } }).aim.dir, b = (off.pellets[0]!.shot as { aim: { dir: Vec3 } }).aim.dir;
    const fwd = aimDir(page({ freeAim: false }).ctx);
    expect(a[0]).toBeCloseTo(fwd[0], 12); expect(a[1]).toBeCloseTo(fwd[1], 12); expect(a[2]).toBeCloseTo(fwd[2], 12);
    expect(b).toEqual(aimDir(off.ctx));
    // 0.4 of the half-width at a 58 degree vertical field of view and 4:3 is about 16 degrees off the axis.
    const cos = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    expect(Math.acos(cos) * 180 / Math.PI).toBeGreaterThan(10);
  });
  it('launchSlug is what fire() launches', () => {
    const p = page();
    const s = launchSlug(p.ctx);
    fire(p.ctx, 1);
    const f = p.pellets[0]!;
    expect({ ...s, shot: { ...s.shot, shotId: 0 } }).toEqual({ ...f, shot: { ...f.shot, shotId: 0 } });
  });
  it('a pellet volley carries no aim: the split is the slug\'s', () => {
    const p = page({ slug: false });
    expect(fire(p.ctx, 1)).toBe(true);
    expect(p.pellets.length).toBeGreaterThan(1);
    for (const q of p.pellets) { expect(q.kind).toBe('pellet'); expect(q.shot).not.toHaveProperty('aim'); }
  });
  it('a gun that does not fire launches nothing', () => {
    const p = page();
    p.ctx.weapon.cooldown = 0.2;
    expect(fire(p.ctx, 1)).toBe(false);
    expect(p.pellets).toHaveLength(0);
  });
});

it('a pump shot uses its own muzzle and one pellet volley even with the double set to slugs', () => {
  const { ctx, pellets } = page({ slug: true });
  const muzzle: Vec3 = [1.1, 1.5, 1.2];
  ctx.weapon.slotState.live = 'pump';
  expect(fire(ctx, 1)).toBe(false);
  Object.assign(ctx.weapon, { pump: { muzzle: () => muzzle, fire: () => true } });
  expect(fire(ctx, 2)).toBe(true);
  expect(pellets).toHaveLength(10);
  expect(pellets[0]?.pos).toEqual(muzzle);
  expect(ctx.weapon.shells).toBe(2);
  expect(ctx.weapon.shotAlert).toBe(true);
});

it('makes the pump a regular slot with the same unlock as the double', () => {
  const { ctx } = page();
  expect(ownsSlot(ctx, 'pump')).toBe(false);
  Object.assign(ctx.weapon, { pump: {} });
  expect(ownsSlot(ctx, 'pump')).toBe(true);
  const weapons = ['melee'];
  Object.assign(ctx.world, { loop: { inventory: { weapons } } });
  expect(ownsSlot(ctx, 'pump')).toBe(false);
  weapons.push('shotgun');
  expect(ownsSlot(ctx, 'pump')).toBe(true);
});

it('tracks the pump muzzle, swaps the powder front each shot and preserves double-barrel alternation', async () => {
  const { buildMuzzleFlash, firedSides, stepMuzzleFlash, triggerMuzzleFlash } = await import('./game-muzzle-flash');
  const { ctx } = page();
  const textures = Array.from({ length: 8 }, () => new THREE.Texture());
  const group = buildMuzzleFlash(textures);
  const aimRig = new THREE.Group();
  const muzzleNode = new THREE.Object3D();
  aimRig.position.x = 2;
  aimRig.add(muzzleNode, group);
  Object.assign(ctx.weapon, { flashTextures: textures, flashGroup: group, aimRig, pump: { muzzleNode }, flashAge: .025 });
  triggerMuzzleFlash(ctx, 1);
  const first = firedSides(ctx);
  ctx.weapon.slotState.live = 'pump';
  const core = group.children[0] as THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  let previous = null;
  for (let i = 0; i < 15; i++) {
    muzzleNode.position.z = -.7 + i * .01;
    triggerMuzzleFlash(ctx, 1);
    stepMuzzleFlash(ctx);
    expect(firedSides(ctx)).toEqual([true, false]);
    expect(core.visible).toBe(true);
    expect(core.position.z).toBeCloseTo(muzzleNode.position.z - .035);
    expect(core.position.x).toBeCloseTo(0);
    expect(core.material.map).not.toBe(previous);
    previous = core.material.map;
  }
  ctx.weapon.flashAge = .3;
  stepMuzzleFlash(ctx);
  expect(group.visible).toBe(false);
  ctx.weapon.slotState.live = 'shotgun';
  triggerMuzzleFlash(ctx, 1);
  expect(firedSides(ctx)).toEqual([first[1], first[0]]);
});

it.each(['machinegun', 'pistol'] as const)('anchors %s fire to the recoiling bore and restores shotgun flash depth settings', async (slot) => {
  const { buildMuzzleFlash, stepMuzzleFlash, triggerMuzzleFlash } = await import('./game-muzzle-flash');
  const { ctx } = page();
  const textures = [new THREE.Texture()];
  const group = buildMuzzleFlash(textures);
  const aimRig = new THREE.Group(), barrel = new THREE.Group(), muzzleNode = new THREE.Object3D();
  aimRig.add(barrel, group);
  barrel.add(muzzleNode);
  muzzleNode.position.z = -0.512;
  Object.assign(ctx.weapon, { flashTextures: textures, flashGroup: group, aimRig, [slot]: { muzzleNode }, flashAge: .025 });
  ctx.weapon.slotState.live = slot;
  triggerMuzzleFlash(ctx, 1);
  const core = group.children[0] as THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  const jet = group.children[2]!;
  for (const kick of [0, .06]) {
    barrel.rotation.set(.08 + kick, .25, 0);
    barrel.position.set(.12, -.11, -.32 + kick);
    stepMuzzleFlash(ctx);
    const tip = muzzleNode.getWorldPosition(new THREE.Vector3());
    const axis = tip.clone().sub(barrel.position).normalize();
    const front = core.position.clone().sub(tip);
    expect(jet.position.distanceTo(tip)).toBeLessThan(1e-6);
    expect(front.dot(axis)).toBeGreaterThan(.1);
    expect(front.cross(axis).length()).toBeLessThan(1e-6);
    expect(core.material.depthTest).toBe(true);
  }
  ctx.weapon.slotState.live = 'shotgun';
  triggerMuzzleFlash(ctx, 2);
  expect(core.material.depthTest).toBe(false);
});

it.each(['pistol', 'machinegun', 'pump'] as const)('fires the selected projectile from the %s muzzle', (slot) => {
  const { ctx, pellets, eye } = page({ slug: false });
  const origin: Vec3 = [1.1, 1.5, 1.2];
  ctx.weapon.slotState.live = slot;
  Object.assign(ctx.weapon, { [slot]: { muzzle: () => origin, fire: () => true } });
  for (const mode of ['slug', 'splash', 'standard'] as const) {
    selectRound(ctx.weapon, mode);
    if (slot === 'pump') fire(ctx, 1);
    else launchSingleRound(ctx, origin, { speed: 40, spreadRad: 0.003 });
    const p = pellets[0]!;
    expect(p.pos).toEqual(origin);
    expect(pellets).toHaveLength(mode === 'standard' && slot === 'pump' ? 10 : 1);
    if (mode === 'standard') {
      expect(p.kind).toBe('pellet');
      expect(p.shot).toMatchObject({ weapon: 'shotgun', origin });
    } else {
      expect(p.kind).toBe('slug');
      expect(p.shot).toMatchObject({ weapon: 'slug', aim: { eye } });
      expect(!!(p.shot?.weapon === 'slug' && p.shot.splash)).toBe(mode === 'splash');
    }
    pellets.length = 0;
  }
});

it('captures speed at launch independently of the next round or weapon', () => {
  const { ctx, pellets } = page({ freeAim: true, aim: { x: .2, y: .1 } });
  const w = ctx.weapon;
  w.slotState.live = 'pistol';
  launchSingleRound(ctx, [1, 1, 1], { speed: 80, spreadRad: 0 });
  const p = pellets[0]!;
  expect(p.hitscan).toBe(true);
  expect(p.vel.map(v => v / SLUG.speed)).toEqual(aimDir(ctx));
  w.controls.pistol.speed = 115;
  selectRound(w, 'standard');
  launchSingleRound(ctx, [1, 1, 1], { speed: 80, spreadRad: .003 });
  expect(Math.hypot(...pellets[1]!.vel)).toBeCloseTo(115);
  expect(pellets[1]!.hitscan).toBeUndefined();
  expect(p.hitscan).toBe(true);
  w.slotState.live = 'shotgun';
  expect(Math.hypot(...launchSlug(ctx).vel)).toBeCloseTo(SLUG.speed);
});
