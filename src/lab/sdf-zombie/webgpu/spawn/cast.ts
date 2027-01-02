// src/lab/sdf-zombie/webgpu/spawn/cast.ts
//
// Populate the level from its spawn list and rebuild the cast after releasing old actors and shared resources.

import type { SectorGround } from '../sector-ground';
import { stressSpawns } from '../stress-spawns';
import type { GameContext } from '../game-context';
import { woundWorldPos } from '../../damage';
import { shellAmpOf } from '../game-hit-trace';
import { clearSawSlices } from '../game-chunk-pieces';
import { clearMeshGibs } from '../game-mesh-gibs';
import { releaseSkeletonActor } from '../game-skeleton-actors';
import { headShape } from '../game-zombie-face';
import { maulerBody, maulerStudio, crowdCount, crowdPositions, patrolLooks, patrolSlots } from '../dream-crowd-stage';
import { huskAppearance } from '../dream-husk';
import { chaingunnerFace, characterEntry } from '../../character-registry';
import { soldierCapturePose, soldierEquipment, soldierStudio, soldierStudioFace, soldierStudioBody } from '../dream-soldier';
import { spawnEnemy } from './enemy';
import { crowdCapacities, crowdSizeOn } from '../crowd-capacity';
import { liveMeshOptions } from '../live-mesh-switch';

export function spawnAll(ctx: GameContext, errs: string[]): void {
  // Development staging in the Ring. ?room=1 faces the subject.
  const stage = import.meta.env?.DEV ? new URLSearchParams(location.search) : undefined;
  const gunner = chaingunnerFace(stage?.get('gunnerFace'));
  const solo = !!gunner || stage?.get('dreamSolo') === '1';
  const count = crowdCount(stage);
  const mauler = maulerStudio(stage) && !ctx.world.level.def?.arena;
  const studio = soldierStudio(stage) && !ctx.world.level.def?.arena;
  const patrol = patrolLooks(stage, ctx.world.level.id);
  if (patrol || count || solo || stage?.get('dreamPair') === '1') {
    const room = ctx.world.level.rooms.find(r => r.id === 1);
    if (room && !ctx.world.level.def?.sectors) {
      // Offset the orbit so the east camera clears the low crate.
      const x = (room.minX + room.maxX) / 2 + (mauler ? .68 : 0);
      // Leave space for the two rear cameras in the creature studio.
      const z = (room.minZ + room.maxZ) / 2 - (mauler ? .2 : 2.45);
      if (gunner || mauler) {
        const name = gunner ? 'chaingunner' : maulerBody(stage?.get('dreamLook'), stage?.get('spawn'));
        const appearance = name === 'mauler-iron' ? huskAppearance(characterEntry(name).src, stage) : undefined;
        // Leave a full orbit around both shoulders during the swipe loop.
        const stageZ = mauler && stage?.get('dreamRake') === '1' ? (room.minZ + room.maxZ)/2 : z;
        const actor = spawnEnemy(ctx, name, room, [x, 0, stageZ], errs, appearance);
        ctx.world.actors.push(actor);
        if ((mauler || stage?.has('frozen')) && actor.character) {
          // Settle the heavy carry. Keep the Mauler's elbows in the authored
          // pose. Frozen scenes skip the tick that would position the kit.
          if (gunner) {
            actor.step(1 / 60, 'settle');
            const skull = headShape(actor.drawnBody());
            if (skull) actor.view.setHeadShape(skull.centre, skull.axes);
          }
          actor.character.onEquipmentLoaded = () => {
            actor.character?.pose(actor.body, actor.boundRig(),
              actor.pose().yaw, actor.sinceFire(), actor.motionFrame(), 0, actor.id, actor.posed());
          };
        }
        return;
      }
      const positions = count ? crowdPositions(count, x, (room.minZ + room.maxZ) / 2)
        : (solo ? [0] : [-0.46, 0.46]).map((offset): [number, number, number] => [x + offset, 0, z]);
      const slots = patrol ? patrolSlots : positions.map(pos => ({ room: room.id, pos }));
      for (const [i, { room: home, pos }] of slots.entries()) {
        const soldier = patrol ? i < patrol.length : studio;
        const look = patrol?.[i] ?? stage?.get('dreamLook');
        const spawnRoom = ctx.world.level.rooms.find(r => r.id === home)!;
        const actor = spawnEnemy(ctx, soldier ? 'soldier' : 'zombie', spawnRoom, [...pos], errs,
          soldier ? {
            bodySource: soldierStudioBody(characterEntry('soldier').src),
            face: soldierStudioFace(characterEntry('soldier').src),
            equipment: soldierEquipment(look, stage?.get('dreamKit')),
          } : undefined);
        ctx.world.actors.push(actor);
        if (patrol) continue; // Start in live gameplay with the kit equipped.
        if (soldier) {
          const pose = soldierCapturePose(actor.rigJoints());
          actor.boundRig().rig.points.forEach((p, i) => {
            p.pos = pose[i]!;
            p.prev = [...p.pos];
          });
          actor.reposeHead();
          const skull = headShape(actor.drawnBody());
          if (skull) actor.view.setHeadShape(skull.centre, skull.axes);
          continue;
        }
        // Frozen previews skip simulation, leaving the arms in the bind pose.
        // Solve the usual starting reach once before capturing the shoulders.
        if (count || (solo && stage?.get('dreamManual') === '1' && stage.get('room') === '1'
          && !stage.has('dreamLook') && !stage.has('dreamRelightData') && !stage.has('dreamStudio')
          && stage.get('dreamRoom') !== '1' && stage.get('dreamPose') !== 'rest')) {
          actor.step(1 / 60, 'settle');
          // The frozen frame also skips the usual face projection update.
          const skull = headShape(actor.drawnBody());
          if (skull) actor.view.setHeadShape(skull.centre, skull.axes);
        }
      }
      return;
    }
  }
  // ?spawn=<character> (playtest): every ZOMBIE slot spawns that registry
  // character instead, e.g. ?spawn=cultist, ?spawn=warbull. Soldier,
  // cultist, juggernaut and warbull slots keep their kind (level-def
  // SpawnKind).
  const list = ctx.world.level.spawnList();
  ctx.world.spawnActors?.clear();
  const castName = (kind: string) => (kind === 'zombie' ? ctx.boot.spawnOverride ?? 'zombie' : kind);
  // Only the first cast of a boot counts: a rebuilt cast is the same cast, and these types already exist.
  if (!ctx.crowd.capacities && ctx.world.level.def && !ctx.world.level.def.arena && crowdSizeOn(location.search))
    ctx.crowd.capacities = crowdCapacities(list.map(s => ({ name: castName(s.kind), roomId: s.room.id })), liveMeshOptions(location.search) ? 1 : 0);
  for (const s of list) {
    const name = castName(s.kind);
    const actor = spawnEnemy(ctx, name, s.room, s.pos, errs, undefined, s);
    ctx.world.actors.push(actor);
    ctx.world.spawnActors?.set(s.id, actor);
  }
  // ?stress=N (sector levels): N more of the level's own kinds near its spawns, for culling at scale (stress-spawns.ts).
  const stress = Number(new URLSearchParams(location.search).get('stress') ?? 0);
  const map = ctx.world.level.def?.sectors;
  if (stress > 0 && map) {
    const ground = ctx.world.level.ground as SectorGround;
    const sources = list.map(s => ({ kind: s.kind === 'zombie' ? ctx.boot.spawnOverride ?? 'zombie' : s.kind, pos: s.pos }));
    const extra = stressSpawns(sources, stress, (x, z, y) => {
      const f = ground.floorUnder(x, z, 0.45);
      return Number.isFinite(f) && Math.abs(f - y) < 0.3 && ground.sectorAt(x, z) >= 0 ? f : null;
    }, 1);
    for (const e of extra) {
      const room = list[e.from]!.room;
      ctx.world.actors.push(spawnEnemy(ctx, e.kind, room, e.pos, errs));
    }
    console.info(`[stress] ${extra.length} extra enemies (asked ${stress}); cast ${ctx.world.actors.length}`);
  }
}

/** The wound panel's boneRatio lever (applyWoundTuning calls this). Bones
 *  are derived at BUILD time and packed into the prim data texture — there
 *  is no live repack — so the only honest way to apply a new ratio is to
 *  rebuild the cast through the same spawn path as boot. Wound state on
 *  the old bodies dies with them (the slider's tooltip says so). Ids
 *  continue from nextId, so capture scripts re-query rather than assume.
 *  Both hulls re-arm immediately: the frame-loop hull update is gated on
 *  !wanderFrozen, and a FROZEN bench leg calling setWoundTuning must not
 *  march through a stale hull. */
export function rebuildCast(ctx: GameContext): void {
  // Head damage state (and any dangling eye's piece) belongs to the old cast; so do its brain mesh gibs.
  ctx.weapon.headDamage?.reset();
  ctx.weapon.headSplit?.reset();
  ctx.weapon.headShot?.reset();
  clearMeshGibs(ctx);
  clearSawSlices(ctx);
  ctx.gibs.kitRemains.clear();
  ctx.boot.kitEye?.clear();
  ctx.boot.kitPrewarm?.clear();
  ctx.world.soldierCorpses?.dispose();
  ctx.world.encounter.clear(); ctx.world.encounterHomes.clear();
  // DRAIN IN-FLIGHT RUPTURES FIRST. Their actors are about to be disposed and
  // their queued impulses reference chunks from the pool that is also being
  // rebuilt; a window that survived the reset would gib a stale actor or
  // launch a stale id on the next tick.
  for (const q of ctx.gibs.pendingGibs) q.actor.endTear();
  ctx.gibs.pendingGibs.length = 0;
  ctx.gibs.pendingGibImpulses.length = 0;
  // The old source views are disposed below; refill from the rebuilt cast.
  ctx.crowd.sourceView.clear();
  ctx.crowd.volumeBound.clear();
  for (const a of ctx.world.actors) {
    releaseSkeletonActor(ctx, a);
    ctx.boot.handle.scene.remove(a.view.object);
    ctx.boot.handle.scene.remove(a.view.coneObject);
    if (a.view.depthPreObject) ctx.boot.handle.scene.remove(a.view.depthPreObject);
    if (a.view.refineObject) ctx.boot.handle.scene.remove(a.view.refineObject);
    if (a.character) a.character.dispose();
    else a.view.dispose();
  }
  // No mesh may retain a geometry while the shared cache frees it. Clear
  // actor slots first, then dispose reusable cached geometries; the next
  // frame repopulates both from the rebuilt cast.
  ctx.render.segMeshRenderer?.clear();
  ctx.render.segMeshCache?.dispose();
  ctx.world.actors.length = 0;
  const errs: string[] = [];
  spawnAll(ctx, errs);
  if (errs.length > 0) {
    console.error('[sdf-game] rebuilt body errors:', errs.join(' | '));
  }
  // Match the refreshHull seam even when the frame loop is frozen.
  ctx.render.occluderHull.update(
    ctx.world.actors.map(a => a.posed()),
    ctx.render.hullExclusionsEnabled
      ? ctx.world.actors.flatMap(a => {
        const prims = a.posed().prims;
        const yaw = a.pose().yaw;
        return a.visualWounds().map(w => ({ centre: woundWorldPos(prims, w, yaw), radius: w.radius }));
      })
      : [],
  );
  if (ctx.render.sdfLayer.shellEnabled) {
    ctx.world.outerHull.update(ctx.world.actors.map(a => a.posed()), { shellAmp: shellAmpOf(ctx) });
  }
}
