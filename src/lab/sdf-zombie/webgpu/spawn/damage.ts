// src/lab/sdf-zombie/webgpu/spawn/damage.ts
//
// Wire actor callbacks for severing, melting, player melee damage and character-specific head bursts.

import type { GameContext } from '../game-context';
import { burstVolume, spawnImpactGout } from '../../blood-sim';
import { characterEntry } from '../../character-registry';
import type { Wound } from '../../damage';
import { headPopDebris } from '../../head-pop';
import { decapitationRule } from '../../head-burst';
import { splitsHead } from '../../head-split';
import { HEAD_LEAF } from '../game-head-damage';
import { hitFeedback } from '../../player-hit-feedback';
import type { Primitive, Vec3 } from '../../types';
import type { ActorOptions, ZombieActor } from '../game-actor';
import { registerBleed } from '../game-bleed';
import { seatBurstSpawn } from '../game-hit-trace';
import { damagePlayer } from '../game-loop';
import { VITALS } from '../player-vitals';
import { rngStreams } from '../rng';
import { spawnMeltBone, spawnMeltDrip, spawnMeltGob } from '../game-melter';

export function spawnDamage(ctx: GameContext, name: string, getActor: () => ZombieActor):
  Pick<ActorOptions, 'onSever' | 'onMeltBone' | 'onMeltGob' | 'onMeltDrip' | 'onMeleeContact' | 'onDecapitate' | 'onHeadPop'> {
  return {
    onSever: (piece, stumpWound) => ctx.boot.onSeverDispatch?.(getActor(), piece, stumpWound),
    // MELT (game-melter.ts): a bone group lets go of the melting body and becomes a bone-only chunk piece.
    onMeltBone: (piece, vel) => spawnMeltBone(ctx, getActor(), piece, vel),
    onMeltGob: (at, radius) => spawnMeltGob(ctx, getActor(), at, radius),
    onMeltDrip: at => spawnMeltDrip(ctx, getActor(), at),
    onMeleeContact: ({ variant }) => {
      ctx.player.hitFeedback = hitFeedback(ctx.player.hitFeedback, variant);
      // A landed blade hurts; the warbull's charge (a charger's 'shove',
      // charge.ts, one per run) hurts twice as much. Its brawl swings keep
      // the sword's value.
      const charged = characterEntry(name).profile.charger && variant === 'shove';
      const damage = characterEntry(name).profile.flyer ? VITALS.homunculusRam : variant === 'bite' ? VITALS.houndBite : variant === 'pounce' ? VITALS.houndPounce
        : variant === 'stab' ? VITALS.gibbetStab : variant === 'slam' ? VITALS.crawlerSlam
        : variant === 'rake' ? VITALS.maulerRake : charged ? VITALS.chargeHit : VITALS.swordHit;
      damagePlayer(ctx, damage, 'melee');
    },
    // HEAD POP (soft targets — the cultist, owner 2026-09-24: Scanners). The
    // head has swollen (game-actor inflateHead); now a VOLUMETRIC burst from
    // the whole swollen head (blood-sim.ts burstVolume — the 10-bead point
    // burst read as a thin mist), a slug gout along the shot, the neck
    // bleeds, and the head itself flies apart (head-pop.ts).
    // THE ZOMBIE'S POP (head-burst.ts decapitationRule): the same burst, when a slug takes its head off or a slug
    // from close to medium range lands on its head already split wide (game-head-shot.ts). The zombie is the
    // CHARACTER of that name, not every body on the zombie's motion profile. Its eyes are painted on the face sheet,
    // so the debris' eyeballs take the sheet's glow colour. A pellet's decapitation stays the flying head (onSever).
    // Every head the split fits (head-split.ts splitsHead) pops when a slug finds it split wide; only the zombie's
    // slug decapitation pops as well (the soldier's keeps the flying head).
    ...(name === 'zombie' ? {
      onDecapitate: ({ weapon }: { weapon: 'slug' | 'pellet' | 'other' }) => decapitationRule(weapon),
    } : {}),
    ...(characterEntry(name).profile.soft || splitsHead(name) ? {
      onHeadPop: (head: { origin: Vec3; prims: Primitive[] }, dir: Vec3, stumpWound: Wound | null) => {
        const actor = getActor();
        const at = head.origin;
        ctx.telemetry.telemetry.event('sever', { actor: actor.id, limb: 'head' });
        let rad = 0.08;
        for (const p of head.prims) for (const e of [p.a, p.b]) rad = Math.max(rad, Math.hypot(e[0] - at[0], e[1] - at[1], e[2] - at[2]));
        // Sector levels (plan 3b): the head's blood starts inside the level; the gout's drops know the body's floor.
        const seat = seatBurstSpawn(ctx, actor, at);
        burstVolume(ctx.vfx.bloodSim, seat.pos, Math.min(rad, 0.25), [dir[0] * 1.5, 0.5, dir[2] * 1.5], rngStreams.bleed, ctx.boot.nextEmitterStream++,
          undefined, seat.seat);
        const l = Math.hypot(dir[0], dir[1] + 0.6, dir[2]) || 1;
        spawnImpactGout(ctx.vfx.bloodSim, 'slug', seat.pos, [dir[0] / l, (dir[1] + 0.6) / l, dir[2] / l], rngStreams.bleed, ctx.boot.nextEmitterStream++,
          undefined, seat.floorY);
        if (stumpWound) registerBleed(ctx, actor, stumpWound, 'stump');
        ctx.render.segMeshRenderer?.explodeSkull(actor,ctx.render.skeletonSources.get(actor)?.sources ?? [],dir);
        ctx.boot.onGoreDispatch?.(actor, headPopDebris(head, dir, rngStreams.misc, name === 'zombie' ? HEAD_LEAF.iris : undefined));
      },
    } : {}),
  };
}
