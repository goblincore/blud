// src/lab/sdf-zombie/webgpu/head-damage/controller.ts
//
// Coordinate melee and projectile hits and release attachments when heads or actors disappear.

import type { GameContext } from '../game-context';
import type { ZombieActor } from '../game-actor';
import { headDeath } from '../../head-damage';
import { stepBurst, stepWobble } from '../../head-deform';
import { headAlive } from '../flame-anchors';
import { type HeadDamageDeps, type HeadDamageLeaf, type ActorHead } from './contract';
import { createHeadActors } from './actors';
import { createCraters } from './craters';
import { disposeEyes, snapEye, stepEyes } from './eyes';
import { disposeFlaps, stepFlaps } from './flaps';
import { createMeleeHit } from './melee';
import { createBurstHit } from './burst';
import { headDebug } from './debug';

// Both hit paths decline a split head. The split system checks has() before
// opening a head that already carries damage in the closed frame.
export function createHeadDamage(ctx: GameContext, deps: HeadDamageDeps): HeadDamageLeaf {
  const actors = createHeadActors(deps);
  const { heads } = actors;
  const craters = createCraters();
  const hit = createMeleeHit(ctx, deps, actors, craters);
  const burst = createBurstHit(ctx, deps, actors, craters);

  function drop(a: ZombieActor, h: ActorHead): void {
    disposeEyes(h);
    // Pooled views: a recycled view must not keep this zombie's switched-off eyes.
    a.view.setEyeGlow('L', true);
    a.view.setEyeGlow('R', true);
    disposeFlaps(h);
    a.setHeadDeform(null);
    heads.delete(a);
  }

  function tick(dt: number): void {
    for (const [a, h] of heads) {
      if (!ctx.world.actors.includes(a)) { drop(a, h); continue; }
      const s0 = h.deform.s, b0 = h.deform.bu?.b;
      h.deform = stepBurst(stepWobble(h.deform, dt), dt);
      // A FROZEN actor (?frozen=1, the gates) never steps, and the step is where the deform is re-applied:
      // its posed/drawn head would keep the hit's re-pose — the wobble's PEAK squash (0.40 along the blow),
      // which pulls the face flesh ~2-3 cm back behind the undeformed skull and teeth — for good.
      if (ctx.demo.wanderFrozen && (h.deform.s !== s0 || h.deform.bu?.b !== b0)) a.reposeHead();
      if (!h.orbits.L && !h.orbits.R && !h.flaps) continue;
      const posed = a.posed();
      if (!headAlive(posed)) {
        // The head is gone (popped, severed): its eyes and plugs go with it.
        h.model = headDeath(h.model).state;
        disposeEyes(h);
        disposeFlaps(h);
        continue;
      }
      if (a.debug().phase !== 'standing') {
        // Dead some other way (the brain's collapse, dynamite): a dangling eye snaps off; the plug stays.
        const d = headDeath(h.model);
        h.model = d.state;
        for (const ev of d.events) if (ev.kind === 'eye-snap') snapEye(deps, a, h, ev.side, [0, 0, 0]);
      }
      const yaw = a.pose().yaw;
      stepFlaps(h, posed, yaw, dt);
      stepEyes(h, posed, yaw, dt);
    }
  }

  return {
    hit,
    burst,
    tick,
    forget(id) {
      for (const [a, h] of heads) if (a.id === id) drop(a, h);
    },
    reset() {
      for (const [a, h] of heads) drop(a, h);
    },
    affine: a => heads.get(a)?.affine ?? null,
    has: a => heads.has(a),
    debug(id) {
      for (const [a, h] of heads) {
        if (a.id === id) return headDebug(a, h);
      }
      return null;
    },
  };
}
