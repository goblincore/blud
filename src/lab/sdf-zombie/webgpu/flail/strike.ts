// src/lab/sdf-zombie/webgpu/flail/strike.ts
//
// Resolve a swing against barrels and actors, dispatch head hits and stamp fallback wounds.

import type { GameContext } from '../game-context';
import type { Vec3 } from '../../types';
import type { ZombieActor } from '../game-actor';
import { clothifyWound, tearWound, unwarpHit, worldHitToWound } from '../../damage';
import { flailTear } from '../../torn-lips';
import { craterFleshBits, fieldNormal, fleshBitsOn, fleshRand, swingBlow } from '../../flesh-bits';
import { sdBody } from '../../validate';
import type { FlailSide } from '../flail-swing';
import { FLAIL_ARC_DEG, flailWound, headNeck, isHeadRegion, resolveStrike, strikeActorsFrom } from '../flail-strike';
import { barrelsInStrike } from '../barrel-runtime';
import { sectorHitBetween } from '../game-hit-trace';
import { FLAIL_IMPACT_FEEL } from '../flail-impact';
import type { FlailDeps, FlailDebug } from './contract';
import { FLAIL_FEEL } from './tuning';

export function createFlailStrike(ctx: GameContext, deps: FlailDeps) {
  let strikes = 0;
  let lastStrike: FlailDebug['lastStrike'] = null;
  /** Head-region hits per actor id (spec §12.3): the face always craters, never severs; the counter is
   *  kept for the head damage model (its own spec, §12.6). */
  const headHits = new Map<number, number>();
  /** Per-actor flesh-bit streams (flesh-bits.ts fleshRand): body hits. */
  const fleshStreams = new WeakMap<ZombieActor, () => number>();

  function strike(side: FlailSide, impactFxOn: boolean, onContact: (side: FlailSide, head: boolean) => void): void {
    strikes++;
    const eye = deps.eye();
    // THE CROSSHAIR RAY (spec §12.4): a point 1 m down the AIM ray — through
    // the free-aim reticle, like the shotgun's shot, not the screen centre
    // (owner, v1.3 playtest: the reticle on the head hit the torso). Not the
    // drawn ball's position: FLAIL_IMPACT still drives the ball itself
    // (chain-pose.ts), landing about a ball-width under the view centre on
    // the strike frame. The arc is centred on the aim's bearing too.
    const d = deps.aimDir();
    const aim: Vec3 = [eye[0] + d[0], eye[1] + d[1], eye[2] + d[2]];
    const aimYaw = Math.atan2(d[0], -d[2]);
    const actors = strikeActorsFrom(ctx.world.actors);
    const heads: Record<number, Vec3> = {};
    for (const a of actors) if (a.head) heads[a.id] = a.head.centre;
    const hits = resolveStrike(eye, aimYaw, aim, actors, FLAIL_ARC_DEG[side]);
    // BARRELS (plan 3b Task 14, sector levels only): every intact drum in this strike's reach and arc, not behind a
    // sector wall from the eye, takes one melee hit (10: two strikes pop a drum), at the drum point nearest the eye.
    const drums = ctx.world.barrels
      ? barrelsInStrike(ctx.world.barrels.states, eye, aimYaw, FLAIL_ARC_DEG[side], (a, b) => sectorHitBetween(ctx, a, b) !== null)
      : [];
    for (const dh of drums) ctx.world.barrels!.hit(dh.id, 'melee', dh.point);
    const struckHeads: Record<number, number> = {};
    const struckPoints: Record<number, Vec3> = {};
    const magnet: Record<number, boolean> = {};
    for (const h of hits) { struckPoints[h.actorId] = [...h.point] as Vec3; magnet[h.actorId] = !!h.magnet; }
    lastStrike = {
      side, hits: hits.map(h => h.actorId), eye: [...eye] as Vec3, impact: [...aim] as Vec3,
      headHits: struckHeads, points: struckPoints, magnet, heads, ballDrawn: null, ballErr: null,
    };
    const f = FLAIL_FEEL.swing[side];
    const gain = FLAIL_IMPACT_FEEL.zombie.reactionGain;
    let anyHead = false;
    for (const h of hits) {
      const a = ctx.world.actors.find(x => x.id === h.actorId);
      if (!a) continue;
      const posed = a.posed();
      const yaw = a.pose().yaw;
      const field = (q: Vec3) => sdBody(q, posed);
      // THE FLAIL NEVER DECAPITATES (flail-strike.ts flailWound, spec §12.3): a
      // head-region hit is always a small face crater with no sever. The probe
      // finds the prim the hit lands on; it is the wound itself unless the
      // radius changes. With deps.headHit (the head damage model, game-head-damage.ts)
      // a head-region hit goes there instead and climbs its ladder (eye, cave, scalp,
      // brain) — still never a sever. headHits stays the flail's own counter.
      // Stamped (and the region read) at the UN-WARPED hit with the closed body's field (damage.ts unwarpHit: on a
      // split head the prims and the head centre are the closed head's). `field` stays the body as it stands, for the
      // world-space normal below; the shove, the head snap and the gore keep the world point.
      const u = unwarpHit(posed, h.point);
      const probe = worldHitToWound(posed.prims, u.hit, FLAIL_FEEL.craterR, 'blast', yaw, u.field);
      const headC = posed.clusters.find(c => c.limb === 'head' && c.alive)?.center ?? null;
      const neck = headNeck(posed.prims);
      // A magnet hit is on the head by construction (its point is on the head's own surface).
      const region = !!h.magnet || isHeadRegion(posed.prims[probe.primIdx]?.limb, u.hit, headC, neck?.root ?? null);
      const spec = flailWound(region, FLAIL_FEEL.craterR, FLAIL_FEEL.severMul);
      if (region) headHits.set(a.id, (headHits.get(a.id) ?? 0) + 1);
      struckHeads[a.id] = headHits.get(a.id) ?? 0;
      if (region) anyHead = true;
      // THE HEAD SNAP (spec §14.1 item 5): a head hit also kicks the rig point nearest the hit — on the
      // head — along the blow, so the head snaps back and springs home. A view effect (setImpactFx): on a
      // frozen gate actor the displacement would hold until it steps.
      const snap = (): void => {
        if (!region || !impactFxOn) return;
        const m = FLAIL_IMPACT_FEEL.zombie.headSnapM * FLAIL_IMPACT_FEEL.sideScale[side];
        a.rigImpulse(h.point, [h.dir[0] * m, h.dir[1] * m, h.dir[2] * m]);
      };
      // The head damage model takes every head-region hit (its ladder counts the same hits as headHits), unless it
      // declines one (false: the head is split open): that hit takes the plain crater below, at the un-warped point,
      // still as a head hit (flailWound: the face crater, the head's share of the meter, head flesh).
      if (region && deps.headHit?.(a, h.point, h.dir, { meterCredit: f.meterCredit, shove: f.shove, side, gain })) {
        snap();
        continue;
      }
      const w = spec.radius === FLAIL_FEEL.craterR ? probe : worldHitToWound(posed.prims, u.hit, spec.radius, 'blast', yaw, u.field);
      w.severRadius = spec.severRadius;
      clothifyWound(posed.prims, w, 'heavy');
      // TORN LIPS (v1.5b, torn-lips.ts): the flail's craters are torn, hardest on the overhead.
      tearWound(w, flailTear(side));
      a.blast({
        wounds: [w],
        meterCredit: f.meterCredit * spec.meterScale,
        impulse: { at: h.point, vel: [h.dir[0] * f.shove, h.dir[1] * f.shove, h.dir[2] * f.shove] },
        reaction: 'blast',
        gain,
      });
      snap();
      deps.bleed(a, w, h.point, h.dir);
      // FLYING FLESH (v1.5b, flesh-bits.ts): wet meat bits torn off the crater, along the blow and out of it.
      if (fleshBitsOn() && deps.gore) {
        let fr = fleshStreams.get(a);
        if (!fr) { fr = fleshRand(a.id * 2); fleshStreams.set(a, fr); }
        deps.gore(a, craterFleshBits(spec.flesh, side, h.point, swingBlow(h.dir, side), fieldNormal(field, h.point), fr));
      }
    }
    if (hits.length > 0) {
      onContact(side, anyHead);
    }
    ctx.telemetry.telemetry.event('flail-strike', drums.length ? { side, hits: hits.length, barrels: drums.length } : { side, hits: hits.length });
  }

  return { strike, get lastStrike() { return lastStrike; }, get strikes() { return strikes; } };
}
