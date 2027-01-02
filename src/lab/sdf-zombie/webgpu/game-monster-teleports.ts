// src/lab/sdf-zombie/webgpu/game-monster-teleports.ts
//
// MONSTER TELEPORTS IN PLAY: monster-teleports.ts decides who goes and when; this leaf moves the body and plays the flash
// at both ends (the room it left is often behind a window). The flash is a column and a floor ring drawn with the other
// character effects (after the bodies, against the finished depth), plus one slot of the explosions' light pool in the
// same green. It plays whether or not the player can see it: its light round a corner is the warning.

import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial, type Node } from 'three/webgpu';
import { abs, float, normalView, uniform, uv, vec3, vec4, wgslFn } from 'three/tsl';
import type { Vec3 } from '../types';
import type { GameContext } from './game-context';
import { igniteExplosionLight } from './game-dynamite-throw';
import type { ArrivalDef } from './level-def';
import { ARRIVAL_CLEAR_M, makeArrivals, stepArrivals, type ArrivalState } from './monster-teleports';
import { TELEPORT_COLUMN, TELEPORT_FLASH_S, TELEPORT_RING } from './teleport-flash.wgsl';

const SLOTS = 6;
const COLUMN_R = 0.62, COLUMN_H = 2.5, RING_R = 1.7;
/** Doom's teleport fog is green; so is this. */
export const TELEPORT_RGB: Vec3 = [0.35, 1.0, 0.42];
/** An arrival hunts: it is told where the player is this often, for this long after it lands (s). */
const HUNT_S = 20, TELL_S = 1.5;
/** The flash's light against an explosion's. */
const LIGHT_GAIN = 0.4;

interface Slot { group: THREE.Group; age: number; u: { value: number }; seed: { value: number } }

export interface MonsterTeleports {
  readonly state: ArrivalState;
  readonly object: THREE.Group;
  flash(at: Vec3): void;
  step(ctx: GameContext, dt: number): void;
}

/** The bodies still waiting in their sealed rooms. A shot must reach them through the wall, or nothing would bring them. */
export function waitingArrivals(ctx: GameContext): ReadonlySet<number> {
  const out = new Set<number>(), done = ctx.world.loop?.arrivals?.state.done;
  if (done) for (const d of ctx.world.level.def?.arrivals ?? []) {
    const a = done.has(d.spawn) ? undefined : ctx.world.spawnActors.get(d.spawn);
    if (a) out.add(a.id);
  }
  return out;
}

export function createMonsterTeleports(defs: readonly ArrivalDef[]): MonsterTeleports {
  const object = new THREE.Group();
  object.name = 'monster-teleports';
  const columnFn = wgslFn(TELEPORT_COLUMN), ringFn = wgslFn(TELEPORT_RING);
  const columnGeo = new THREE.CylinderGeometry(COLUMN_R, COLUMN_R, COLUMN_H, 32, 1, true).translate(0, COLUMN_H / 2, 0);
  const ringGeo = new THREE.PlaneGeometry(RING_R * 2, RING_R * 2).rotateX(-Math.PI / 2).translate(0, 0.03, 0);
  const slots: Slot[] = Array.from({ length: SLOTS }, () => {
    const u = uniform(1), seed = uniform(0), group = new THREE.Group();
    for (const [geo, fn] of [[columnGeo, columnFn], [ringGeo, ringFn]] as const) {
      const mat = new MeshBasicNodeMaterial();
      const args: Record<string, Node> = { uv: uv(), u: float(u), seed: float(seed), tint: vec3(...TELEPORT_RGB) };
      if (geo === columnGeo) args.facing = abs(normalView.z);
      mat.colorNode = vec4(fn(args) as unknown as ReturnType<typeof vec3>, 1);
      mat.transparent = true;
      mat.blending = THREE.AdditiveBlending;
      mat.depthWrite = false;
      mat.side = THREE.DoubleSide;
      mat.fog = false;
      mat.toneMapped = false;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      group.add(mesh);
    }
    object.add(group);
    // Drawn black for a moment at load, so the first arrival compiles nothing.
    return { group, age: TELEPORT_FLASH_S - 0.2, u, seed };
  });
  const state = makeArrivals();
  let next = 0;
  const hunting = new Map<number, { left: number; tell: number }>();
  const flash = (at: Vec3): void => {
    const s = slots[next++ % SLOTS]!;
    s.age = 0;
    s.u.value = 0;
    s.seed.value = next * 2.39996;
    s.group.position.set(...at);
    s.group.visible = object.visible = true;
  };
  return {
    state, object, flash,
    step(ctx, dt) {
      if (!object.parent) ctx.vfx.characterEffects.scene.add(object);   // built after the level
      let live = false;
      for (const s of slots) {
        if (!s.group.visible) continue;
        s.age += dt;
        s.u.value = Math.min(1, s.age / TELEPORT_FLASH_S);
        s.group.visible = s.age < TELEPORT_FLASH_S;
        live ||= s.group.visible;
      }
      object.visible = live;
      if (ctx.demo.wanderFrozen) return;
      const actorOf = (id: string) => ctx.world.spawnActors.get(id);
      const up = (a: ReturnType<typeof actorOf>): boolean => !!a && ctx.world.actors.includes(a) && !a.motionFrame()?.collapsed && !a.melting();
      const feet = ctx.player.player.pos;
      const near = (p: readonly number[], to: ArrivalDef) =>
        Math.hypot(p[0]! - to.pos[0], p[2]! - to.pos[2]) < ARRIVAL_CLEAR_M && Math.abs(p[1]! - to.pos[1]) < 2;
      const gone = stepArrivals(defs, state, dt, {
        alive: id => up(actorOf(id)),
        alerted: id => !!actorOf(id)?.mind().debug().alert,
        clear: to => !near(feet, to) && !ctx.world.actors.some(a => near(a.pose().pos, to) && !a.motionFrame()?.collapsed),
      });
      for (const [id, h] of hunting) {
        h.left -= dt;
        h.tell -= dt;
        if (h.tell <= 0) { h.tell = TELL_S; ctx.world.encounter.tell(id, feet); }
        if (h.left <= 0) hunting.delete(id);
      }
      for (const to of gone) {
        const a = actorOf(to.spawn)!, from = a.pose().pos;
        if (!a.place(to.pos, to.yaw)) continue;
        ctx.world.encounterHomes.set(a.id, [...to.pos]);   // it does not walk back into the sealed room
        hunting.set(a.id, { left: HUNT_S, tell: 0 });
        flash(from);
        flash(to.pos);
        igniteExplosionLight(ctx, to.pos, { color: TELEPORT_RGB, gain: LIGHT_GAIN });
        ctx.telemetry.telemetry.event('monster-teleport', { spawn: to.spawn });
      }
    },
  };
}
