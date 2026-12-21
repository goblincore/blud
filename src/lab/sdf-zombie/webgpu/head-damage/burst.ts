// src/lab/sdf-zombie/webgpu/head-damage/burst.ts
//
// Classify projectile head hits, deduplicate pellets and apply burst deformation, wounds and debris.

import type { GameContext } from '../game-context';
import type { ZombieActor } from '../game-actor';
import type { Vec3 } from '../../types';
import type { GorePiece } from '../../head-pop';
import type { ShotProvenance, Wound } from '../../damage';
import { sdBody } from '../../validate';
import { burstHit, type HeadEvent, type SkullRegion } from '../../head-damage';
import { BURST_DEFORM, addDent, kickBurst, rotate } from '../../head-deform';
import { brainLaunch, brainLumps, brainPiece, skullShards } from '../../head-crown';
import { BURST, burstPlan, burstTuning, classifyBurst, hsOf, onHeadPrim } from '../../head-burst';
import { COLLAPSE_TUNING } from '../../collapse';
import { traceRaySurface } from '../flail-strike';
import { headAlive } from '../flame-anchors';
import { actorSpawnCentre } from '../game-hit-trace';
import type { HeadDamageDeps } from './contract';
import { add, sub, scale } from '../../vec';
import { conj, unit, normalAt } from './geometry';
import type { HeadActors } from './actors';
import type { Craters } from './craters';
import { snapEye } from './eyes';
import { attachFlaps } from './flaps';

export function createBurstHit(ctx: GameContext, deps: HeadDamageDeps, actors: HeadActors, craters: Craters) {
  return function burst(a: ZombieActor, point: Vec3, dir: Vec3, shot?: ShotProvenance, kind: 'pellet' | 'slug' = 'slug'): boolean {
    if (!burstTuning.on || (kind !== 'slug' && !burstTuning.anyWeapon) || a.characterName() !== 'zombie') return false;
    if (deps.splitOpen?.(a)) return false;
    const posed = a.posed();
    if (!headAlive(posed) || !onHeadPrim(posed.prims, point)) return false;
    // The UN-deformed head frame (see hit()): mid-wobble headShape reads the squashed head.
    const frame = actors.currentFrame(a, posed);
    if (!frame) return false;
    const hsHit = hsOf(frame, point);
    if (Math.hypot(hsHit[0], hsHit[1], hsHit[2]) > BURST.maxHs) return false;   // a neck or shoulder hit
    const yaw = a.pose().yaw;
    const field = (q: Vec3) => sdBody(q, posed);
    const h = actors.headOf(a);
    // One burst per shot: the rest of a pellet volley that lands on this head is swallowed (no ordinary craters either:
    // they would pock the fresh opening).
    const shotId = shot && 'shotId' in shot ? shot.shotId : undefined;
    if (shotId !== undefined) {
      if (h.lastShot === shotId) return true;
      h.lastShot = shotId;
    }
    const v = classifyBurst({ point, dir }, frame);
    // A centred slug OPENS the head (exit crater, heavy debris, splay) either way; it only KILLS while burstTuning.lethal
    // is on. Off (for now, owner 2026-10-03): the head splits open and the zombie lives.
    const opened = v.kind === 'lethal' || burstTuning.alwaysSplit;
    const kills = opened && burstTuning.lethal;
    // THE OPENING FOLLOWS THE HEAD, NOT THE GRAZE. The slug leaves the muzzle ~10 cm low and right of the crosshair, so a
    // head shot's real line skims the jaw (an unaided capture blew out the jaw and left the skull shut). A split therefore
    // opens along the line through the head's CENTRE parallel to the shot: its entry is where that line meets the face, its
    // exit the far side. The verdict's offset still says how centred the real shot was (debug), but the shape is centred.
    let entryPt = point, hsB = hsHit, vc = v;
    if (opened) {
      const along = unit(dir);
      const front = traceRaySurface(field, sub(frame.centre, scale(along, 0.3)), along, 0.6);
      if (front) { entryPt = front; hsB = hsOf(frame, front); vc = classifyBurst({ point: front, dir }, frame); }
    }
    const plan = burstPlan(vc, h.rand);
    const r = burstHit(h.model, { hs: hsB, lethal: kills, step: burstTuning.repeatStep });
    h.model = r.state;
    h.burst = { kind: v.kind, outcome: kills ? 'lethal' : opened ? 'split' : 'glancing', offset: v.offset, severity: vc.severity, shards: plan.shards, flaps: plan.flaps };
    // Visible in the browser console while the effect is being tuned (owner: "I can't trigger it").
    if (import.meta.env.DEV) console.info(`[head-burst] actor ${a.id} ${kind}: ${h.burst.outcome} (line ${v.offset.toFixed(2)} head radii off centre)`);

    // Deform: the jelly rupture's spring, plus a lasting dent on the entry side. (No plain wobble kick: the burst's own
    // spring is the jelly, and the two would fight along the shot axis.)
    const dirLocal = rotate(conj(frame.quat), dir);
    h.deform = kickBurst(h.deform, vc.axisLocal, vc.severity, burstTuning.swell, opened ? burstTuning.splay : 0);
    h.deform = addDent(h.deform, dirLocal, BURST_DEFORM.cave * (0.5 + 0.5 * vc.severity), frame.axes);

    const { crater } = craters.forHit(h, frame, posed, yaw, field);
    let region: SkullRegion = 'crown';
    let forceCollapse = false;
    for (const ev of r.events as HeadEvent[]) {
      if (ev.kind === 'eye-snap') snapEye(deps, a, h, ev.side, dir);
      else if (ev.kind === 'burst') region = ev.region;
      else if (ev.kind === 'kill') forceCollapse = true;
    }

    // Craters: the entry (this region's own, carved to the skull), and on a lethal burst the larger exit crater.
    const entryR = (opened ? BURST.entryR.lethal : BURST.entryR.glancing * (0.7 + 0.3 * vc.severity)) * burstTuning.craterScale;
    const entry = crater(region, entryPt, entryR);
    const wounds: Wound[] = [entry];
    let exitPt = entryPt;
    let exit: Wound | null = null;
    if (opened) {
      exitPt = craters.surfaceToward(field, add(vc.exit, scale(dir, 0.12)), frame);
      exit = crater('burst-exit', exitPt, BURST.exitR * burstTuning.craterScale, region);
      wounds.push(exit);
    }
    for (const w of wounds) w.shot = shot?.weapon === 'slug' ? shot : { weapon: 'slug' };

    const credit = wounds.reduce((m, w) => m + w.radius, 0) * COLLAPSE_TUNING.meterRadiusWeight;
    a.blast({
      wounds, meterCredit: credit, reaction: 'blast', forceCollapse,
      impulse: { at: point, vel: scale(dir, BURST.shove) },
    });

    // Debris from the exit side on a lethal burst, from the entry on a glancing one.
    const base = opened ? exitPt : entryPt;
    const outN = normalAt(field, base);
    const shardDir = opened ? dir : unit(add(outN, scale(dir, 0.3)));
    const pieces: GorePiece[] = [...skullShards(base, shardDir, plan.shards, h.rand), ...brainLumps(base, dir, h.rand).slice(0, plan.lumps)];
    if (kills) {
      const l = brainLaunch(base, dir, h.rand);
      const thrown = deps.brain?.throw(l.pos, l.vel, l.angVel, actorSpawnCentre(ctx, a)) ?? false;
      if (!thrown) pieces.push(brainPiece(base, dir, h.rand));
    }
    deps.gore(a, pieces);
    actors.throwFlesh(a, base, dir, outN, { meterCredit: 0, shove: 0, side: 'H' });

    // Blood: the entry gout the ordinary slug path would have made, the exit gout, and the burst along the shot.
    deps.bleed(a, entry, entryPt, dir, 'slug');
    if (exit) deps.bleed(a, exit, exitPt, dir, 'slug');
    deps.burst(a, base, dir);

    // The torn scalp flaps hinge round the larger opening.
    attachFlaps(deps, a, h, posed, yaw, field, base, outN, opened ? BURST.exitR * burstTuning.craterScale : entryR, plan.flapAngles, dir);
    return true;
  };
}
