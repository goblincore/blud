// src/lab/sdf-zombie/webgpu/game-loop.ts
//
// THE GAME LOOP in the game (docs/superpowers/plans/2026-09-26-game-loop.md): health and
// damage, death and restart, pickups and loadout, finite ammo, trigger events, gates and
// level completion. The rules are pure (player-vitals.ts, pickups.ts, level-events.ts); this
// leaf holds the runtime on ctx.world.loop, draws the status bar and overlays, and applies
// the rules each tick. Authored levels get pickups and events; the ring owns every weapon
// with unlimited ammo, as before, in god mode (`?god=0` lets it hurt); `?god` turns damage
// off anywhere (player-vitals godMode).

import * as THREE from 'three/webgpu';
import type { GameContext } from './game-context';
import { openGate } from './game-level-rooms';
import { PLAYER } from './game-player';
import { MAGAZINE_CAPACITY } from './game-viewmodel';
import { requestSlot, type WeaponSlot } from './game-weapon-slots';
import { startSequence } from './game-sequence';
import { raiseLamps, switchOnFlashlight, runLightCommand } from './game-dynamic-light';
import type { TeleportDef } from './level-def';
import { standingFloor } from './level-ground';
import { arriveAt, commandsFor, expandCues, gatesOpenedBy, killsDue, makeTriggerState, stepTriggers, type LevelCommand, type TriggerState } from './level-events';
import { collectPickups, makeInventory, reloadFromReserve, type Inventory } from './pickups';
import { characterEntry, hasCharacter } from '../character-registry';
import { newHazard, stepHazard, type HazardState } from './hazard-floor';
import type { SectorGround } from './sector-ground';
import { VITALS, applyDamage, bitesInReach, godMode, makeVitals, stepVitals, type DamageKind, type Vitals } from './player-vitals';
import { simTimeMs } from './sim-clock';
import { levelBatchOn } from './level-batch';
import { createPickupBatches, type PickupBatches } from './game-level-batch';
import { saveCarry, takeCarry } from './level-chain';
import { levelUrl } from './game-menu';
import { createLevelGuide, type LevelGuide } from './game-level-guide';
import { createMonsterTeleports, type MonsterTeleports } from './game-monster-teleports';

export interface LoopRuntime {
  god: boolean;
  /** Pickups, events and finite ammo apply (an authored level). */
  authored: boolean;
  finite: boolean;
  vitals: Vitals;
  inventory: Inventory;
  taken: ReadonlySet<string>;
  triggers: TriggerState;
  pending: string[];
  /** Every level event so far (triggers that `needs` one, kill events that fire once). */
  fired: Set<string>;
  done: boolean;
  /** Actors that fight with a weapon (the bride's sword) and so never bite. */
  biteExempt: Set<number>;
  /** The hurt-floor damage clock (hazard-floor.ts). */
  hazard: HazardState;
  /** The last 64 hits that took health, by kind and sim time (gate readback: a barrel's 'blast' share apart from
   *  bites and rounds). */
  hurts: { amount: number; kind: DamageKind; health: number; t: number }[];
  meshes: Map<string, THREE.Mesh>;
  /** One instanced draw per item type (game-level-batch.ts); null with `?batch=0`, where every pickup mesh is in the
   *  scene. With batches the meshes in `meshes` are logical only (never in the scene). */
  batches: PickupBatches | null;
  /** The playtest guide (game-level-guide.ts); null where the level file has no map for it. */
  guide: LevelGuide | null;
  /** Monsters that teleport out of sealed rooms (game-monster-teleports.ts); null where the level has none. */
  arrivals: MonsterTeleports | null;
  /** Seconds left of the notice line. */
  noticeLeft: number;
  el: { status: HTMLDivElement; notice: HTMLDivElement; hurt: HTMLDivElement; death: HTMLDivElement; complete: HTMLDivElement };
}

function overlay(title: string, hint: string, onClick: () => void = () => location.reload()): HTMLDivElement {
  const d = document.createElement('div');
  d.setAttribute('style', 'position:fixed; inset:0; z-index:45; display:none; place-items:center; background:rgba(0,0,0,.6);'
    + ' font:700 42px/1.2 ui-monospace,Menlo,monospace; color:#f2e6d0; text-align:center; cursor:pointer;');
  d.innerHTML = `<div>${title}<small style="display:block; font-size:16px; margin-top:12px; opacity:.8">${hint}</small></div>`;
  d.addEventListener('click', onClick);
  document.body.appendChild(d);
  return d;
}

/** A door key: a card on edge, taller than anything else on the floor. */
function keyGeometry(): THREE.BufferGeometry { return new THREE.BoxGeometry(0.3, 0.44, 0.04); }

/** Simple spinning stand-ins until real pickup models exist. */
const LOOK: Record<string, { geo: () => THREE.BufferGeometry; color: number }> = {
  shotgun: { geo: () => new THREE.BoxGeometry(0.7, 0.08, 0.12), color: 0x8a6a4a },
  'key-red': { geo: keyGeometry, color: 0xe01818 },
  'key-yellow': { geo: keyGeometry, color: 0xf0b808 },
  'key-blue': { geo: keyGeometry, color: 0x1a50f0 },
  shells: { geo: () => new THREE.BoxGeometry(0.18, 0.12, 0.12), color: 0xc23a2a },
  health: { geo: () => new THREE.OctahedronGeometry(0.16), color: 0xe8e0d0 },
  cd: { geo: () => new THREE.CylinderGeometry(0.12, 0.12, 0.012, 32), color: 0xd8e4ff },
  melee: { geo: () => new THREE.BoxGeometry(0.08, 0.8, 0.08), color: 0x6b5a45 },
  dynamite: { geo: () => new THREE.CylinderGeometry(0.03, 0.03, 0.22, 10), color: 0xb0302a },
  flashlight: { geo: () => new THREE.CylinderGeometry(0.035, 0.05, 0.24, 12), color: 0xd8d0b0 },
};
/** Pickups that hang still (the flashlight on its hook) instead of spinning. */
const STILL = new Set(['flashlight']);

export function createLoop(ctx: GameContext): LoopRuntime {
  const q = new URLSearchParams(location.search);
  const def = ctx.world.level.def;
  const authored = def !== null;
  const finite = authored && def.ammo === 'finite' && q.get('ammo') !== 'infinite';
  if (finite) ctx.weapon.infiniteAmmo = false;
  const status = document.createElement('div');
  status.setAttribute('style', 'position:fixed; left:16px; bottom:48px; z-index:33; pointer-events:none;'
    + ' font:700 18px/1.2 ui-monospace,Menlo,monospace; color:#f2e6d0; text-shadow:0 2px 0 #000; letter-spacing:.06em;');
  document.body.appendChild(status);
  const notice = document.createElement('div');
  notice.setAttribute('style', 'position:fixed; left:0; right:0; top:62%; z-index:33; pointer-events:none; text-align:center; opacity:0;'
    + ' font:700 20px/1.2 ui-monospace,Menlo,monospace; color:#f2e6d0; text-shadow:0 2px 0 #000; letter-spacing:.08em;');
  document.body.appendChild(notice);
  const hurt = document.createElement('div');
  hurt.setAttribute('style', 'position:fixed; inset:0; z-index:34; pointer-events:none; opacity:0;'
    + ' background:radial-gradient(ellipse at center, transparent 40%, rgba(160,0,0,.55) 100%);');
  document.body.appendChild(hurt);
  const rt: LoopRuntime = {
    // A test arena defaults to god mode like the ring (game-arena.ts); story levels hurt.
    god: godMode(authored && !def?.arena, q.get('god')),
    authored,
    finite,
    vitals: makeVitals(),
    inventory: authored ? makeInventory(def.loadout) : makeInventory(['melee', 'shotgun', 'dynamite', 'flare']),
    taken: new Set(),
    triggers: makeTriggerState(),
    pending: [],
    fired: new Set(),
    done: false,
    biteExempt: new Set(),
    hazard: newHazard(),
    hurts: [],
    meshes: new Map(),
    batches: null,
    guide: def?.guide ? createLevelGuide(def.guide, q.get('guide') === '1') : null,
    arrivals: def?.arrivals?.length ? createMonsterTeleports(def.arrivals) : null,
    noticeLeft: 0,
    el: { status, notice, hurt, death: overlay('YOU DIED', 'click to restart'), complete: completeOverlay() },
  };
  // LEVEL CHAIN: the exit's screen goes on to `next` with the player's health (a page load: the browser frees the old
  // level); a level reached that way starts with the health carried in.
  function completeOverlay(): HTMLDivElement {
    const next = def?.next;
    if (!next) return overlay('LEVEL COMPLETE', 'click to play again');
    return overlay('LEVEL COMPLETE', 'click for the next level', () => {
      saveCarry(sessionStorage, next, { health: rt.vitals.health });
      location.assign(levelUrl(location.href, next));
    });
  }
  const carried = def ? takeCarry(sessionStorage, def.id) : null;
  if (carried) rt.vitals = { ...rt.vitals, health: Math.max(1, Math.min(VITALS.maxHealth, Math.round(carried.health))) };
  if (authored) {
    const batched = levelBatchOn(location.search);
    for (const p of def.pickups) {
      const l = LOOK[p.item];
      if (!l) continue;
      const mesh = new THREE.Mesh(l.geo(), new THREE.MeshStandardMaterial({
        color: l.color, emissive: l.color, emissiveIntensity: 0.35, metalness: 0.3, roughness: 0.4,
      }));
      // Sector levels: a pickup's y is the floor under it (the converter writes it), so it sits 0.25 m
      // over that floor, which may be below 0 (a pit).
      mesh.position.set(p.pos[0], def.sectors ? p.pos[1] + 0.25 : Math.max(0.25, p.pos[1]), p.pos[2]);
      if (p.item === 'cd') mesh.rotation.x = Math.PI / 2;
      if (STILL.has(p.item)) mesh.userData.still = true;
      mesh.name = `pickup:${p.id}`;
      if (!batched) ctx.boot.handle.scene.add(mesh);
      rt.meshes.set(p.id, mesh);
    }
    if (batched) rt.batches = createPickupBatches(ctx, def.pickups, rt.meshes, item => LOOK[item]);
  }
  ctx.world.loop = rt;
  updateStatus(ctx);
  return rt;
}

const KEY_CSS: Readonly<Record<string, string>> = { red: '#ff4030', yellow: '#ffc820', blue: '#5a8cff' };
/** Seconds a line of the notice stays up. */
const NOTICE_S = 2;

/** A line over the status: a locked door's reason, a key found, a switch hit. */
function notify(rt: LoopRuntime, text: string): void {
  rt.el.notice.textContent = text;
  rt.el.notice.style.opacity = '1';
  rt.noticeLeft = NOTICE_S;
}

export function updateStatus(ctx: GameContext): void {
  const rt = ctx.world.loop;
  if (!rt) return;
  const low = rt.vitals.health <= 25 ? ' style="color:#ff5a3c"' : '';
  const pump = rt.finite && ctx.weapon.pump && ctx.weapon.slotState.live === 'pump' ? ctx.weapon.pump : null;
  const mg = ctx.weapon?.slotState?.live === 'machinegun' && ctx.weapon.machinegun?.state();
  const pistol = ctx.weapon?.slotState?.live === 'pistol' && ctx.weapon.pistol?.state();
  const ammo = pistol ? `&nbsp;&nbsp; PISTOL ${pistol.reload ? 'RELOADING' : pistol.loaded} | ∞` : mg ? `&nbsp;&nbsp; MG ${mg.reload ? 'RELOADING' : mg.loaded} | ∞` : rt.finite && (pump || rt.inventory.weapons.includes('shotgun'))
    ? `&nbsp;&nbsp; SHELLS ${pump?.state().loaded ?? ctx.weapon.shells} | ${rt.inventory.shellsReserve}` : '';
  const keys = rt.inventory.keys.map(k => `&nbsp;&nbsp;<span style="color:${KEY_CSS[k] ?? '#f2e6d0'}">${k.toUpperCase()} KEY</span>`).join('');
  rt.el.status.innerHTML = `<span${low}>HEALTH ${rt.vitals.health}</span>${ammo}${keys}${rt.god ? '&nbsp;&nbsp; GOD' : ''}`;
}

/** The menu shares the damage gate with the HUD and the level's initial ?god setting. */
export function godModeControls(ctx: GameContext) {
  return {
    read: () => !!ctx.world.loop?.god,
    change(enabled: boolean) {
      if (!ctx.world.loop) return;
      ctx.world.loop.god = enabled;
      updateStatus(ctx);
    },
  };
}

export function damagePlayer(ctx: GameContext, amount: number, kind: DamageKind): void {
  const rt = ctx.world.loop;
  if (!rt || rt.god || rt.done || ctx.world.sequence?.active) return;
  const before = rt.vitals;
  rt.vitals = applyDamage(rt.vitals, amount, kind);
  if (rt.vitals === before) return;
  ctx.telemetry.telemetry.event('player-hurt', { amount, kind, health: rt.vitals.health });
  rt.hurts.push({ amount: before.health - rt.vitals.health, kind, health: rt.vitals.health, t: simTimeMs() / 1000 });
  if (rt.hurts.length > 64) rt.hurts.shift();
  if (rt.vitals.dead) {
    rt.el.death.style.display = 'grid';
    document.exitPointerLock?.();
  }
  updateStatus(ctx);
}

/** Dead or finished: movement, firing and reloads stop. */
export function loopBlocksInput(ctx: GameContext): boolean {
  const rt = ctx.world.loop;
  return !!rt && (rt.vitals.dead || rt.done || !!ctx.world.sequence?.active);
}

/** May the player select or fire this slot? The flail is owned as the
 *  'melee' inventory item (the level format's name). The flare, the rod, the
 *  axe, the melter and the chainsaw are dev harnesses: always. */
export function ownsSlot(ctx: GameContext, slot: WeaponSlot): boolean {
  // Both shotguns unlock with the level's shotgun pickup and share its reserve.
  if (slot === 'pistol') return !!ctx.weapon.pistol;
  if (slot === 'machinegun') return !!ctx.weapon.machinegun;
  if (slot === 'pump') return !!ctx.weapon.pump && ownsSlot(ctx, 'shotgun');
  if (slot === 'launcher') return ctx.weapon.launcher !== null;
  const rt = ctx.world.loop;
  const item = slot === 'flail' ? 'melee' : slot;
  return !rt || slot === 'flare' || slot === 'rod' || slot === 'axe' || slot === 'melter' || slot === 'chainsaw' || rt.inventory.weapons.includes(item);
}

/** A finite level with an empty reserve cannot reload (a dry click). */
export function reloadBlocked(ctx: GameContext): boolean {
  const rt = ctx.world.loop;
  return !!rt && (loopBlocksInput(ctx) || (rt.finite && rt.inventory.shellsReserve <= 0));
}

/** The magazine after a finished reload: from the reserve on finite levels. */
export function refillMagazine(ctx: GameContext): void {
  const rt = ctx.world.loop;
  if (!rt?.finite) { ctx.weapon.shells = MAGAZINE_CAPACITY; return; }
  const r = reloadFromReserve(ctx.weapon.shells, MAGAZINE_CAPACITY, rt.inventory);
  ctx.weapon.shells = r.shells;
  rt.inventory = r.inventory;
  updateStatus(ctx);
}

export function emitLevelEvent(ctx: GameContext, event: string): void {
  ctx.world.loop?.pending.push(event);
}

/** Stand the player on a teleporter's far end, still, facing its way. */
function teleportPlayer(ctx: GameContext, to: TeleportDef): void {
  const p = ctx.player.player, rt = ctx.world.loop!;
  p.pos = [to.pos[0], standingFloor(ctx.world.level.ground, to.pos[0], to.pos[2]), to.pos[2]];
  p.vel = [0, 0, 0];
  p.yaw = to.yaw;
  p.grounded = true;
  p.stepLag = 0;
  rt.triggers = arriveAt(ctx.world.level.def!.triggers, rt.triggers, p.pos);
}

function runLevelCommand(ctx: GameContext, cmd: LevelCommand): void {
  const rt = ctx.world.loop!;
  if (cmd.kind === 'complete') {
    rt.done = true;
    rt.el.complete.style.display = 'grid';
    document.exitPointerLock?.();
  }
  if (cmd.kind === 'light') runLightCommand(ctx, cmd.mode, cmd.room);
  if (cmd.kind === 'sequence') startSequence(ctx, cmd.id);
  // 'wave' and 'alert-room' come with the encounter work (Wake Plan 3 Task 5).
}

/** Per sim step: vitals, zombie bites, pickups, triggers, events, gates, completion. */
export function stepLoop(ctx: GameContext, dt: number): void {
  const rt = ctx.world.loop;
  if (!rt) return;
  rt.vitals = stepVitals(rt.vitals, dt);
  rt.arrivals?.step(ctx, dt);
  rt.guide?.step(ctx);
  rt.el.hurt.style.opacity = String(Math.max(0, 0.9 - rt.vitals.hurtAge * 2.5));
  if (rt.noticeLeft > 0 && (rt.noticeLeft -= dt) <= 0) rt.el.notice.style.opacity = '0';
  // The gun hides while the live slot is a weapon the player doesn't own yet.
  if (ctx.weapon.gunGroup) ctx.weapon.gunGroup.visible = ownsSlot(ctx, ctx.weapon.slotState.live);
  for (const m of rt.meshes.values()) if (!m.userData.still) m.rotation.y += dt * 1.6;
  if (rt.vitals.dead || rt.done || ctx.world.sequence?.active) {
    stepHazard(rt.hazard, 0, dt);   // off the floor's clock: the first hurt after this waits 0.5 s again
    return;
  }
  const feet = ctx.player.player.pos;
  // ZOMBIE BITES. The zombie mind never reports melee contact; a live zombie in reach
  // bites, rate-limited by the melee invulnerability window. Frozen AI never bites.
  if (!ctx.demo.wanderFrozen) {
    // A body panicking on fire attacks nobody (burn-behaviour.ts): it does not bite as it runs past.
    const zombies = ctx.world.actors.filter(a => a.kind === 'zombie' && !rt.biteExempt.has(a.id)
      && a.burnPhase() !== 'panic' && a.burnPhase() !== 'falter')
      .map(a => ({ id: a.id, pos: a.pose().pos, down: !!a.motionFrame()?.collapsed }));
    // An arm-weapon body (motion-profile.ts armWeapon, the butcher's axe) hits harder than a bite.
    const biters = bitesInReach(feet, zombies, VITALS.biteReach);
    if (biters.length > 0) {
      const hit = Math.max(...biters.map(id => {
        const name = ctx.world.actors.find(x => x.id === id)?.characterName();
        return (name && hasCharacter(name) && characterEntry(name).profile.armWeapon?.damage) || VITALS.zombieBite;
      }));
      damagePlayer(ctx, hit, 'melee');
    }
  }
  // HURT FLOORS (spec 2026-10-24 §8): feet on a hurt sector's floor (not jumping over it).
  const sectors = ctx.world.level.def?.sectors;
  if (sectors) {
    const g = ctx.world.level.ground as SectorGround;
    const s = ctx.player.player.grounded ? g.sectorAt(feet[0], feet[2]) : -1;
    const sec = s >= 0 ? sectors.sectors[s]! : null;
    const dmg = stepHazard(rt.hazard, sec && sec.special === 'hurt' ? sec.hurtPerSec : 0, dt);
    if (dmg > 0) damagePlayer(ctx, dmg, 'pellet');
  }
  const def = ctx.world.level.def;
  if (!def) return;
  const hadShotgun = rt.inventory.weapons.includes('shotgun');
  const hadMelee = rt.inventory.weapons.includes('melee');
  const picked = collectPickups(def.pickups, rt.taken, feet, rt.inventory, rt.vitals);
  if (picked.collected.length > 0) {
    rt.taken = picked.taken;
    rt.inventory = picked.inventory;
    rt.vitals = picked.vitals;
    for (const p of picked.collected) {
      rt.meshes.get(p.id)?.removeFromParent();
      emitLevelEvent(ctx, `pickup.${p.item}`);
      ctx.telemetry.telemetry.event('pickup', { id: p.id, item: p.item });
      if (p.item === 'flashlight') switchOnFlashlight(ctx);
      if (p.item.startsWith('key-')) notify(rt, `${p.item.slice(4).toUpperCase()} KEY`);
      if (p.item === 'shotgun' && !hadShotgun) {
        ctx.weapon.shells = MAGAZINE_CAPACITY;   // it comes loaded
        ctx.weapon.slotState = requestSlot(ctx.weapon.slotState, 'shotgun');
      }
      if (p.item === 'melee' && !hadMelee && !ownsSlot(ctx, ctx.weapon.slotState.live)) {
        // Empty-handed: the flail comes straight up.
        ctx.weapon.slotState = requestSlot(ctx.weapon.slotState, 'flail');
      }
    }
    updateStatus(ctx);
  }
  // The doors the player walked at that stayed shut.
  for (const d of ctx.world.doors?.takeRefused() ?? []) notify(rt, d.sealed ? 'IT OPENS FROM SOMEWHERE ELSE' : `NEEDS THE ${d.key!.toUpperCase()} KEY`);
  if (def.kills) {
    // Dead: gone from the roster (gibbed) or down for good. A spawn that never came (?nospawn) holds nothing up.
    const alive = (id: string) => {
      const a = ctx.world.spawnActors.get(id);
      return !!a && ctx.world.actors.includes(a) && !a.motionFrame()?.collapsed;
    };
    for (const ev of killsDue(def.kills, rt.fired, alive)) { rt.fired.add(ev); emitLevelEvent(ctx, ev); }
  }
  const t = stepTriggers(def.triggers, rt.triggers, feet, rt.fired);
  rt.triggers = t.state;
  for (const ev of t.events) emitLevelEvent(ctx, ev);
  if (rt.pending.length > 0) {
    const events = expandCues(rt.pending.splice(0), def.cues);
    const open = gatesOpenedBy(def.gates, ctx.world.openGates, events);
    for (const id of open) if (!ctx.world.openGates.has(id)) openGate(ctx, id);
    for (const ev of events) {
      rt.fired.add(ev);
      ctx.telemetry.telemetry.event('level-event', { event: ev });
      const pad = def.teleports?.find(p => p.on === ev);
      if (pad) teleportPlayer(ctx, pad);
      ctx.world.doors?.levelEvent(ev);
      ctx.world.closets?.levelEvent(ev);
      ctx.world.breath?.levelEvent(ev);
      raiseLamps(ctx, ev);
      for (const cmd of commandsFor(ev, def.completeOn)) runLevelCommand(ctx, cmd);
    }
  }
}

/** After the camera is placed: dead, it drops to the floor and rolls. */
export function applyDeathCamera(ctx: GameContext, camera: THREE.Camera): void {
  const rt = ctx.world.loop;
  if (!rt?.vitals.dead) return;
  const k = Math.min(1, rt.vitals.hurtAge / 0.6);
  camera.position.y -= (PLAYER.height - 0.35) * k;
  camera.rotateZ(0.5 * k);
}

/** Seams: `__sdfGame.vitals()`, `damagePlayer(n, kind)`, `inventory()`, `pickupsLeft()`,
 *  `emitLevelEvent(e)`, `levelComplete()`. */
export function createLoopSeams(ctx: GameContext) {
  return {
    vitals: () => (ctx.world.loop ? { ...ctx.world.loop.vitals } : null),
    damagePlayer: (amount: number, kind: DamageKind = 'pellet') => {
      damagePlayer(ctx, amount, kind);
      return ctx.world.loop ? { ...ctx.world.loop.vitals } : null;
    },
    /** Set the player's health outright (clamped to 1..maxHealth, alive; works under god mode): probes of
     *  health-dependent tuning such as adrenaline.ts's low-health deepening. Returns the vitals, null before the loop. */
    setHealth: (hp: number) => {
      const rt = ctx.world.loop;
      if (!rt || !Number.isFinite(hp)) return null;
      rt.vitals = { ...rt.vitals, health: Math.max(1, Math.min(VITALS.maxHealth, Math.round(hp))), dead: false };
      updateStatus(ctx);
      return { ...rt.vitals };
    },
    inventory: () => {
      const inv = ctx.world.loop?.inventory;
      return inv ? { ...inv, weapons: [...inv.weapons], cds: [...inv.cds], shells: ctx.weapon.shells } : null;
    },
    pickupsLeft: () => {
      const rt = ctx.world.loop, def = ctx.world.level.def;
      return rt && def ? def.pickups.filter(p => !rt.taken.has(p.id)).map(p => p.id) : [];
    },
    emitLevelEvent: (event: string) => { emitLevelEvent(ctx, event); },
    /** Captures: set every spinning pickup's spin angle (radians) so two boots draw them alike. Returns how many. */
    setPickupSpin: (yaw: number) => {
      let n = 0;
      for (const m of ctx.world.loop?.meshes.values() ?? []) if (!m.userData.still) { m.rotation.y = yaw; n++; }
      return n;
    },
    levelComplete: () => !!ctx.world.loop?.done,
    /** The playtest guide's readback (game-level-guide.ts), and the monsters that have teleported out or died waiting. */
    guide: () => ctx.world.loop?.guide?.state() ?? null,
    arrivals: () => [...(ctx.world.loop?.arrivals?.state.done ?? [])],
  };
}
