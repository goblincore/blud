// src/lab/sdf-zombie/webgpu/game-pellet-hits.ts
//
// Player projectile flight, collision and batched wound resolution.

import type { GameContext } from './game-context';
import { chunkBakeField } from '../chunk-bake-field';
import { signedSide, worldSlice } from '../saw-slice';
import { chunkSettled } from '../gib-chunks';
import type { Vec3 } from '../types';
import type { ZombieActor } from './game-actor';
import { drainGunGore, gunGore } from './game-gore-spread';
import { gibBakedPiece, gibChunkMeat, releaseLive } from './game-chunk-pieces';
import { demoAsyncGate, describeRecordedWound } from './game-demo-record';
import { skullPasses } from './game-skull-shots';
import { eyeOf } from './game-player';
import { triggerAdrenalineRush } from './game-bullet-time';
import { expired, GRAPESHOT, segmentBoxHit, segmentPointDistance, stepProjectiles, traceProjectile } from './game-weapon';
import { traceField } from '../body-field';
import { sectorWorldHit } from './game-projectile-world';

export function stepPelletHits(ctx: GameContext, shotDt: number): void {
  // GORE SPREAD: the earlier ticks' gun gore (game-gore-spread.ts), before this tick's hits queue theirs.
  const gs = ctx.telemetry.telemetry.begin();
  drainGunGore(ctx);
  ctx.telemetry.telemetry.end('gore-spread', gs);
  const projectileTiming = ctx.telemetry.telemetry.begin();
  const prevs = ctx.weapon.pellets.map(p => [...p.pos] as Vec3);
  stepProjectiles(ctx.weapon.pellets, shotDt);
  // Hit batching: every actor hit this frame flushes its rig/repack/
  // wound-row tail ONCE after the loop (ZombieActor.beginHits).
  const hitThisFrame = new Set<ZombieActor>();
  // BARRELS (plan 3b Task 14): the standing drums' boxes, skipped by the point-in-box test below — a round that
  // misses the drum (segmentHit) past its box's corner flies on. Null on levels without barrels.
  const pelletDrumBoxes = ctx.world.barrels ? new Set(ctx.world.barrels.liveBoxes()) : null;
  for (let i = ctx.weapon.pellets.length - 1; i >= 0; i--) {
    const p = ctx.weapon.pellets[i]!;
    const sectorLevel = !!ctx.world.level.def?.sectors;
    // Sector levels: a round's first step starts at the EYE, not the muzzle — the view-model muzzle
    // can sit past a wall the player hugs (a segment starting in the void or on a wall line hits at
    // t 0, and a body the muzzle overlaps behind the wall must not take the round). Every later step
    // starts at the last frame's end, which was open. Room levels: the muzzle, as before. Fresh = its age is
    // this frame's SHOT step (bullet time steps the player's pellets on shotDt, not the world's dt).
    const from = sectorLevel && p.ageSec - shotDt < 1e-6 ? eyeOf(ctx.player.player) : prevs[i]!;
    let dead = expired(p, sectorLevel);
    // Sector levels: the frame's segment against the sector walls, floors and ceilings, FIRST — before
    // the gib-chunk tests below, so a slug that hits a wall cannot gib a piece lying behind it. A hit
    // cuts the segment at the hit point (everything below tests the cut segment: a chunk or an actor
    // in front of the wall still takes the round) and kills the round after the actor test. Room
    // levels keep their order: chunks, then the y 0.02 floor kill (see the ORDER comments).
    let wallHit = false;
    if (!dead && sectorLevel) {
      const st = ctx.telemetry.telemetry.begin();
      const h = sectorWorldHit(ctx, from, p.pos);
      ctx.telemetry.telemetry.end('hit:sector', st);
      if (h) { p.pos = [h.point[0], h.point[1], h.point[2]]; wallHit = true; ctx.world.switches?.shot(h.line); }
    }
    // BARRELS (plan 3b Task 14): the cut segment's first standing drum cuts it as the wall does, at the contact
    // point on the drum's surface — everything below (chunks, actors) tests the segment up to the drum, so a body
    // in front still takes the round; the drum takes it only if nothing in front did (after the actor test). The
    // drum's box in ctx.world.colliders is not point-tested for this round (the drum test IS its collision), so a
    // round hits a drum once, by kind, and is gone.
    let barrelHit: { id: string; point: Vec3 } | null = null;
    if (!dead && ctx.world.barrels) {
      const bh = ctx.world.barrels.segmentHit(from, p.pos, p.radius);
      if (bh) { p.pos = [bh.point[0], bh.point[1], bh.point[2]]; barrelHit = bh; }
    }
    if (!dead && ctx.bake.chunks.length > 0) {
      // ORDER: this MUST precede the floor kill below — a settled piece
      // rests AT the y = 0.02 plane, so the slug that reaches it is
      // always past y 0.02 by segment end, and a floor-first pre-check
      // eats every such shot before the test can run (measured 2026-09-
      // 05: the check log held first-segment entries only, and every
      // overhead drop at a settled piece read as eaten by the floor).
      // A BAKED piece is still hittable (close-up task 5 gate): the
      // pre-bake page tested NOTHING against chunks, so the bake would
      // have shipped floor pieces that silently ate slugs. A segment
      // passing inside the piece's baked bounding sphere GIBS it —
      // option 2 from the design: spawn fresh chunks and delete the
      // mesh, no reverse path, no dual-representation invariant.
      // ORDER: this runs BEFORE the floor kill below — a settled piece
      // rests AT the y = 0.02 plane, so a slug that reaches it is always
      // "at the floor" by segment end, and the old pre-check would have
      // eaten every such shot before the test could run.
      const segX = p.pos[0] - from[0], segY = p.pos[1] - from[1], segZ = p.pos[2] - from[2];
      const segLen2 = segX * segX + segY * segY + segZ * segZ || 1;
      for (let bi = ctx.bake.chunks.length - 1; bi >= 0; bi--) {
        const b = ctx.bake.chunks[bi]!;
        const t = Math.max(0, Math.min(1,
          ((b.centre[0] - from[0]) * segX + (b.centre[1] - from[1]) * segY + (b.centre[2] - from[2]) * segZ) / segLen2));
        const qx = from[0] + segX * t - b.centre[0];
        const qy = from[1] + segY * t - b.centre[1];
        const qz = from[2] + segZ * t - b.centre[2];
        // Summed radii: the projectile is itself a ball (SLUG/GRAPEHOT
        // radius), so the segment-sphere test uses piece + pellet. A
        // point-probe would let a 5.5 cm slug overlap a piece without
        // hitting it — wrong at these scales.
        const hitR = b.radius + p.radius;
        if (qx * qx + qy * qy + qz * qz > hitR * hitR) continue;
        gibBakedPiece(ctx, b, p.pos);
        dead = true;
        break;
      }
    }
    if (!dead && ctx.bake.enabled) {
      // Settled pieces must remain hittable while queued/in flight. A
      // sphere rejects distant shots, then the existing CPU field tests
      // the actual piece without extracting any mesh on this thread.
      const dx = p.pos[0] - from[0], dy = p.pos[1] - from[1], dz = p.pos[2] - from[2];
      const l2 = dx * dx + dy * dy + dz * dz || 1;
      for (let ci = ctx.bake.liveChunks.length - 1; ci >= 0; ci--) {
        const c = ctx.bake.liveChunks[ci]!;
        if (!chunkSettled(c.state)) continue;
        const centre = c.state.pos;
        const t = Math.max(0, Math.min(1, ((centre[0] - from[0]) * dx + (centre[1] - from[1]) * dy + (centre[2] - from[2]) * dz) / l2));
        const qx = from[0] + dx * t - centre[0], qy = from[1] + dy * t - centre[1], qz = from[2] + dz * t - centre[2];
        if (qx * qx + qy * qy + qz * qz > (c.state.radius + p.radius) ** 2) continue;
        const data = c.view.bakeData();
        if (data.flesh.length === 0) continue;
        const field = chunkBakeField(data).field;
        const plane = c.state.slice && worldSlice(c.state, c.state.slice);
        const hp = traceProjectile(from, p.pos, q => (plane ? Math.max(field(q), signedSide(q, plane)) : field(q)) - p.radius);
        if (!hp) continue;
        releaseLive(ctx, ci);
        c.view.object.visible = false;
        ctx.bake.spareViews.push(c.view);
        gibChunkMeat(ctx, c.template, hp);
        dead = true;
        break;
      }
    }
    // Room levels: the y 0.02 floor kill (sector levels stopped at their floors above).
    if (!dead && !sectorLevel && p.pos[1] <= 0.02) dead = true;
    if (!dead && !wallHit && !barrelHit) {
      // Level geometry: the frame's SEGMENT against each box (segmentBoxHit), cut at the nearest entry. It
      // was an end-point-in-box test, which a 35 m/s pellet's 0.58 m frame step mostly got away with; the
      // player's 80 m/s pellets step 1.3 m a frame (2.7 m at 30 Hz), clean through a 0.3 m outer wall.
      // The cut segment is what the actor test below reads, so a body behind the wall is not hit.
      let boxHit: Vec3 | null = null, boxD2 = Infinity;
      const bt = ctx.telemetry.telemetry.begin();
      for (const b of ctx.world.colliders) {
        if (pelletDrumBoxes?.has(b)) continue;        // a drum's box: the drum test above is its collision
        const h = segmentBoxHit(from, p.pos, b.min, b.max);
        if (!h) continue;
        const d2 = (h[0] - from[0]) ** 2 + (h[1] - from[1]) ** 2 + (h[2] - from[2]) ** 2;
        if (d2 < boxD2) { boxD2 = d2; boxHit = h; }
      }
      ctx.telemetry.telemetry.end('hit:boxes', bt);
      if (boxHit) { p.pos = boxHit; wallHit = true; }
    }
    if (!dead) {
      // Actors: bounding-sphere reject on the frame segment, then a
      // substepped trace against the posed field. Nearest hit wins.
      let bestDist = Infinity;
      let hitActor: ZombieActor | null = null;
      let hitPoint: Vec3 | null = null;
      const tt = ctx.telemetry.telemetry.begin();
      for (const a of ctx.world.actors) {
        const c = a.posed().clusters.find(cc => cc.limb === 'torso')?.center;
        if (!c) continue;
        // Segment-to-centre distance (clamped closest approach).
        if (segmentPointDistance(from, p.pos, c) > 1.35) continue;
        const posedA = a.posed();
        // body-field.ts traceField: the same landing as sdBody, folding only near the body (?shotfix=0: sdBody).
        const field = traceField(posedA, GRAPESHOT.hitEps);
        const hp = traceProjectile(from, p.pos, field);
        if (!hp) continue;
        const d = Math.hypot(hp[0]-from[0], hp[1]-from[1], hp[2]-from[2]);
        if (d < bestDist) { bestDist = d; hitActor = a; hitPoint = hp; }
      }
      ctx.telemetry.telemetry.end('hit:trace', tt);
      // Bone standing in an open head's gap has no flesh in front of it for the trace above to find.
      const sk = ctx.telemetry.telemetry.begin();
      skullPasses(ctx, p, from, hitActor, hitPoint);
      ctx.telemetry.telemetry.end('hit:skull', sk);
      if (hitActor && hitPoint) {
        const l = Math.hypot(p.vel[0], p.vel[1], p.vel[2]) || 1;
        const dirN: Vec3 = [p.vel[0] / l, p.vel[1] / l, p.vel[2] / l];
        // hit/hitSlug RETURN the wound this impact stamped (pre-sever),
        // so the bleed emitter binds the exact wound instead of sniffing
        // the ring tail (a hit that also severs puts a stump there).
        if (!hitThisFrame.has(hitActor)) { hitActor.beginHits(); hitThisFrame.add(hitActor); }
        const hitTiming = ctx.telemetry.telemetry.begin();
        // A round on a zombie's head asks the head-shot leaf FIRST (game-head-shot.ts): a precisely aimed slug from
        // close to medium range splits the head, a slug from that range pops a head already split wide, and the
        // leaf takes the round. A round it takes is not an ordinary hit on the skull either: the skull's own hit
        // path (impact: the eyes near the hit are ejected, the plate under it is damaged) is for the rounds the
        // leaf declines (every pellet, an imprecise slug, a slug from too far, not the head, not the zombie), which
        // then take the ordinary wound below. Routed by projectile kind, never by Wound.type (slugs stamp 'blast').
        const hs = ctx.telemetry.telemetry.begin();
        const burstHandled = !!ctx.weapon.headShot?.hit(hitActor, hitPoint, dirN, p.shot, p.kind);
        ctx.telemetry.telemetry.end('hit:headshot', hs);
        if (!burstHandled && ctx.render.segMeshRenderer) {
          const sm = ctx.telemetry.telemetry.begin();
          const sources = ctx.render.skeletonSources.get(hitActor)?.sources;
          if (sources) ctx.render.segMeshRenderer.impact(hitActor, sources, hitPoint, dirN, p.kind, { from, by: p });
          ctx.telemetry.telemetry.end('hit:segmesh', sm);
        }
        const ah = ctx.telemetry.telemetry.begin();
        const stamped = burstHandled ? null
          : p.kind === 'slug'
            ? hitActor.hitSlug(hitPoint, dirN, p.shot)
            : hitActor.hit(hitPoint, dirN, p.shot);
        ctx.telemetry.telemetry.end('hit:actor', ah);
        ctx.telemetry.telemetry.end('wound-hit', hitTiming);
        if (ctx.telemetry.telemetry.active) ctx.telemetry.telemetry.event('impact', {
          actor: hitActor.id, model: 'zombie', room: hitActor.room, kind: p.kind, stamped: !!stamped,
          world: hitPoint, direction: dirN, actorPose: hitActor.pose(),
          wound: stamped ? describeRecordedWound(ctx, hitActor, stamped) : null,
          woundCount: hitActor.wounds().length,
        });
        if (stamped) {
          // The hit's gore (the gout, the bleed emitter, the torn flesh): queued for the next tick, which spawns it
          // before its own hits (game-gore-spread.ts; ?gorespread=0: here, in the hit frame).
          const bl = ctx.telemetry.telemetry.begin();
          gunGore(ctx, { actor: hitActor, wound: stamped, kind: p.kind, point: hitPoint, dir: dirN });
          ctx.telemetry.telemetry.end('hit:bleed', bl);
        }
        // A kit eye in the line of fire pops; a dangling one snaps (game-kit-eye.ts; profile.eye only).
        const ke = ctx.telemetry.telemetry.begin();
        if (!burstHandled) ctx.boot.kitEye?.hit(hitActor, hitPoint, dirN);
        ctx.telemetry.telemetry.end('hit:kiteye', ke);
        dead = true;
      }
    }
    // The drum takes the round only when no chunk or actor in front of it did (both set `dead` above).
    if (barrelHit && !dead) {
      ctx.world.barrels!.hit(barrelHit.id, p.kind === 'slug' ? 'slug' : 'pellet', barrelHit.point);
      dead = true;
    }
    if (wallHit) dead = true;
    if (dead) ctx.weapon.pellets.splice(i, 1);
  }
  // ADRENALINE: a round on an actor this frame (not a drum, a gib or a wall) starts or refreshes the rush.
  const ad = ctx.telemetry.telemetry.begin();
  if (hitThisFrame.size > 0) triggerAdrenalineRush(ctx, 'shot');
  ctx.telemetry.telemetry.end('hit:adrenaline', ad);
  const flushTiming = ctx.telemetry.telemetry.begin();
  for (const a of hitThisFrame) a.endHits();
  if (ctx.telemetry.telemetry.active) for (const a of hitThisFrame) ctx.telemetry.telemetry.event('actor-wounds', {
    actor: a.id, model: 'zombie', pose: a.pose(), wounds: a.wounds().map(w => describeRecordedWound(ctx, a, w)),
    aliveRegions: a.posed().clusters.filter(c => c.alive).map(c => c.limb),
  });
  const sc = ctx.telemetry.telemetry.begin();
  ctx.world.soldierCorpses?.update(ctx.world.actors,0,demoAsyncGate(ctx)); // restore damaged snapshots before this draw
  ctx.telemetry.telemetry.end('hit:corpses', sc);
  ctx.telemetry.telemetry.end('wound-flush', flushTiming);
  ctx.telemetry.telemetry.end('projectiles-and-hits', projectileTiming);
}
