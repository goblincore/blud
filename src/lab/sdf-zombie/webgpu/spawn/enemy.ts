// src/lab/sdf-zombie/webgpu/spawn/enemy.ts
//
// Assemble one enemy in spawn order and bind the skeleton at rest before the first motion tick.

import { crawlWorldFor } from '../crawl-world';
import { crawls } from '../../stalk-brain';
import type { GameContext } from '../game-context';
import { characterEntry } from '../../character-registry';
import type { CharacterViewOpts } from '../character-view';
import type { Vec3 } from '../../types';
import { createZombieActor, type ZombieActor } from '../game-actor';
import { wanderBounds, type RoomDef } from '../game-level';
import { bindSkeletonVolume, buildSkeletonSources } from '../game-skeleton-actors';
import { spawnFlight, spawnPlacement, spawnNavigation } from './placement';
import { buildSpawnView } from './view';
import { spawnMind, type SpawnPost } from './mind';
import { levelSkinLayers, levelSoldiers, nextSkinLayer, usesLevelSkins } from '../level-skins';
import { soldierEquipment, soldierStudioBody, soldierStudioFace } from '../dream-soldier';
import { spawnDamage } from './damage';

export function spawnEnemy(ctx: GameContext, name: string, room: RoomDef, spawnAt: Vec3, errs: string[], appearance?: Pick<CharacterViewOpts, 'face' | 'equipment' | 'bodySource'>, post?: SpawnPost): ZombieActor {
  const layer = import.meta.env?.DEV && !appearance && !ctx.boot.deferredMode &&
    usesLevelSkins(new URLSearchParams(globalThis.location?.search)) ? nextSkinLayer(name, ctx.world.actors) : undefined;
  if (layer !== undefined && name === 'soldier') {
    const source = characterEntry(name).src;
    appearance = { bodySource: soldierStudioBody(source), face: soldierStudioFace(source),
      equipment: soldierEquipment(levelSoldiers[layer]) };
  }
  const placement = spawnPlacement(ctx.world.level, room, spawnAt);
  const { start, roomFurniture, sectorGround } = placement;
  // Equipment can ask for a seat before the actor exists. Combat callbacks run later.
  let seatActor: ZombieActor | null = null;
  const { character, rigGroup, crowdAttach } = buildSpawnView(ctx, name, room, placement, errs, () => seatActor, appearance);
  const { body: placed, gpu: view } = character;
  const zombieId = ctx.boot.nextId++;
  rigGroup.userData.gameActorId = zombieId;
  const navigation = spawnNavigation(ctx, name, sectorGround);
  const flight = characterEntry(name).profile.flyer ? { flight: spawnFlight(ctx, navigation) } : {};
  const actor: ZombieActor = createZombieActor({
    id: zombieId, room: room.id, body: placed, view, character, characterName: name, start,
    // A corpse hits the level's boxes (corpse-contact.ts); read each step, since gates open and barrels go.
    colliders: () => ctx.world.colliders,
    ...navigation,
    ...flight,
    ...(crawls(characterEntry(name).profile) ? { crawl: crawlWorldFor(ctx) } : {}),
    boundedWounds: ctx.vfx.boundedWoundPreview,
    ...spawnMind(ctx, name, zombieId, character, sectorGround, () => actor, post),
    ...(post?.face !== undefined ? { heading: post.face } : {}),
    profile: characterEntry(name).profile,
    seed: 1337 + ctx.boot.nextId * 101,
    bounds: wanderBounds(room),
    furniture: roomFurniture,
    ...spawnDamage(ctx, name, () => actor),
  });

  seatActor = actor;
  if (layer !== undefined) levelSkinLayers.set(actor, layer);

  // Ship default + any live toggle: a late spawn must not fall back to the
  // flat bone fold while the rest of the room culls.
  if (crowdAttach) actor.crowd = crowdAttach;
  actor.view.setBoneCullMode(crowdAttach ? 'cluster' : ctx.render.boneCullMode);
  actor.view.setRefineTail(ctx.render.refineTailWanted);
  // skeleton=mesh: contract sources at REST bind (before any tick steps
  // the rig — stepActorMotion rewrites restPose, which limb local frames
  // are derived from), then the field drops this actor's bone rows so
  // the segment meshes are the ONLY bone surface (smax-then-min exposure
  // via depth composition — mesh-renderer.ts header).
  if (ctx.render.segMeshCache) {
    ctx.render.skeletonSources.set(actor, buildSkeletonSources(ctx, actor, name));
    actor.view.setPackBones(false);
    actor.view.setPackOrgans(ctx.render.organMode !== 'mesh');
  }
  // Task 3 is zombie-first. Other characters keep exact procedural bones
  // until their source fixtures have been validated.
  if (ctx.render.segVolumeCache && name === 'zombie') bindSkeletonVolume(ctx, actor, name);
  ctx.world.encounterHomes.set(actor.id,[...start] as Vec3);
  if (characterEntry(name).profile.melee || characterEntry(name).profile.flyer) ctx.world.loop?.biteExempt.add(actor.id);   // its own mind reports contact
  return actor;
}
