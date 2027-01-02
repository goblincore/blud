// src/lab/sdf-zombie/webgpu/game-seams-weapon-aim.ts
//
// The window.__sdfGame weapon members: firing, muzzle, free aim, ammo and reload tuning, slug mode, aim helpers, decapitate and slot select.
//
// Members lifted verbatim out of game-main.ts's `window.__sdfGame` literal.
// Every one needed nothing but the GameContext, so this factory takes no deps.
//
// Plan: docs/superpowers/plans/2026-09-17-game-main-decomposition.md

import * as THREE from 'three/webgpu';
import type { GameContext } from './game-context';
import { updateHud } from './game-hud';
import { MAGAZINE_CAPACITY, RELOAD } from './game-viewmodel';
import { aimAtNearestSurface, aimDir, slugRay, fire, muzzleWorld } from './game-weapon-rig';
import { ownsSlot } from './game-loop';
import { eyeOf } from './game-player';
import { standingFloor } from './level-ground';
import { currentRound, selectRound, WEAPON_SLOTS, requestSlot, type WeaponSlot } from './game-weapon-slots';
import { BOB, FREE_AIM } from './free-aim';
import { setFreeAimOverride } from './game-player-input';
import { predictSlugHitNow } from './game-hit-trace';
import { spawnSlug } from './game-weapon';
import type { Vec3 } from '../types';
import { gunWetLipOn, setGunWetLip } from '../torn-lips';
import { pelletFalloff, pelletFalloffFromParams, resetPelletFalloff, setPelletFalloff, type PelletFalloffTuning } from '../pellet-falloff';

export function createWeaponAimSeams(ctx: GameContext) {
  // The pellet range falloff's URL params (`pelletFalloff=0`, `pelletFull`, `pelletFar`, `pelletMin`), read once at boot.
  if (typeof location !== 'undefined') setPelletFalloff(pelletFalloffFromParams(new URLSearchParams(location.search)));
  return {
    /** PELLET RANGE FALLOFF (pellet-falloff.ts): merge a partial tuning ({ on, fullM, farM, minFactor, craterMin,
     *  severMin }) and return the live one; `'reset'` restores the defaults; `{ at: m }` adds the factor at that range. */
    pelletFalloff: (p: (Partial<PelletFalloffTuning> & { at?: number }) | 'reset' = {}) => {
      const t = p === 'reset' ? resetPelletFalloff() : setPelletFalloff(p);
      const at = p === 'reset' ? undefined : p.at;
      return at !== undefined ? { ...t, at, factor: pelletFalloff(at) } : t;
    },
    // ---------------------------------------------------------------
    // GRAPESHOT — the weapon surface. fire(1|2) bypasses pointer lock so
    // the headless driver can shoot; aim with setPose(yaw, pitch).
    // ---------------------------------------------------------------
    pistol: () => ctx.weapon.pistol?.state() ?? null,
    machinegun: () => ctx.weapon.machinegun?.state() ?? null,
    pump: () => ctx.weapon.pump?.state() ?? null,
    fire: (barrels: 1 | 2 = 1) => fire(ctx, barrels),
    /** The muzzle flash alone (shared light list gate, Task 11): restarts the flash clock that
     *  fire() restarts, so the flash light joins this frame's directFlashes and the light list,
     *  with no shot, no ammo and no weapon ownership (Night Train's player has no shotgun at the
     *  coat check). Hand-step at dt 0 to hold it. */
    muzzleFlash: () => { ctx.weapon.flashAge = 0; return !!ctx.weapon.flashLight; },
    /** The flash's light now: how bright, where, and the rooms whose walls list it. */
    flashLight: () => {
      const l = ctx.weapon.flashLight;
      if (!l) return null;
      return { intensity: l.intensity, pos: l.getWorldPosition(new THREE.Vector3()).toArray(), distance: l.distance, decay: l.decay,
        rooms: [...ctx.world.levelLightLists].filter(([, n]) => n.getLights().includes(l)).map(([r]) => r), of: ctx.world.levelLightLists.size };
    },
    /** Free aim on/off for EVERY weapon, or null to hand it back to each weapon's own
     *  style. Re-centres the reticle. Returns the result. */
    setFreeAim(on: boolean | null) { setFreeAimOverride(ctx, on); ctx.weapon.aim = { x: 0, y: 0 }; return ctx.player.freeAimOn; },
    /** The aim scheme in force: whether free aim is on, the session override, and each weapon's own style. */
    aimStyle: () => ({ freeAim: ctx.player.freeAimOn, override: ctx.player.freeAimOverride, slot: ctx.weapon.slotState.target, styles: Object.fromEntries(WEAPON_SLOTS.map(s => [s, ctx.weapon.controls[s].aim])) }),
    weaponSettings: () => Object.fromEntries(WEAPON_SLOTS.map(s => [s, {
      ...ctx.weapon.controls[s], round: currentRound(ctx.weapon, s),
    }])),
    /** Force both markers across weapons, or pass null to follow each weapon. */
    setReticleVisible(on: boolean | null) {
      ctx.player.reticleHidden = on === null ? null : !on;
      return on ?? ctx.weapon.controls[ctx.weapon.slotState.live].crosshair;
    },
    setInfiniteAmmo: (on: boolean) => {
      ctx.weapon.infiniteAmmo = on;
      // Turning it OFF with 0 shells in the gun must not leave the player
      // holding a weapon that can only click: refill so the first dry state is
      // one the player creates by firing.
      if (!on) ctx.weapon.shells = MAGAZINE_CAPACITY;
      updateHud(ctx);
      return ctx.weapon.infiniteAmmo;
    },
    /** The muzzle locators in world space right now (chunk-bake gate: lets a
     *  driver SOLVE for the player stance that puts the slug's spawn point
     *  where it wants — the muzzle offset is ~0.6 m of view-space rig, which
     *  no hand-derived stance reproduces). Read-only. */
    muzzleWorld: () => muzzleWorld(ctx),
    /** Initial ray before gravity. Hitscan starts on the eye's free-aim ray. */
    slugRay: () => slugRay(ctx),
    /** WHERE THE PLAYER IS AIMING right now: the eye and the crosshair's ray (the reticle's under free aim), the
     *  two things a slug fired now would carry as its aim (game-weapon-rig.ts launchSlug). Read-only. */
    aimRay: () => ({ eye: eyeOf(ctx.player.player), dir: aimDir(ctx) }),
    setReloadSpeed(x: number) { ctx.weapon.reloadSpeed = Math.max(0.01, x); updateHud(ctx); },
    setSlugMode(on: boolean) { selectRound(ctx.weapon, on ? 'slug' : 'standard'); updateHud(ctx); },
    /** Gun craters' wet red lip (torn-lips.ts, plan Task 35): off = the SAME craters render stock,
     *  for a same-boot A/B (every actor's wound upload is refreshed). Ships ON. Returns the state. */
    setWetLip(on: boolean) {
      setGunWetLip(on);
      for (const a of ctx.world.actors) a.refreshWoundUpload?.();
      return gunWetLipOn();
    },
    fireSlug: () => {
      const keep = currentRound(ctx.weapon);
      if (!keep) return false;
      selectRound(ctx.weapon, 'slug');
      try { return fire(ctx, 1); } finally { selectRound(ctx.weapon, keep); updateHud(ctx); }
    },
    /** Diagnostics: one slug of the gun's own (game-weapon.ts spawnSlug) put in flight at the world point `origin`
     *  along `direction`, as if the muzzle were there. The projectile loop steps, traces and spends it like any
     *  other; the gun itself does nothing (no shell, no recoil, no flash). A gate lays an exact line with it. The
     *  slug's recorded aim is that line from that point: the eye is where the muzzle is. Returns
     *  false, and nothing done, for arguments that are not two triples of finite numbers with a direction of some
     *  length. */
    slugFrom: (origin: Vec3, direction: Vec3) => {
      const triple = (v: unknown) => Array.isArray(v) && v.length === 3 && v.every(x => Number.isFinite(x));
      const l = triple(origin) && triple(direction) ? Math.hypot(direction[0], direction[1], direction[2]) : 0;
      if (!(l > 0)) return false;
      const o = [...origin] as Vec3, d: Vec3 = [direction[0] / l, direction[1] / l, direction[2] / l];
      ctx.weapon.pellets.push(spawnSlug(o, d, { eye: o, dir: d }));
      return true;
    },
    /** PLACEMENT GATE (2026-08-26): where a slug fired RIGHT NOW would hit —
     *  computed by exactly the code fire() uses (muzzleWorld + converged
     *  dir) against each actor's CURRENT posed field. No state mutated.
     *  Diff against debugWounds() after firing to assert the crater landed
     *  where the ray struck. */
    predictSlugHit: () => predictSlugHitNow(ctx),
    /** Aim at the nearest body's surface. Exposed so a driver can stage a
     *  shot the same way the bench scenario does. Optional `limb` aims at
     *  that cluster's centre instead of the torso (same confirm gate). */
    aimSurface: (limb?: string, actorId?: number) => aimAtNearestSurface(ctx, limb, actorId),
    /** aimSurface('head') — the bone-tubes reel's head-shot staging. */
    aimHead: () => aimAtNearestSurface(ctx, 'head'),
    /** DECAP REPRO (debug): behead the nearest actor with a live head and
     *  frame the stump. at = 'full' (default) removes the whole head cluster;
     *  a number severDistal's from that head-chain prim. frame:false leaves
     *  the camera alone (aim at a zombie first, then call it). dist = camera standoff (m). Returns the actor id or -1. */
    decapitate: (o: { at?: 'full' | number; dist?: number; id?: number; frame?: boolean } = {}) => {
      const p = ctx.player.player;
      const heads = ctx.world.actors
        .filter(a => o.id === undefined || a.id === o.id)
        .map(a => ({ a, c: a.posed().clusters.find(c => c.limb === 'head' && c.alive)?.center }))
        .filter((x): x is { a: typeof x.a; c: [number, number, number] } => !!x.c)
        .sort((x, y) => Math.hypot(x.c[0] - p.pos[0], x.c[2] - p.pos[2]) - Math.hypot(y.c[0] - p.pos[0], y.c[2] - p.pos[2]));
      const hit = heads[0];
      if (!hit || !hit.a.debugSever('head', o.at ?? 'full')) return -1;
      if (o.frame === false) return hit.a.id;
      const [cx, cy, cz] = hit.c;
      let dx = p.pos[0] - cx, dz = p.pos[2] - cz;
      const d = Math.hypot(dx, dz) || 1; dx /= d; dz /= d;
      const stand = o.dist ?? 1.1;
      const sx = cx + dx * stand, sz = cz + dz * stand;
      p.pos = [sx, standingFloor(ctx.world.level.ground, sx, sz), sz];   // the floor under the standoff (0 on room levels)
      p.stepLag = 0;
      p.vel = [0, 0, 0];
      p.yaw = Math.atan2(-dx, dz);
      const eyeY = p.pos[1] + 1.62;
      p.pitch = Math.atan2(cy - 0.12 - eyeY, stand);
      return hit.a.id;
    },
    /** P3 capture: a full magazine, so scripted wound shots never click empty. */
    refillShells: () => { ctx.weapon.shells = MAGAZINE_CAPACITY; updateHud(ctx); return ctx.weapon.shells; },
    /** AUTOMATION: select a slot without synthesising a key event. */
    selectSlot: (slot: WeaponSlot) => {
      if (ctx.vfx.cook.phase === 'cooking') return { ok: false, reason: 'cooking' };
      // VALIDATED, because a bad argument here does not fail — it POISONS.
      // `WeaponSlot` is a string union (WEAPON_SLOTS lists its members) and
      // the slot machine only ever compares against those, so a
      // caller passing the NUMBER 2 (the obvious mistake for a driving
      // script: the key is 2, the HUD says 2) gets a state whose
      // `live`/`target` are 2 — the switch runs,
      // reports `phase: 'up'`, makes NOTHING live, and every later press is
      // dropped by `liveDyn` with no error anywhere. That cost a soak rig an
      // hour of "the throws never detonate". A refusal is cheap; a silently
      // inert weapon slot is not.
      if (!WEAPON_SLOTS.includes(slot)) {
        return { ok: false, reason: `unknown-slot:${String(slot)}` };
      }
      if (slot === 'pistol' && !ctx.weapon.pistol) return { ok: false, reason: 'use-?pistol=1' };
      if (slot === 'machinegun' && !ctx.weapon.machinegun) return { ok: false, reason: 'use-?machinegun=1' };
      if (slot === 'pump' && !ownsSlot(ctx, slot)) return { ok: false, reason: 'pump-unavailable' };
      if (slot === 'launcher' && !ctx.weapon.launcher) return { ok: false, reason: 'launcher-disabled:use-?launcher=1' };
      ctx.weapon.slotState = requestSlot(ctx.weapon.slotState, slot);
      updateHud(ctx);
      return { ok: true, live: ctx.weapon.slotState.live, target: ctx.weapon.slotState.target, phase: ctx.weapon.slotState.phase };
    },
    /** Live free-aim / bob knobs. Every one of these is a feel number that has
     *  to be played rather than reasoned about:
     *    __sdfGame.setAimTuning({ deadzoneX: 0.5, turnRateX: 1.4 })
     *    __sdfGame.setAimTuning({ amountX: 0.03, amountY: 0.02 })   // bob
     */
    setAimTuning(t: Partial<Record<string, number>>) {
      for (const [k, v] of Object.entries(t)) {
        if (v === undefined) continue;
        if (k in FREE_AIM) (FREE_AIM as unknown as Record<string, number>)[k] = v;
        else if (k in BOB) (BOB as unknown as Record<string, number>)[k] = v;
      }
      return { ...FREE_AIM, bob: { ...BOB } };
    },
    /** The reload's total length, seconds. Exposed so hand-stepping gates can
     *  DERIVE their wait budget instead of hardcoding a tick count: the shorty
     *  gate carried `57 ticks` against a 0.95 s reload, was still carrying it
     *  when the reload became 1.05 s, and failed a correct build the moment it
     *  became 1.30 s. A gate that has to be edited every time a constant moves
     *  will eventually be edited wrongly, or not at all. */
    get reloadTotalSec() { return RELOAD.totalSec; },
  };
}
