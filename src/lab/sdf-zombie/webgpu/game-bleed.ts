// src/lab/sdf-zombie/webgpu/game-bleed.ts
//
// Gut rope stepping, and registering wound and cut bleeds on actors.
//
// Extracted from game-main.ts's main() closure. Each function takes the
// GameContext explicitly instead of capturing main()'s scope.
//
// Plan: docs/superpowers/plans/2026-09-17-game-main-decomposition.md

import type { GameContext } from './game-context';
import { woundEmitAnchorAndNormal } from '../bleed-registry'
import { spawnImpactGout, type Droplet } from '../blood-sim'
import { chunkCount, goutPack, type GunHitKind } from '../gore-tuning'
import { fleshBits, fleshRand } from '../flesh-bits'
import { type Wound, woundDirToWorld } from '../damage'
import { detachGutChain, pinGutChain, seatGutChain, stepGutChain } from '../entrails'
import { clampSpawnInside, debrisGround } from './game-hit-trace'
import { warpDir, warpPoint } from '../head-split'
import { type Vec3 } from '../types'
import { type ZombieActor } from './game-actor'
import { spillVerdict } from './game-wound-vfx'
import { woundStreamId } from './game-wound-streams'
import { seatBloodSpawn } from './game-hit-trace'
import { impactSplashProfiles } from './impact-splash-profiles'
import { rngStreams } from './rng'
import { SAW_FLESH } from './chainsaw/cut'
import { actorSpawnCentre } from './game-hit-trace'
import { bloodMixForHit, bloodMixGout } from '../blood-mix-hit'
import { bloodMixFloorY, emitBloodMixHit } from './game-blood-mix'


/** A gut rope node's wall radius, metres: half the panel's gut thickness (the rope's edge, not its centre, meets a
 *  sector wall). */
export function gutNodeRadius(ctx: GameContext): number {
  return ctx.vfx.woundTuning.gutSize * 0.5;
}

/** Per-frame rope sim, BEFORE the bleed block (so stepBlood sees the same
 *  frame it does): pin to the wound's current emit point — the anchor is
 *  recomputed from the CURRENT posed prims, which is what makes the rope
 *  ride the gait — step the chain, then copy node positions into the
 *  rope's persistent 'gut' droplets. Uses only the actor's already-posed
 *  prims; never re-poses. Runs regardless of bleedEnabled: a hanging gut
 *  is body state, not spray, and stepping spends no RNG. */
export function stepGutRopes(ctx: GameContext, dt: number): void {
  for (const a of ctx.world.actors) {
    let entry = ctx.vfx.gutRopes.get(a.id);
    if (!entry) continue;
    // Body down (falling or settled) → the rope tears free. It keeps its
    // verlet momentum, falls, settles, freezes (entrails.ts).
    // SPAWNS START INSIDE THE LEVEL (plan 3b), on a rope's first step (spillVerdict made it, no droplets yet): on a
    // sector level the rope moves to its wound point pulled back toward the body centre if a wall or a column is
    // between them, and its nodes take the body's floor as their last floor. Room levels: null centre, untouched.
    if (entry.droplets.length === 0) {
      const from = actorSpawnCentre(ctx, a);
      if (from) {
        const start = clampSpawnInside(ctx, from, entry.chain.nodes[0]!.pos, gutNodeRadius(ctx));
        const bodyFloor = ctx.world.level.ground.floorAt(from[0], from[2]);
        entry = { ...entry, chain: seatGutChain(entry.chain, start, Number.isFinite(bodyFloor) ? bodyFloor : undefined) };
        ctx.vfx.gutRopes.set(a.id, entry);
      }
    }
    if (entry.chain.attached && a.debug().phase !== 'standing') {
      entry = { ...entry, chain: detachGutChain(entry.chain) };
      ctx.vfx.gutRopes.set(a.id, entry);
    }
    if (entry.chain.attached) {
      const { anchor } = woundEmitAnchorAndNormal(a.posed().prims, entry.wound, a.pose().yaw, a.posed().split);
      // Sector levels: the pin stays inside the level too (a body hugging a wall), so every node's step starts
      // inside the map, where the sector walls can judge it. Room levels: the anchor itself.
      const from = actorSpawnCentre(ctx, a);
      const pin = from ? clampSpawnInside(ctx, from, anchor, gutNodeRadius(ctx)) : anchor;
      entry = { ...entry, chain: pinGutChain(entry.chain, pin) };
      ctx.vfx.gutRopes.set(a.id, entry);
    }
    // Sector levels (plan 3b): every node on the floor under it, and no node through a sector wall.
    const ground = debrisGround(ctx);
    entry = { ...entry, chain: ground ? stepGutChain(entry.chain, dt, ground, gutNodeRadius(ctx)) : stepGutChain(entry.chain, dt) };
    ctx.vfx.gutRopes.set(a.id, entry);

    // Keep the rope's droplets in the sim. They are created once and then
    // MOVED (Droplet.pos is mutable by contract; stepBlood skips 'gut'),
    // unless particle pressure evicted them (MAX_DROPLETS shift) — then
    // rebuild at the nodes' current positions.
    const nodes = entry.chain.nodes;
    const live = entry.droplets.length === nodes.length
      && entry.droplets[0] !== undefined
      && ctx.vfx.bloodSim.droplets.includes(entry.droplets[0]);
    if (!live) {
      const fresh: Droplet[] = nodes.map(n => ({
        pos: [...n.pos] as [number, number, number],
        vel: [0, 0, 0] as [number, number, number],
        age: 0, life: Infinity,
        size: ctx.vfx.woundTuning.gutSize,
        kind: 'gut',
        // The rope belongs to the wound that spilled it: reuse that wound's
        // stable stream id so the gut nodes are attributed like every other
        // emitter rather than falling through as untagged.
        stream: woundStreamId(ctx, entry!.wound),
      }));
      for (const d of fresh) ctx.vfx.bloodSim.droplets.push(d);
      entry = { ...entry, droplets: fresh };
      ctx.vfx.gutRopes.set(a.id, entry);
    } else {
      const invDt = dt > 1e-6 ? 1 / dt : 0;
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i]!;
        const d = entry.droplets[i]!;
        // Honest velocity — the goo stretch follows node motion, so a
        // swinging rope smears, a settled one doesn't.
        d.vel[0] = (n.pos[0] - n.prev[0]) * invDt;
        d.vel[1] = (n.pos[1] - n.prev[1]) * invDt;
        d.vel[2] = (n.pos[2] - n.prev[2]) * invDt;
        d.pos[0] = n.pos[0];
        d.pos[1] = n.pos[1];
        d.pos[2] = n.pos[2];
      }
    }
  }
}

export function registerBleed(ctx: GameContext, 
  a: ZombieActor, wound: Wound, kind: 'pellet' | 'slug' | 'stump',
  contact?: { point: Vec3; incoming: Vec3 },
): void {
  if (!ctx.vfx.bleedEnabled) return;
  // Fire and bone: a flyer has nothing to bleed.
  if (a.flies) return;
  // A small-calibre BULLET HOLE in cloth (damage.ts clothifyWound 'hole') is
  // a hole in a robe, not a wound: no trickle, no gout, no spill. Returned
  // BEFORE the bleed stream is touched, so it spends no bleedRng either.
  // (The cloth-fibre puff that replaces the gout lands with the first
  // small-calibre gun — nothing in the game stamps a 'hole' yet.)
  if (wound.cloth === 'hole') return;
  ctx.vfx.bleed.register(a.id, wound, kind, ctx.vfx.bleedClock);
  // IMPACT GOUT (blood-viscosity spec §a) — the dense one-tick pulse, at
  // the wound's own anchor so it leaves the body where the hole is. Fired
  // here rather than at each call site because both the impact path and
  // the sever path already funnel through this function, and two copies
  // would drift. Uses the SAME bleedRng, so setBleed(false) freezes gouts
  // and the trickle together and captures stay deterministic.
  const { anchor, normal } = woundEmitAnchorAndNormal(a.posed().prims, wound, a.pose().yaw, a.posed().split);
  // The gout sprays back along the incoming shot; spawnImpactGout negates
  // what it is handed, and the wound normal already points OUT of the
  // body, so pass the inward direction. The wound's stable stream id tags
  // the gout so it fuses with this wound's per-frame droplets and no
  // other emitter's.
  const streamId = woundStreamId(ctx, wound);
  // A character's heavier spray (MotionProfile.gore, gore-tuning.ts goutPack): undefined = the shared gout, bit-identical.
  // Sector levels (plan 3b): the gout starts inside the level (a limb through a wall bleeds on this side) and its
  // drops know the body's floor. Room levels: the anchor itself, no floor field.
  const seat = seatBloodSpawn(ctx, a, anchor);
  // BLOOD MIX (opt-in, ?bloodmix=1; game-blood-mix.ts): null with the switch off, and then every line below is the
  // shipped path. With a recipe, ITS spray layer decides this hit's gout (kind and amount, or none) instead of the
  // usual one, so the particle spray is not doubled; the wound's trickle, the cut's extra gouts and the gut spill
  // are untouched.
  const mix = bloodMixForHit(ctx.panels.bloodMix, kind);
  if (!mix) {
    spawnImpactGout(ctx.vfx.bloodSim, kind, seat.pos, [-normal[0], -normal[1], -normal[2]], rngStreams.bleed, streamId,
      goutPack(a.gore, kind), seat.floorY);
  } else {
    const gout = bloodMixGout(mix, k => goutPack(a.gore, k));
    if (gout) {
      spawnImpactGout(ctx.vfx.bloodSim, gout.kind, seat.pos, [-normal[0], -normal[1], -normal[2]], rngStreams.bleed, streamId,
        gout.pack, seat.floorY);
    }
  }
  // SUPPLEMENTARY entry splash (opt-in, ?impactsplash=1). Projectile hits
  // use the contact and incoming shot below; stumps use their outward
  // wound normal. The seed is
  // derived from the wound's stable stream id, NOT from bleedRng, so it
  // draws no random numbers and leaves the shipped gout/bleed stream
  // bit-identical.
  const shotgunShot = wound.shot?.weapon === 'shotgun' ? wound.shot.shotId : undefined;
  const repeatedPellet = shotgunShot !== undefined && ctx.vfx.lastSplashShot.get(a) === shotgunShot;
  // One splash per shotgun shot per body, for the crown and the mix alike (a volley is one burst, not nine).
  const splashOn = mix !== null || (ctx.panels.impactSplashEnabled && ctx.panels.impactSplashLayer !== null);
  if (splashOn && !repeatedPellet) {
    if (shotgunShot !== undefined) ctx.vfx.lastSplashShot.set(a, shotgunShot);
    // An immediate entry splash belongs to the projectile's actual surface
    // contact, not the wound's reconstructed/carved anchor. Send it back
    // toward the incoming shot and start just outside the contacted skin.
    // Stumps have no projectile contact and retain their wound-normal path.
    const splashDirection: Vec3 = contact
      ? [-contact.incoming[0], -contact.incoming[1], -contact.incoming[2]]
      : normal;
    const splashOrigin: Vec3 = contact
      ? [contact.point[0] + splashDirection[0] * 0.035,
         contact.point[1] + splashDirection[1] * 0.035,
         contact.point[2] + splashDirection[2] * 0.035]
      : anchor;
    const seed = (streamId * 2654435761) >>> 0;
    if (mix) {
      // The mix replaces the crown for this hit: the baked burst, the mist and the small droplets, falling to the
      // floor under the hit.
      emitBloodMixHit(ctx, mix, splashOrigin, splashDirection, seed, bloodMixFloorY(ctx, splashOrigin, seat.floorY));
    } else {
      ctx.panels.impactSplashLayer!.emit(splashOrigin, splashDirection, seed, { profile: impactSplashProfiles[kind] });
    }
  }
  // Gut-rope decision for this stamped wound — placed BELOW the
  // !bleedEnabled guard on purpose: the roll spends bleedRng, and the
  // invariant above (OFF mid-stream = ON-stream-paused) only holds if
  // nothing advances the stream while bleed is frozen. The capture twins
  // (stampWoundAt/explode) call spillVerdict directly instead.
  spillVerdict(ctx, a, wound);
}

/** FLESH OFF A GUN CRATER (MotionProfile.gore.chunks, gore-tuning.ts): wet meat bits torn off the hit and thrown back
 *  along the shot and out of the crater, through the flail's chunk path (onGoreDispatch -> spawnChunkPiece, tag
 *  'flesh': the live cap, the shrink and the eviction rules of flesh-bits.ts). Nothing for a character without it.
 *  Each actor has its own flesh stream (flesh-bits.ts fleshRand), salted apart from the flail's. */
const gunFleshStreams = new WeakMap<ZombieActor, () => number>();
export function throwGunFlesh(ctx: GameContext, a: ZombieActor, wound: Wound, kind: GunHitKind, incoming: Vec3): void {
  // The character's own opt-in, NOT the flail's global flesh switch (fleshBitsOn, off by default): a body that asks
  // for flesh off its gun craters always throws it.
  if (!a.gore?.chunks?.[kind] || (!ctx.boot.onGoreDispatch && !ctx.boot.meatGib)) return;
  let rand = gunFleshStreams.get(a);
  if (!rand) { rand = fleshRand(a.id * 2 + 1); gunFleshStreams.set(a, rand); }
  const count = chunkCount(a.gore, kind, rand);
  if (count <= 0) return;
  const { anchor, normal } = woundEmitAnchorAndNormal(a.posed().prims, wound, a.pose().yaw, a.posed().split);
  // The blow is the shot reflected off the skin: back toward the shooter and out of the crater.
  const back: Vec3 = [-incoming[0], -incoming[1], -incoming[2]];
  const pieces = fleshBits(anchor, back, normal, count, rand, a.gore.chunks[kind]!.scale);
  // TORN MEAT (game-meat-gib.ts): the same launches, thrown as sculpted ragged chunks; the SDF bits (round globules,
  // owner 2026-10-24) only until the mesh has loaded.
  const meat = ctx.boot.meatGib;
  if (meat?.ready()) {
    const from = actorSpawnCentre(ctx, a);
    for (const p of pieces) meat.throw(p.origin, p.vel, p.angVel, p.prims[0]?.radius ?? 0.04, from);
    return;
  }
  ctx.boot.onGoreDispatch?.(a, pieces);
}

/** FLESH OFF THE CHAINSAW (chainsaw/cut.ts SAW_FLESH): torn meat chunks off the open cut `wound` at the bar's contact
 *  `point`, thrown the way the chain runs and out of the skin (flesh-bits.ts fleshBits: the same cone, sizes and
 *  speeds as a crater's, at the saw's scale), into the saw's own pool (game-mesh-gibs 'saw-meat'). Mesh chunks only:
 *  until meat-chunks.glb has loaded the saw throws nothing (the SDF bits read as round blobs and cost a march each).
 *  Each actor has its own stream, salted apart from the flail's and the gun's. Returns the chunks thrown. */
const sawFleshStreams = new WeakMap<ZombieActor, () => number>();
export function throwSawFlesh(ctx: GameContext, a: ZombieActor, wound: Wound, point: Vec3, chain: Vec3): number {
  const meat = ctx.boot.meatGib;
  if (!meat?.ready()) return 0;
  let rand = sawFleshStreams.get(a);
  if (!rand) { rand = fleshRand((a.id * 2 + 1) ^ 0x5a770000); sawFleshStreams.set(a, rand); }
  const { normal } = woundEmitAnchorAndNormal(a.posed().prims, wound, a.pose().yaw, a.posed().split);
  const pieces = fleshBits(point, chain, normal, SAW_FLESH.count, rand, SAW_FLESH.scale);
  const from = actorSpawnCentre(ctx, a);
  let n = 0;
  for (const p of pieces) if (meat.throw(p.origin, p.vel, p.angVel, p.prims[0]?.radius ?? 0.016, from, 'saw-meat')) n++;
  return n;
}

/** CUT GORE (2026-10-04 look pass, "more excessive"): a cut bleeds as registerBleed does (the trickle and the gout at its
 *  midpoint) plus an extra impact gout at each of `CUT_EXTRA_GOUTS` stations along the slot, so a long gash spills along
 *  its length rather than from one point. Same bleedRng and the wound's own stream id, so setBleed(false) freezes them
 *  with the rest (nothing rolls when bleed is off). A crater, or a cut without its frame, is plain registerBleed. */
const CUT_EXTRA_GOUTS = [-0.55, 0.55] as const;
export function registerCutBleed(ctx: GameContext,
  a: ZombieActor, wound: Wound, kind: 'pellet' | 'slug',
  contact?: { point: Vec3; incoming: Vec3 },
): void {
  registerBleed(ctx, a, wound, kind, contact);
  if (!ctx.vfx.bleedEnabled || wound.shape !== 'cut' || !wound.cutDir) return;
  const posed = a.posed(), prims = posed.prims, yaw = a.pose().yaw;
  // The stations are laid out on the closed head's prims (where the slot is), then each goes out with the half it is on
  // (head-split.ts warpPoint; the identity on a closed head).
  const { anchor, normal } = woundEmitAnchorAndNormal(prims, wound, yaw);
  const along = woundDirToWorld(prims, wound, wound.cutDir, yaw);
  const streamId = woundStreamId(ctx, wound);
  for (const t of CUT_EXTRA_GOUTS) {
    const m = warpPoint(posed.split, [anchor[0] + along[0] * t * wound.radius, anchor[1] + along[1] * t * wound.radius, anchor[2] + along[2] * t * wound.radius]);
    const out = warpDir(posed.split, m.piece, normal);
    const seat = seatBloodSpawn(ctx, a, m.p);
    spawnImpactGout(ctx.vfx.bloodSim, kind, seat.pos, [-out[0], -out[1], -out[2]], rngStreams.bleed, streamId,
      undefined, seat.floorY);
  }
}
