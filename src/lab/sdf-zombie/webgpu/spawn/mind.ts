// src/lab/sdf-zombie/webgpu/spawn/mind.ts
//
// Select the enemy mind and connect ranged attacks to projectiles, encounter alerts and muzzle effects.

import type { GameContext } from '../game-context';
import { maulerStudio } from '../dream-crowd-stage';
import { characterEntry } from '../../character-registry';
import { ROCKET, spawnRocket } from '../../rockets';
import { GUNNER_TUNING } from '../../soldier-brain';
import { TEMPERAMENT_TUNING, temperamentOf } from '../../soldier-temperament';
import type { Vec3 } from '../../types';
import {
  makeFlyerMind, makeGibbetMind, makeHoundMind, makeImpMind, makeMaulerMind, makeMaulerRehearsal, makeSoldierMind, makeStalkerMind, makeSwordMind, makeTallowMind, makeWarbullMind,
} from '../enemy-mind';
import { KILN_BALL } from '../../kiln';
import { makeFloaterMind } from '../floater-attack';
import { spawnBile } from '../../bile';
import { TALLOW_VOLLEY, spawnFireball } from '../../fireball';
import type { ActorOptions, ZombieActor } from '../game-actor';
import { actorSpawnCentre, clampSpawnInside } from '../game-hit-trace';
import { spawnPellets, spawnRound } from '../game-weapon';
import { igniteExplosionLight } from '../game-dynamite-throw';
import { emitMuzzleSmoke } from '../muzzle-smoke';
import { GUTCRAWLER_TUNING } from '../../hound-attack';
import { rngStreams, seedFromUnit } from '../rng';
import type { CharacterView } from '../character-view';
import type { LevelGround } from '../level-ground';

/** Height above the player's feet an enemy SMG or chaingun round is aimed at (m). */
export const SMG_TARGET_CHEST_Y = 1.25;

/** How a level has one enemy wait (level-def.ts SpawnDef). */
export interface SpawnPost { face?: number | undefined; perch?: true | string | undefined }

export function spawnMind(ctx: GameContext, name: string, zombieId: number, character: CharacterView,
  sectorGround: LevelGround | null, getActor: () => ZombieActor, post?: SpawnPost): Pick<ActorOptions, 'mind' | 'onFire'> {
  const until = post?.perch;
  const perch = until ? { heading: post.face ?? 0, held: () => until !== true && !ctx.world.loop?.fired.has(until) } : undefined;
  const profile = characterEntry(name).profile;
  const params = import.meta.env?.DEV && profile.melee?.kind === 'rake'
    ? new URLSearchParams(globalThis.location?.search) : undefined;
  return {
    // A FLYER (the homunculus): flyer-brain.ts, which rams and has nothing to fire.
    ...(profile.flyer ? { mind: makeFlyerMind() } : {}),
    ...(profile.melee?.kind === 'rake' ? {
      mind: maulerStudio(params) && params?.get('dreamRake') === '1' ? makeMaulerRehearsal() : makeMaulerMind(),
    } : {}),
    // A SWORD profile (motion-profile.ts `melee.kind === 'sword'`, the
    // bride) gets the ring brain on SWORD_TUNING plus strike contact and
    // the lunge's root advance (enemy-mind.ts makeSwordMind).
    ...(profile.melee?.kind === 'sword' ? {
      mind: makeSwordMind(),
    } : {}),
    // A BITE profile (the gorehound): the ring brain on HOUND_TUNING, a bite
    // in reach and a pounce from the band beyond, with jaw contact and the
    // pounce's root advance (enemy-mind.ts makeHoundMind).
    ...(profile.melee?.kind === 'bite' ? {
      mind: makeHoundMind(),
    } : {}),
    // A SLAM profile (the gutcrawler): the hound mind rearing and slamming its front half down on the player, the
    // surge as root advance (hound-attack.ts 'slam', GUTCRAWLER_TUNING).
    ...(profile.melee?.kind === 'slam' ? {
      mind: makeHoundMind(GUTCRAWLER_TUNING.brain),
    } : {}),
    // A STAB profile (the gibbet): its spiked front legs up close and, at range, a glob of bile squirted from the
    // sac's drip (MotionProfile.spit) and LOBBED at the player's chest (bile.ts), enemy-mind.ts makeGibbetMind.
    ...(profile.melee?.kind === 'stab' ? {
      mind: makeGibbetMind(),
      onFire: ({ origin }: { origin: Vec3; direction: Vec3 }) => {
        ctx.world.encounter.shot(zombieId);
        const pp = ctx.player.player.pos;
        ctx.weapon.bile.push(spawnBile(origin, [pp[0], pp[1] + SMG_TARGET_CHEST_Y, pp[2]], zombieId));
      },
    } : {}),
    // A THROWER (the imp): claws up close and, at range, a fireball thrown overhand from the right hand
    // (MotionProfile.spit) at the player's chest (fireball.ts), enemy-mind.ts makeImpMind.
    ...(profile.throws === 'fireball' ? {
      mind: profile.stalker ? makeStalkerMind(profile.stalkTuning, perch) : makeImpMind(),
      onFire: ({ origin }: { origin: Vec3; direction: Vec3 }) => {
        ctx.world.encounter.shot(zombieId);
        const pp = ctx.player.player.pos;
        ctx.weapon.fireballs.push(spawnFireball(origin, [pp[0], pp[1] + SMG_TARGET_CHEST_Y, pp[2]], zombieId,
          name === 'kiln' ? KILN_BALL.damage : undefined, undefined, profile.palm?.size));
      },
    } : {}),
    // A VOLLEY (the tallow): clubs up close and, at range, braces both arm-cannons and fires fireballs right and
    // left in turn from each muzzle (MotionProfile.spit / spitL) at the player's chest, enemy-mind.ts makeTallowMind.
    ...(profile.throws === 'volley' ? {
      mind: makeTallowMind(),
      onFire: ({ origin }: { origin: Vec3; direction: Vec3 }) => {
        ctx.world.encounter.shot(zombieId);
        const pp = ctx.player.player.pos;
        const target: Vec3 = [pp[0], pp[1] + SMG_TARGET_CHEST_Y, pp[2]];
        ctx.weapon.fireballs.push(spawnFireball(origin, target, zombieId, TALLOW_VOLLEY.shotDamage, 'rocket'));
        // THE MUZZLE BLAST (owner, 2026-11-15): first "a bigger muzzle flash and maybe smoke", then "less flame and
        // just smoke". So: a flash of light and a plume of smoke (muzzle-smoke.ts), just ahead of the muzzle, and no
        // fire billboards. The arm's kick is attack.ts cannonKick.
        const dx = target[0] - origin[0], dy = target[1] - origin[1], dz = target[2] - origin[2];
        const l = Math.hypot(dx, dy, dz) || 1, ahead = TALLOW_VOLLEY.blast.aheadM / l;
        const at: Vec3 = [origin[0] + dx * ahead, origin[1] + dy * ahead, origin[2] + dz * ahead];
        igniteExplosionLight(ctx, at);
        emitMuzzleSmoke(ctx, at, [dx, dy, dz]);
      },
    } : {}),
    // A RANGED profile (motion-profile.ts `gunner`) gets the shooting brain
    // on its weapon's tuning — the soldier's shotgun, the cultist's tommy
    // gun, the juggernaut's chaingun. Was `name === 'soldier'`.
    ...(profile.gunner ? {
      mind: profile.charger
        ? makeWarbullMind(GUNNER_TUNING[profile.gunner.weapon])
        : profile.agile ? makeSoldierMind(() => TEMPERAMENT_TUNING[temperamentOf(zombieId)], zombieId % 2 ? 1 : -1)
        : profile.spit ? makeFloaterMind()
        : makeSoldierMind(GUNNER_TUNING[profile.gunner.weapon]),
      onFire: ({ origin: muz, direction: dir }) => {
        // A spitter (profile.spit) fires from its body and has no prop to lose.
        if (!characterEntry(name).profile.spit && (!character.prop || character.prop.released)) return;
        ctx.world.encounter.shot(zombieId);
        // ONE barrel: the double-barrel volley is the player's signature,
        // and the soldier throwing the same wall of lead reads as a second
        // player rather than an enemy.
        // THE TOMMY GUN CLIMBS. Each round's fire kick lifts the carry, and a
        // 6-7 round burst at ~7 rounds/s walked the stream into the ceiling
        // (2026-09-23 capture). The barrel still climbs on screen; the ROUNDS
        // keep the gun's heading (the brain's aim error, so bursts can miss
        // sideways) but take their vertical from the player's chest. The
        // soldier's single shotgun round is unchanged. The juggernaut's
        // chaingun gets the same treatment: its heading is the SWEEP (the
        // slow turn the player outruns), its vertical the player's chest.
        const weapon = characterEntry(name).profile.gunner?.weapon;
        let shotDir = dir;
        if (weapon === 'smg' || weapon === 'chaingun' || weapon === 'rocket' || weapon === 'pistol') {
          const pp = ctx.player.player.pos;
          const hx = dir[0], hz = dir[2], hl = Math.hypot(hx, hz) || 1;
          const dist = Math.hypot(pp[0] - muz[0], pp[2] - muz[2]);
          const rise = (pp[1] + SMG_TARGET_CHEST_Y) - muz[1];
          const l = Math.hypot(dist, rise) || 1;
          shotDir = [hx / hl * dist / l, rise / l, hz / hl * dist / l];
        }
        // The chaingun fires ONE round per trigger event (game-weapon.ts
        // spawnRound); the shotgun and the tommy gun keep their volley.
        // The warbull's launcher fires ONE slow rocket per trigger event
        // (rockets.ts), aimed like the tommy gun: the arm's heading, the
        // player's chest for the vertical. It detonates through the
        // dynamite path (the rocket step in the frame loop below).
        // Sector levels (plan 3b review): the warhead starts at the muzzle clamped inside the map from the shooter's
        // body centre (clampSpawnInside), so a warbull hugging a thin wall never launches from inside or past it —
        // its first segment, and a blast on that step, start on his side. Room levels: the muzzle, as before.
        if (weapon === 'rocket') {
          const centre = sectorGround ? actorSpawnCentre(ctx, getActor()) : null;
          const origin = centre ? clampSpawnInside(ctx, centre, muz, ROCKET.radius) : muz;
          ctx.weapon.rockets.push(spawnRocket(origin, shotDir, zombieId, profile.spit ? 'fire' : undefined));
        }
        // The pistol, like the chaingun, fires ONE aimed round per trigger event.
        else {
          const rounds = weapon === 'chaingun' || weapon === 'pistol'
            ? [spawnRound(muz, shotDir, seedFromUnit(rngStreams.misc()))]
            : spawnPellets(muz, shotDir, 1, seedFromUnit(rngStreams.misc()));
          // Sector levels: the first step's wall test starts at the shooter's eye (1.4 m over its
          // floor), so a muzzle poking past a wall line cannot fly on beyond it (game-tick.ts).
          if (sectorGround) {
            const sp = getActor().pose().pos;
            for (const r of rounds) r.launchFrom = [sp[0], sp[1] + 1.4, sp[2]];
          }
          ctx.weapon.soldierPellets.push(...rounds);
        }
      },
    } : {}),
  };
}
