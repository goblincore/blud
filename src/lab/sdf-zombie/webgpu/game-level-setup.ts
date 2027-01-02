// src/lab/sdf-zombie/webgpu/game-level-setup.ts
//
// Build encounter navigation, level geometry, outdoor scenery and the game loop.

import { createEncounterNavigation } from './encounter-navigation';
import { createSectorNavigation } from './sector-navigation';
import { sectorSightBlocker } from './sector-ray';
import type { SectorGround } from './sector-ground';
import { createEncounterDirector } from './encounter-director';
import { roomReach, sectorReach } from './room-reach';
import * as THREE from 'three/webgpu';
import { dungeonMaterialSet } from '../level-materials/theme-material-set';
import type { GameContext } from './game-context';
import { createFireSky } from './game-fire-sky';
import type { Vec3 } from '../types';
import { addSectorMeshes } from './game-sector-mesh';
import { createGameDoors } from './game-doors';
import { createGameSwitches } from './game-switches';
import { createGameLifts } from './game-lifts';
import { createGameClosets } from './game-closets';
import { withLiftsLow } from './sector-lifts';
import { createZoneCull } from './game-zone-cull';
import { doorTravel } from './sector-doors';
import { SECTOR_BODY_RADIUS_M } from './sector-def';
import { createOutdoor, outdoorSurfaceMaterial } from './game-outdoor';
import { createVoid } from './game-void';
import { placeLevelArt } from './game-level-art';
import { createBreath } from './game-breath';
import { createTrain } from './game-train';
import { createLoop } from './game-loop';
import type { LevelPlane } from './level-def';
import { createBarrelRuntime } from './game-barrels';
import { barrelBox } from './barrel-runtime';
import { sectorOcclusion } from './actor-sight';
import { sharesBoxFace, mergeLevelSurfaces, type LevelSurfaceMesh } from './level-surface-merge';
import { lightingRoomIdAt } from './game-level-rooms';

/** Enemy routing and the encounter director for the active level. Sector levels (plan
 *  2026-10-24-sector-levels-3a Task 5): enemies route over the sector ground and see through sector
 *  space only; room levels keep the room planner and box-only sight. */
function buildEncounter(ctx: GameContext): void {
  const sectorMap = ctx.world.level.def?.sectors;
  if (sectorMap) {
    const sectorGround = ctx.world.level.ground as SectorGround;
    const navStart = performance.now();
    ctx.world.encounterNav = createSectorNavigation(sectorMap, sectorGround, ctx.world.level.rooms,
      // Enemies route round the drums (built before the barrel runtime, so from the defs: every drum stands at load);
      // a destroyed drum's cells stay blocked until reload (plan 3b, a known gap).
      [...ctx.world.level.staticColliders, ...(ctx.world.level.def?.barrels ?? []).map(barrelBox)]);
    console.info(`[sector-nav] built in ${(performance.now() - navStart).toFixed(1)} ms (${sectorMap.sectors.length} sectors, ${sectorMap.lines.length} lines)`);
    // Doors: the grid routes through doorways; a body's travel is held at a door's leaves, and a refused step near
    // one asks it to open (sector-doors.ts doorTravel). ctx.world.doors is read lazily (built with the meshes).
    const nav = ctx.world.encounterNav;
    if (sectorGround.doors.defs.length > 0)
      ctx.world.encounterNav = { ...nav, canTravel: doorTravel(sectorGround.doors, nav.canTravel, SECTOR_BODY_RADIUS_M, d => ctx.world.doors?.request(d)) };
    ctx.world.encounter = createEncounterDirector(ctx.world.encounterNav, ctx.world.colliders, sectorSightBlocker(sectorMap, sectorGround), sectorReach(sectorMap, sectorGround));
    ctx.world.roomReach = null;   // its own sleep rule (game-zone-cull.ts)
    // The render culls (march + visual set) see through the same geometry (actor-sight.ts).
    ctx.world.sightOccluder = sectorOcclusion(sectorMap, sectorGround);
    // The portal flood cull and the enemy update LOD (game-zone-cull.ts; ?cull=0 off).
    ctx.world.zoneCull = createZoneCull(ctx);
  } else {
    ctx.world.encounterNav = createEncounterNavigation(ctx.world.level.rooms, ctx.world.level.tunnels, ctx.world.level.staticColliders);
    ctx.world.roomReach = roomReach(ctx.world.encounterNav.roomAt, ctx.world.level.tunnels, () => ctx.world.level.gateColliders(ctx.world.openGates));
    ctx.world.encounter = createEncounterDirector(ctx.world.encounterNav, ctx.world.colliders, undefined, ctx.world.roomReach);
    ctx.world.sightOccluder = null;
    ctx.world.zoneCull = null;
  }
}

export function setupLevel(ctx: GameContext): void {
  const { scene } = ctx.boot.handle;
  // Static colliders: enemies route with gates open (spec §6.4).
  buildEncounter(ctx);
  ctx.world.encounterHomes = new Map<number, Vec3>();
  ctx.world.surfaces = { planes: ctx.world.level.surfaces.planes, boxes: ctx.world.level.surfaces.boxes };
  ctx.world.levelGroup = new THREE.Group();
  ctx.world.levelGroup.name = 'ring-level';
  ctx.world.stoneSet = dungeonMaterialSet();
  const stoneFor = (axis: 0 | 1 | 2, facing: 1 | -1) =>
    axis !== 1 ? ctx.world.stoneSet.wall
      : facing > 0 ? ctx.world.stoneSet.floor
        : ctx.world.stoneSet.perimeterAccent;
  const built: LevelSurfaceMesh[] = [];
  for (const p of ctx.world.surfaces.planes) {
    const axis = p.axis;
    // Walls span (x|z, y); floors/ceilings span (x, z).
    const w = axis === 1 ? p.max[0] - p.min[0] : p.max[axis === 0 ? 2 : 0] - p.min[axis === 0 ? 2 : 0];
    const h = axis === 1 ? p.max[2] - p.min[2] : p.max[1] - p.min[1];
    const geo = new THREE.PlaneGeometry(w, h);
    // Ceilings face AWAY from every light in the stack (sun points down, the
    // hemisphere's ground term is weak), so with pure reflected light they
    // render near-black and the owner reads "void above" — the missing-wall
    // failure pointing up. A small emissive term in their own colour keeps
    // them legible as the room's top surface without flattening the mood.
    const isCeiling = axis === 1 && p.facing < 0;
    // Outdoor v1 §8: grounds, paths and edges by surface tag; null keeps the
    // stone path below exactly (the ring's planes carry no tag).
    const outdoorMat = outdoorSurfaceMaterial((p as LevelPlane).surface, w, h);
    if (outdoorMat) outdoorMat.name = (p as LevelPlane).surface!;   // what it is made of (wall-class.ts)
    const base = stoneFor(axis, p.facing) as THREE.MeshStandardMaterial;
    const mesh = new THREE.Mesh(geo, outdoorMat ?? base.clone());
    if (!outdoorMat) {
      const mm = mesh.material as THREE.MeshStandardMaterial;
      mm.color = new THREE.Color(p.color[0], p.color[1], p.color[2]);
      // Ceilings keep a whisper of self-light so they do not read as a void —
      // but far less than the gallery needed, because the flashlight now
      // reaches them.
      if (isCeiling) mm.emissive = new THREE.Color(p.color[0], p.color[1], p.color[2]).multiplyScalar(0.10);
    }
    const mid: Vec3 = [
      (p.min[0] + p.max[0]) / 2, (p.min[1] + p.max[1]) / 2, (p.min[2] + p.max[2]) / 2,
    ];
    mesh.position.set(mid[0], mid[1], mid[2]);
    if (axis === 1) mesh.rotation.x = p.facing > 0 ? -Math.PI / 2 : Math.PI / 2;
    else if (axis === 0) mesh.rotation.y = p.facing > 0 ? Math.PI / 2 : -Math.PI / 2;
    else if (p.facing < 0) mesh.rotation.y = Math.PI;
    ctx.world.levelGroup.add(mesh);
    built.push({ mesh: mesh as unknown as LevelSurfaceMesh['mesh'], base: outdoorMat ? null : base,
      under: sharesBoxFace(p, ctx.world.surfaces.boxes)
        ? [axis === 0 ? p.facing : 0, axis === 1 ? p.facing : 0, axis === 2 ? p.facing : 0] : undefined });
  }
  const addBoxMesh = (b: { min: Vec3; max: Vec3; color: Vec3 }): THREE.Mesh => {
    const geo = new THREE.BoxGeometry(
      b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]);
    const mesh = new THREE.Mesh(geo, (ctx.world.stoneSet.coverLow as THREE.MeshStandardMaterial).clone());
    (mesh.material as THREE.MeshStandardMaterial).color =
      new THREE.Color(b.color[0], b.color[1], b.color[2]);
    mesh.position.set(
      (b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2);
    ctx.world.levelGroup.add(mesh);
    return mesh;
  };
  for (const b of ctx.world.surfaces.boxes)
    built.push({ mesh: addBoxMesh(b) as unknown as LevelSurfaceMesh['mesh'], base: ctx.world.stoneSet.coverLow });
  // One draw per room and look instead of one per surface; blood keeps the separate pieces as its receivers.
  ctx.world.surfacePieces = built.map(s => s.mesh);
  for (const m of ctx.world.surfacePieces) m.receiveShadow = true;
  if (new URLSearchParams(location.search).get('surfacemerge') !== '0')
    mergeLevelSurfaces(ctx.world.levelGroup, built, (x, z) => lightingRoomIdAt(ctx, x, z));
  // Authored levels only (the ring has neither). Gates are boxes built like
  // the rest, kept by id so openGate can hide them.
  for (const g of ctx.world.level.surfaces.gates) ctx.world.gateMeshes.set(g.id, addBoxMesh(g.box));
  // Windows (spec §8, v1 placeholder): a flat self-lit plane on the wall. It
  // takes the walls' material path, not an unlit MeshBasicNodeMaterial: the
  // deferred router hides unstamped basic materials as unsupported.
  for (const win of ctx.world.level.surfaces.windows) {
    const p = win.plane;
    const hex = win.view === 'train-waiting' ? 0x6a3a1a : 0x101828;
    const w = p.axis === 0 ? p.max[2] - p.min[2] : p.max[0] - p.min[0];
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, p.max[1] - p.min[1]),
      (ctx.world.stoneSet.wall as THREE.MeshStandardMaterial).clone());
    const mm = mesh.material as THREE.MeshStandardMaterial;
    mm.color = new THREE.Color(0x000000);
    mm.emissive = new THREE.Color(hex);
    mesh.position.set((p.min[0] + p.max[0]) / 2, (p.min[1] + p.max[1]) / 2, (p.min[2] + p.max[2]) / 2);
    if (p.axis === 0) mesh.rotation.y = p.facing > 0 ? Math.PI / 2 : -Math.PI / 2;
    else if (p.facing < 0) mesh.rotation.y = Math.PI;
    mesh.name = `window:${win.id}`;
    ctx.world.levelGroup.add(mesh);
  }
  // Mesh key §5: the art joins the group BEFORE the per-room light lists are
  // assigned (below), so it is lit exactly like the walls.
  // Sector levels (spec 2026-10-24 §6.4): floors, ceilings and walls from the sectors.
  if (ctx.world.level.def?.sectors) addSectorMeshes(ctx, withLiftsLow(ctx.world.level.def.sectors));
  // Doors (sector levels with `doors`): their leaves join the level group here, so the light-list loop lights them.
  if (ctx.world.level.def?.sectors) ctx.world.doors = createGameDoors(ctx);
  if (ctx.world.level.def?.sectors) ctx.world.switches = createGameSwitches(ctx);
  if (ctx.world.level.def?.sectors) ctx.world.lifts = createGameLifts(ctx);
  // Closets: after the static mesh, navigation and the portal graph (built from the file's open heights); this shuts them.
  if (ctx.world.level.def?.sectors) ctx.world.closets = createGameClosets(ctx);
  // Barrels (plan 3b): sector levels only. Their meshes join the level group here so the light-list loop below lights
  // them like the walls; their boxes join ctx.world.colliders (the same array) before anything moves.
  if (ctx.world.level.def?.barrels?.length) ctx.world.barrels = createBarrelRuntime(ctx, ctx.world.level.def.barrels);
  if (ctx.world.artScene && ctx.world.level.def?.art) placeLevelArt(ctx, ctx.world.artScene, ctx.world.level.def.art);
  scene.add(ctx.world.levelGroup);
  // OUTDOOR v1: moon, sky dome, skyline — only for a level with open-sky rooms
  // (null for the ring). Before the per-room light lists are built, so the moon
  // joins the open rooms' lists (levelSceneLights honours userData.onlyRooms).
  ctx.lighting.outdoor = createOutdoor(ctx);
  if (ctx.world.level.def?.dome) scene.add(createFireSky(ctx));
  // THE VOID: portals, glow pools, embers (null without a portal).
  ctx.lighting.void = createVoid(ctx);
  // THE TRAIN: window scenery and sway (null unless the art has them). Before the
  // per-room light lists: the glass is unlit and skipped there.
  ctx.world.train = createTrain(ctx);
  ctx.world.breath = createBreath(ctx);
  // THE GAME LOOP: health, pickups, events (docs/superpowers/plans/2026-09-26-game-loop.md).
  createLoop(ctx);
}
