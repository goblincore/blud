// src/lab/sdf-zombie/webgpu/game-weapon-ammo.ts
//
// Initialize the projectile pools, tracer texture, weapon cooldowns and ammunition.

import * as THREE from 'three/webgpu';
import { emberPixels, tracerPixels } from './tracer-sprite';
import { MAGAZINE_CAPACITY } from './game-viewmodel';
import type { GameContext } from './game-context';
import { defaultRound } from './game-weapon-settings';
import { selectRound, WEAPON_SLOTS } from './game-weapon-slots';
import { CROWN_MODE } from './march/crown-flag';
import { resolveInfiniteAmmo } from './pickups';

export function setupAmmo(ctx: GameContext): void {
  // Pellets: simulated pure (game-weapon.ts), drawn from a mesh pool that
  // grows on demand inside the tick's sync step.
  ctx.weapon.pellets = [];

  /** SOLDIER PELLETS — A SEPARATE LIST, AND NEVER TRACED AGAINST ACTORS.
   *
   *  Two deliberate reasons. The player's pellet path is tuned, pinned, and
   *  carries the hit-batching work from 2026-09-05; a soldier feature must not
   *  perturb it. And an un-traced list CANNOT accidentally friendly-fire the
   *  zombies — whether soldiers hurt them is a real encounter-design decision,
   *  not one to make by accident.
   *
   *  They hit the player (the game loop's damagePlayer), never actors.
   *  They stop at solid level geometry and expire; actor damage remains a later phase. */
  ctx.weapon.soldierPellets = [];
  ctx.weapon.soldierPelletViews = [];
  ctx.weapon.rockets = [];
  ctx.weapon.rocketViews = [];
  ctx.weapon.bile = [];
  ctx.weapon.bileViews = [];
  ctx.weapon.fireballs = [];
  ctx.weapon.fireballViews = [];
  // Wire the probe gather only once both projectile lists exist.
  ctx.lighting.liveTracers = () => [...ctx.weapon.pellets, ...ctx.weapon.soldierPellets];

  // TRACERS. A shot in flight is drawn as a stretched, additively-blended
  // light streak (tracer-sprite.ts), not as the shaded ball this used to be:
  // a 10 cm sphere is a yellow dot downrange and a screen-filling yellow blob
  // in its first frames at the muzzle. See that file's header for the shape /
  // aim / fade split.
  //
  // ONE quad per shot — the sprite carries its own halo, so there is no second
  // glow card and no blur pass. The geometry is a unit plane; the per-frame
  // basis matrix carries length, width AND orientation together, which is why
  // these views run matrixAutoUpdate off.
  ctx.vfx.tracerTex = new THREE.DataTexture(tracerPixels(256, 64), 256, 64, THREE.RGBAFormat);
  ctx.vfx.tracerTex.needsUpdate = true;
  ctx.vfx.emberTex = new THREE.DataTexture(emberPixels(128), 128, 128, THREE.RGBAFormat);
  ctx.vfx.emberTex.needsUpdate = true;
  ctx.weapon.pelletGeo = new THREE.PlaneGeometry(1, 1);
  ctx.weapon.pelletViews = [];

  /** NOTE (determinism stage 1, 2026-09-14): the inline LCG and its `lcgNext` /
   *  `lcgUnit` helpers are gone. The named streams in `rng.ts` replace them —
   *  `rngStreams.reload` for the reload arc, `fx` for the muzzle flash/smoke,
   *  `misc` for pellet seeds. The values change (a different seed derivation),
   *  which is intended: the point is that a divergence is traceable to ONE
   *  subsystem rather than to a single shared counter. Do NOT reseed mid-run. */
  ctx.weapon.cooldown = 0;
  /** Shells in the gun. The reload animation only means something if running
   *  dry is a state the player can be in. */
  ctx.weapon.shells = MAGAZINE_CAPACITY;
  /** AMMO POLICY (pickups.ts resolveInfiniteAmmo). History: 2026-09-10 the owner
   *  asked for unlimited ammo by default so a gib/blast tuning pass was not a
   *  reload every second shot. 2026-10-02 the owner reversed it for people: the
   *  bare testbed's RESERVE is still unlimited, but the two-shell magazine runs
   *  down and the full reload animation plays ("even with infinite ammo, there
   *  should still be reload"). The no-magazine behaviour remains for
   *
   *    ?ammo=unlimited             an explicit request,
   *    an automated browser        navigator.webdriver: ~20 gate scripts fire
   *                                the shotgun freely and would stall on a 1.3 s
   *                                reload every second shot (they may still ask
   *                                for the magazine with ?ammo=finite),
   *    __sdfGame.setInfiniteAmmo(true)   at runtime.
   *
   *  A finite LEVEL (night-train) always runs the magazine down from a real
   *  reserve. The gun's own 0.45 s fire cooldown applies in every mode. The
   *  dynamite needs nothing: its prop pool refills the hand after each throw. */
  ctx.weapon.infiniteAmmo = resolveInfiniteAmmo(
    ctx.world.loop?.finite ?? false, new URLSearchParams(location.search).get('ammo'),
    typeof navigator !== 'undefined' && navigator.webdriver === true);
  /** Seconds into the reload, or Infinity when not reloading. */
  ctx.weapon.reloadAge = Infinity;
  /** Varies the eject arc per reload (owner: "they always eject the same").
   *  0 is the reference arc; pinReloadSeed() holds one for a gate. */
  ctx.weapon.reloadSeed = 0;
  ctx.weapon.pinnedReloadSeed = null;
  /** Reload time scale. 1 = real; KeyT cycles 1 -> 0.25 -> 0.1 so the owner
   *  can watch a case leave the bore frame by frame ("could slow it down to
   *  make it easier to see"). Inspection only: nothing else keys off it. */
  ctx.weapon.reloadSpeed = 1;
  ctx.weapon.recoilPitch = 0;

  /** SLUG MODE — one big projectile, one big crater. Diagnostic first: eight
   *  barely-visible 5.5 cm craters gave no signal about placement or look.
   *  Reachable three ways: ?slug URL param at boot, KeyE in-page toggle, or
   *  __sdfGame.fireSlug(). The HUD shows which mode is live. */
  const slug = new URLSearchParams(location.search).has('slug');
  for (const slot of WEAPON_SLOTS) {
    const mode = defaultRound(slot, CROWN_MODE !== 'off', slug);
    if (mode) selectRound(ctx.weapon, mode, slot);
  }
}
