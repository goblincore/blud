// src/lab/sdf-zombie/webgpu/actors/step.ts
//
// Enemy decisions, crowd separation, body simulation and occluder updates.

import type { GameContext } from '../game-context';
import { separate, type CrowdAgent } from '../../crowd';
import { woundWorldPos } from '../../damage';
import { rotateYaw } from '../../gait';
import { arbitrate, type RingClaimant } from '../../melee-ring';
import type { EncounterAgent } from '../encounter-director';
import { demoAsyncGate } from '../game-demo-record';
import { shellAmpOf } from '../game-hit-trace';
import { PLAYER } from '../game-player';
import { TEMPERAMENT_SPOTS, temperamentOf } from '../../soldier-temperament';
import { headShape } from '../game-zombie-face';
import { kitPoseSkippable, lodStepDts } from '../game-zone-cull';
import { simTimeMs } from '../sim-clock';
import { waitingArrivals } from '../game-monster-teleports';

/** Separation radius for any body in the melee ring — attacking, closing,
 *  recovering or waiting.
 *
 *  IT IS DERIVED, NOT PICKED. Two circles of radius r settle 2r apart, and
 *  an arm reaches ~0.6 m, so clearing two facing arms needs 2r > 1.2, i.e.
 *  r > 0.6. The first value here was 0.55 — 1.10 m apart, which does NOT
 *  clear 1.2 m of arms — specified from "wider than 0.35" rather than from
 *  the arm reach the 90-degree ring spacing was computed from. A 12 s hand
 *  probe caught it: minHandGap still went to -0.06 m with only ONE body at
 *  melee radius, because the pair clipping was two WAITERS, not two
 *  attackers.
 *
 *  RAISED AGAIN 0.70 -> 0.80 when origin/main's arm work landed (elbow
 *  flexion constraints, the removed wound-clutch reach, constrainRigBends):
 *  those move where an arm sits, and the measured room-4 gap went 0.435 ->
 *  0.210 -> -0.031 across two merges without this file changing at all. The
 *  ceiling is meleeRadius (1.25) minus the player's 0.32 anchor = 0.93, so
 *  there is room for one more bump before the melee radius has to move too;
 *  the gate is what tells us. */
const ENGAGED_RADIUS = 0.80;
/** A flyer's: small enough that separation lets it reach the player it is charging (flyer-brain.ts player.radius). */
const FLYER_CROWD_RADIUS = 0.3;

export function stepActors(ctx: GameContext, dt: number): void {
  if (!ctx.demo.wanderFrozen) {
    ctx.render.frozenHullBuilt = false;
    // --- brain input + crowd separation, BEFORE the actors step ----------
    // Order matters: separating first means this frame's step() and its
    // view.update() render the corrected positions, so a resolved overlap
    // is never a frame late on screen.
    const pRoom = ctx.world.encounterNav.roomAt(ctx.player.player.pos);
    // Sector levels also carry the player's feet (BrainPlayer.y): sight there is floor-relative.
    const look = ctx.player.player.yaw;
    const seenBy = { facing: Math.atan2(Math.sin(look), -Math.cos(look)), busy: Number.isFinite(ctx.weapon.reloadAge) };
    const pInfo = pRoom > 0
      ? ctx.world.level.def?.sectors
        ? { x: ctx.player.player.pos[0], z: ctx.player.player.pos[2], room: pRoom, y: ctx.player.player.pos[1], ...seenBy }
        : { x: ctx.player.player.pos[0], z: ctx.player.player.pos[2], room: pRoom, ...seenBy }
      : null;
    // The snapshot build is INSIDE the phase on purpose: it calls pose()
    // per actor and is part of what the director costs per frame.
    const encounterTiming = ctx.telemetry.telemetry.begin();
    const waiting = waitingArrivals(ctx);
    const snapshots: EncounterAgent[] = ctx.world.actors.map(a=>({id:a.id,pos:a.pose().pos,yaw:a.pose().yaw,room:a.room,
      home:ctx.world.encounterHomes.get(a.id)??a.pose().pos,soldier:a.kind==='soldier',ranged:a.kind==='soldier'&& !a.meleeCapable(),
      ...(a.agile?{spots:TEMPERAMENT_SPOTS[temperamentOf(a.id)]}:{}),...a.announced,
      hurt:a.sinceImpact()<=0,hearsThroughWalls:waiting.has(a.id),disabled:!!a.motionFrame()?.collapsed}));
    const orders=ctx.world.encounter.update(snapshots,pInfo,ctx.weapon.shotAlert,dt);
    ctx.weapon.shotAlert = false;
    for (const a of ctx.world.actors) a.setEncounterOrder(orders.get(a.id)!);
    ctx.telemetry.telemetry.end('encounter', encounterTiming);
    ctx.telemetry.telemetry.lap('region', 'tick:ai-separation');

    // --- melee ring: who may swing this frame ---------------------------
    // Claimants are the alert bodies that are actually in the encounter; an
    // idle wanderer must not take a token it cannot use and starve a body
    // that is closing. Runs BEFORE the actors step, so a body's brain sees
    // this frame's verdict rather than last frame's.
    if (pInfo) {
      const claimants: RingClaimant[] = ctx.world.actors
        // meleeCapable FIRST: the ring is the zombie's mechanism, and a
        // soldier in 'advance'/'standoff' satisfies the alert+non-idle test
        // while having no swing to throw. Submitting him would make him
        // compete for a token AND be spaced at melee radius against the
        // zombies, distorting their positioning.
        .filter(a => a.meleeCapable() && orders.get(a.id)?.visible && !a.motionFrame()?.collapsed
          && a.mind().debug().alert && a.mind().debug().state !== 'idle')
        .map(a => {
          const p = a.pose().pos;
          return {
            id: a.id, x: p[0], z: p[2],
            committed: a.committed(),
            incumbent: a.debug().hasToken,
          };
        });
      const verdict = arbitrate({ x: pInfo.x, z: pInfo.z }, claimants);
      for (const a of ctx.world.actors) {
        a.setRingInput(verdict.holders.has(a.id), verdict.drift.get(a.id) ?? 0);
      }
    } else {
      for (const a of ctx.world.actors) a.setRingInput(false, 0);
    }

    const agents: CrowdAgent[] = ctx.world.actors.map(a => {
      const p = a.pose().pos;
      // Overhead, he crowds nobody.
      if (a.offFloor?.()) return { x: p[0], z: p[2], r: -9, mobile: false };
      return {
        x: p[0], z: p[2],
        r: ctx.world.level.keyAt(p[0],p[2]).startsWith('tunnel') ? .34 : a.flies ? FLYER_CROWD_RADIUS : a.engagedForCrowd() ? ENGAGED_RADIUS : .45,
        mobile: !a.motionFrame()?.collapsed,
      };
    });
    // The player is an ANCHOR: zombies slide off him rather than shove him.
    // His own capsule already resolves against the per-frame zombie boxes
    // above (stepPlayer), which is the other half of the same contact.
    agents.push({ x: ctx.player.player.pos[0], z: ctx.player.player.pos[2], r: PLAYER.radius, mobile: false });
    const push = separate(agents);
    ctx.world.actors.forEach((a, i) => a.nudge(push[i]![0], push[i]![1]));

    const bodyTiming = ctx.telemetry.telemetry.begin();
    ctx.world.soldierCorpses?.update(ctx.world.actors,dt,demoAsyncGate(ctx));
    // The visual set includes the previous march set plus a padded cone.
    // It predicts the next draw, but the draw makes the final decision and
    // catches up any newly visible actor before its crowd atlas is consumed.
    // Per-body proxies and the deferred router can draw independently.
    const sector = !!ctx.world.sightOccluder;
    const room = !ctx.world.level.def?.sectors && !ctx.boot.deferredApi;
    // UPDATE LOD (sector levels, game-zone-cull.ts / actor-lod.ts): a body the player cannot see and that is not
    // engaged steps at a quarter rate with its time accumulated (alert, far) or not at all (idle); everything else,
    // and every body with ?cull=0 or on a room level, steps with `dt` as before.
    const lodDt = lodStepDts(ctx, dt, orders);
    // A thrown corpse hits the bodies round it (corpse-contact.ts): each body's shape as the frame starts.
    const bodies = ctx.world.actors.flatMap(a => a.bodyObstacles?.() ?? []);
    for (const a of ctx.world.actors) a.setBodyObstacles?.(bodies);
    for (const a of ctx.world.actors) {
      const adt = lodDt.get(a) ?? dt;
      if (adt <= 0) continue;
      if (sector || room) {
        // An open skull's rendered split is also queried by projectile hits.
        const eager = !a.crowd || ctx.render.drawnVisual.has(a)
          || (room && (!ctx.render.actorCullEnabled || !!a.posed().split || !!a.view.splitDrawn));
        a.setViewSync(eager, false);
      }
      a.step(adt);
    }
    // A thrown corpse knocks the standing body it struck (game-actor.ts BODY_KNOCK).
    for (const a of ctx.world.actors) for (const h of a.takeBodyHits?.() ?? [])
      ctx.world.actors.find(b => b.id === h.id)?.bodyKnock?.(h.dir, h.speed);
    // 'body-step' CLOSES HERE, before the kit pose below, because that is
    // the boundary main's telemetry numbers were taken with. Widening a
    // counter to cover more work without saying so makes every recorded
    // figure incomparable to every new one, which is worse than the counter
    // being slightly narrow than it ought to be.
    ctx.telemetry.telemetry.end('body-step', bodyTiming);
    ctx.telemetry.telemetry.lap('region', 'tick:burn-kit-viewtime');
    // BURNING BODIES: step AFTER the bodies, so the draw reads this frame's
    // uniforms. An empty registry is one size check.
    ctx.vfx.burning.step(dt);
    // POLYGON HALVES RIDE THE RIG. Armour from per-bone frames, the gun from
    // the motion frame's gun pose; collapse and gib release the gun while the
    // kit keeps following the fallen rig. One call, because character-view
    // owns all three — this is the block held soldier task 7 was going to
    // hand-port out of lab-main for a fourth time.
    //
    // A no-op for the zombie: it has neither kit nor prop, and pose() returns
    // immediately when both are absent.
    // Kit armour and the held prop ride the same rig and draw as polygons,
    // so they hold with the flesh for the same reason the skeleton meshes
    // do (see meshHold in the draw). Motion and the rig still advance —
    // only the VISUAL pose is held, so gameplay is untouched.
    if (!(ctx.render.sdfLayer.halfRate && ctx.render.sdfLayer.willHold)) {
      const march = new Set(ctx.render.visibleActors);
      const drawnOnly = ctx.render.captureView ? new Set(ctx.render.drawnActors) : null;
      for (const a of ctx.world.actors) {
        if (!a.character) continue;
        const p = a.pose();
        // THE DISARM (the warbull's launcher plate shot off, profile
        // armor.disarmPlate): the launcher tears off his arm and falls,
        // flung out to his right. With the prop released, onFire refuses to
        // shoot, so the ranged mode is over for good.
        if (a.disarmed() && a.character.prop && !a.character.prop.released) {
          a.character.releaseProp(rotateYaw([-1.4, 1.6, 0.5], p.yaw), a.id);
          ctx.telemetry.telemetry.event('disarm', { actor: a.id });
        }
        // Its kit and prop are hidden this frame (out of the visual and march sets): nothing reads their pose.
        // (A capture camera's own sets show a kit too: then it is posed for the draw.)
        if (kitPoseSkippable(ctx, a, march) && (!drawnOnly || !(ctx.render.drawnVisual.has(a) || drawnOnly.has(a)))) continue;
        a.character.pose(a.body, a.boundRig(), p.yaw, a.sinceFire(), a.motionFrame(), dt, a.id, a.posed(), a.barrelSpin(), a.armorView(), a.statusLights(), a.arcDrive?.() ?? null);
      }
    }
    // The actor animation phase: wall-clock in play, the SIM CLOCK while a
    // demo is held. `simClockMs` is milliseconds, so the expression below is
    // the same NUMBER normal play computes — the hold changes the SOURCE,
    // not the scale, and is therefore invisible when it is off. Without this
    // the rig jiggle would differ between two runs of one recording and the
    // frame hash could never match. Pixel-only: nothing here feeds the sim.
    const now = ctx.demo.hold ? simTimeMs() / 1000 : performance.now() / 1000;
    for (const a of ctx.world.actors) {
      // Visual-actor cull: view time and head shape are PER-ACTOR VISUAL
      // state — skipped for bodies that cannot be on screen. Both writes
      // are absolute-time uniform stores (no dt integration), so an actor
      // leaving and re-entering the set just picks the current time up.
      if (!ctx.render.drawnVisual.has(a)) continue;
      a.view.setTime(now);
      // Face projection tracks the posed skull through the gait jiggle — and
      // the RUPTURE's displaced head while a doomed body is coming apart, so
      // the face does not stay pinned to the clean pose as the head rotates
      // (task 4).
      const skull = headShape(a.drawnBody());
      if (skull) a.view.setHeadShape(skull.centre, skull.axes);
    }
    ctx.telemetry.telemetry.lap('region', 'tick:occluder-hull');
    // The visual set's actors, in actor order, as ONE array reused by both
    // hull updates and the wound-exclusion flatMap (visual-actor-cull task
    // 2). With the cull off the set is every actor, so this is the old
    // `ctx.world.actors` list exactly (order included).
    const hullActors = ctx.world.actors.filter(a => ctx.render.drawnVisual.has(a));
    // Wound exclusion, same contract as the lab's woundSpheres: hull
    // endpoint spheres must not sit inside carve zones, or they render as
    // pale discs inside craters. The carve sphere is centred ON the anchor
    // (depth-slab-clipped in the shader), so the full-radius sphere here is
    // a superset — it can only over-exclude (a slightly looser hull), never
    // expose. The game never passed this before 2026-08-27 because its
    // craters were tangent (the pale-wound defect) and never reached the
    // hull; real craters exposed it within one capture.
    if (ctx.render.sdfLayer.shellEnabled) {
      // Same VISUAL bodies the occluder hull is built from, one line below
      // — this is what makes the hull "posed" at no extra cost. (Visual-
      // actor cull: an off-screen body's hull instances cannot be seen;
      // its exclusion spheres only ever touched its own hull.)
      ctx.world.outerHull.update(hullActors.map(a => a.posed()), { shellAmp: shellAmpOf(ctx) });
    }
    ctx.render.occluderHull.update(
      hullActors.map(a => a.posed()),
      ctx.render.hullExclusionsEnabled
        ? hullActors.flatMap(a => {
          const prims = a.posed().prims;
          const yaw = a.pose().yaw;
          return a.visualWounds().map(w => ({ centre: woundWorldPos(prims, w, yaw), radius: w.radius }));
        })
        : [],
      // The pre-pass ships disabled and nothing consumes the occluder
      // instances; skip their rebuild while it is off (perf r2 task 4).
      // setOccluder(true) resumes the rebuild on the next frame, so the
      // A/B seam still works.
      //
      // The shadow twin holds on a half-rate hold frame — the same condition
      // as the visual-pose hold above: the flesh on screen is the PREVIOUS
      // pose reprojected, so a current-pose shadow hull would lead the body
      // by one sub-frame (the shadow-detaches-during-animation report).
      { occluder: ctx.render.sdfLayer.occluderEnabled, shadow: !(ctx.render.sdfLayer.halfRate && ctx.render.sdfLayer.willHold) },
    );
  } else if (!ctx.render.frozenHullBuilt) {
    // FROZEN-FROM-BOOT HULL BUILD (closeup task 1, 2026-09-04). A body
    // frozen via ?frozen=1 never runs the branch above, so the outer hull
    // never builds, the shell entry/exit targets stay cleared to zero, and
    // shellFetch reads shellOut = 0 — which the march treats as "no hull
    // covers this pixel" is FALSE, it reads it as shellOut <= 0 and
    // DISCARDS EVERY FRAGMENT: the entire march layer is invisible while
    // everything else (CPU field, predictor, polygonal world) works. The
    // freeze() SEAM never hit this because it freezes after frames have
    // run. Nothing can move once frozen, so both hulls build exactly once;
    // unfreezing clears the flag and the normal per-frame path resumes.
    // (Visual-actor cull: this block does NOT filter by the visual set —
    // deliberately, a diagnosed exception to the plan's “both hull
    // blocks”. The frozen build runs ONCE, at the spawn view, and the hull
    // then persists for the whole frozen session while the capture
    // teleports the camera wherever it stages (march-hash's stageCloseUp).
    // A build filtered by the spawn-view set drops staged bodies' shell
    // instances — shell on, shellOut 0 discards their fragments — so the
    // “cull” would corrupt the one-shot build instead of saving anything:
    // there is no per-frame cost here to save. Safety bias: keep all.)
    if (ctx.render.sdfLayer.shellEnabled) {
      ctx.world.outerHull.update(ctx.world.actors.map(a => a.posed()), { shellAmp: shellAmpOf(ctx) });
    }
    ctx.render.occluderHull.update(
      ctx.world.actors.map(a => a.posed()),
      ctx.render.hullExclusionsEnabled
        ? ctx.world.actors.flatMap(a => {
          const prims = a.posed().prims;
          const yaw = a.pose().yaw;
          return a.visualWounds().map(w => ({ centre: woundWorldPos(prims, w, yaw), radius: w.radius }));
        })
        : [],
      { occluder: ctx.render.sdfLayer.occluderEnabled },
    );
    ctx.render.frozenHullBuilt = true;
  }
}
