// src/lab/sdf-zombie/webgpu/game-render-forward-lights.ts
//
// Prepare forward lighting for actors, skeletons, probes and debris with reusable per-frame scratch.

import * as THREE from 'three/webgpu';
import { flashEnvelope } from './game-viewmodel';
import type { GameContext } from './game-context';
import type { Vec3 } from '../types';
import type { RoomDef } from './game-level';
import { roomIdAt as levelRoomIdAt } from './game-level-rooms';
import { chunkListGainNow, chunkPickBody } from './chunk-light-pick';
import { applyBodyLights, lightListOn, pickBodyFor, scratchPickBody, writeLightList } from './game-light-list';
import {
  applyRoomFill, applySelfShadow, roomFillFactor, applyWindowKey, releaseWindowKey, flashlightGate,
} from './game-dynamic-light';
import type { LevelRoom } from './level-def';
import { computeBounceSpot } from '../flashlight-bounce';
import { tracerGatherLights } from '../tracer-lights';
import { packBoneInstances, INSTANCE_FLOATS } from './bone-instancer';
import { PROBE_MAX_BONE_INSTANCES } from '../probe-dynamic';
import type { ZombieActor } from './game-actor';
import { SLUG } from './game-weapon';
import { CHUNK_DETAIL_GAIN } from './game-dynamite-tuning';
import { pickChunkObjects, type ChunkPickFrame } from './game-chunk-bake';
import { EXPLOSION_LIGHT, explosionLightEnv } from './game-dynamite-throw';
import { ROCKET_LIGHT, liveRocketLights } from './rocket-light';

export function createForwardLighting(ctx: GameContext): () => void {
  // Shared light list Task 12 scratch (the gib light loops in main's frame): reused every frame,
  // never retained.
  const scratchChunkPos: [number, number, number] = [0, 0, 0];
  const scratchChunkFrame: ChunkPickFrame = { list: [], gain: 0, amb: false, fill: 0, kr: 0, kg: 0, kb: 0, br: 0, bg: 0, bb: 0, bodyFactor: 1 };
  /** The player's muzzle flash as a LIGHT SOURCE for bodies and probes: a
   *  0.14 s burst shaped like the soldiers' (55 at the shot, (1-t)^2), so it
   *  survives the gather's one-frame lag. The sprite keeps its own envelope. */
  const playerFlashLightIntensity = () => (ctx.weapon.flashAge >= 0 && ctx.weapon.flashAge < 0.14 ? 55 * (1 - ctx.weapon.flashAge / 0.14) ** 2 : 0);
  /** An actor counts as in a room when its CURRENT position is inside the
   *  room's ground rect grown by `margin` — a body that wandered from the
   *  next room into this one, or stands in the tunnel mouth, is lit by this
   *  room's probes (which clamp to the grid edge). Spawn room is not it. */
  const nearRoom = (a: { pose(): { pos: Vec3 } }, r: RoomDef, margin = 1.5) =>
    nearRoomPoint(a.pose().pos, r, margin);
  /** The same rule for a bare POINT — the explosion light is not an actor. */
  const nearRoomPoint = (q: Vec3, r: RoomDef, margin = 1.5) =>
    q[0] >= r.minX - margin && q[0] <= r.maxX + margin
    && q[2] >= r.minZ - margin && q[2] <= r.maxZ + margin;
  const _flashWorld = new THREE.Vector3();
  /** A bone-mesh instance's owner picks (Task 11): the owner actor's bodyLights. Hoisted, so the
   *  per-frame syncLights call allocates nothing. */
  // `?.view?.`: an owner-less mesh slot (the renderer's fallback slot object) has no view.
  const ownerBodyLights = (o: unknown) => (o as ZombieActor | undefined)?.view?.uniforms.bodyLights.value;
  /** Task 11b: a bone-mesh instance's owner room fill factor (ctx.lighting.actorFill). Unknown owner = 1. */
  const ownerFill = (o: unknown) => (typeof o === 'object' && o !== null ? ctx.lighting.actorFill.get(o) : undefined) ?? 1;

  return function updateForwardLighting() {
    // Hand the march the same beam the meshes get. The SDF bodies shade
    // inside the march and cannot see the scene's SpotLight at all (the
    // owner's "characters aren't lit by the light direction" report), so
    // the beam is replayed into per-body uniforms: same lamp pose, same
    // cone maths, per pixel. spotCfg.x gates it — 0 (gallery/lab) makes
    // the shader collapse to the old key exactly.
    const sAxis = new THREE.Vector3();
    ctx.lighting.flashlight.spot.target.getWorldPosition(sAxis).sub(ctx.lighting.flashlight.spot.position).normalize();
    // x intensity gate, y cosInner, z cosOuter, w range — the cone edge
    // comes straight off the light so the two systems cannot drift.
    // The flashlight's switch scales the beam, but never to 0 in the dungeon: spotCfg.x = 0
    // is also the march's "no dungeon" flag, which falls back to the gallery key and lights
    // every body brightly from nowhere (the dark-start bug, 2026-09-26). A hair above 0 keeps
    // the dungeon's key floor with no beam.
    const spotOn = ctx.lighting.dungeonOn ? Math.max(1e-4, flashlightGate(ctx)) : 0;
    const cosInner = Math.cos(ctx.lighting.flashlight.spot.angle * (1 - ctx.lighting.flashlight.spot.penumbra));
    const cosOuter = Math.cos(ctx.lighting.flashlight.spot.angle);
    // LEVEL SHADOW twin (perf round 2 task 7): exact flashlight pose, then
    // refresh its shadow matrix NOW — shadow.matrix is otherwise written
    // during the render, i.e. after we read it. Same pose => same shadows
    // on bodies as the meshes cast onto the floor.
    const twin = ctx.lighting.flashlight.levelShadow;
    twin.position.copy(ctx.lighting.flashlight.spot.position);
    twin.target.position.copy(ctx.lighting.flashlight.spot.target.position);
    twin.updateMatrixWorld();
    twin.target.updateMatrixWorld();
    twin.shadow.updateMatrices(twin);
    // shadow.map is null until three has rendered the twin's shadow pass
    // once (boot): until then the levelShadowTex binding stays on the 1×1
    // fallback and the gate stays 0 — the march is bit-identical. After
    // the first shadow pass the texture rebinds (same mechanism as
    // setFaceTexture) and the gate tracks the seam AND the beam: no beam,
    // no directional key, nothing for a level shadow to modulate.
    const map = twin.shadow.map?.depthTexture ?? null;
    // Only while the flashlight is actually lit: spotOn keeps a hair above 0 in the dark (the
    // dungeon flag), and a dark flashlight's stale twin map shadowed the lamps' key on the bodies
    // by the camera's heading (owner, 2026-09-26: lit obliquely, dark head-on).
    const lvlOn = flashlightGate(ctx) > 0.01 && twin.castShadow && map !== null && ctx.lighting.levelShadowEnabled ? 1 : 0;
    // MUZZLE FLASH -- the marched bodies. They cannot see the PointLight
    // above, so the flash rides the beam that is already replayed here.
    // Nothing is saved or restored: these uniforms are rewritten from the
    // flashlight every frame, so biasing this frame's values IS the effect.
    //
    // Added to spotOn rather than multiplied, so the flash still lights
    // bodies in the gallery rig where the flashlight gate is 0.
    // A WIDER cone is a SMALLER cosine, hence the subtraction.
    //
    // DELIBERATELY TEMPORARY: the right fix is a second light slot in the
    // march, which cannot land while sdf-render-perf-r2 is rewriting
    // march.wgsl.ts. Tracked under the spec's "Deferred".
    const fv = flashEnvelope(ctx.weapon.flashAge);
    // 6x blew a nearby body to a featureless white silhouette. 2.2 still
    // reads unmistakably as a flash without destroying the wound detail
    // that is the entire point of looking at these creatures.
    const flashGate  = spotOn + 2.2 * fv;
    const flashInner = Math.max(-1, cosInner - 0.45 * fv);
    const flashOuter = Math.max(-1, cosOuter - 0.45 * fv);
    // FLASHLIGHT BOUNCE SPOT (lighting P4 step 1). Where the beam axis
    // lands on the player's enclosure (paint colours, that room's furniture
    // first), as one disc light every body adds to its ambient. Computed
    // once per frame here, not per actor. Tunnels use their enclosure's
    // walls as-is. bounceSpotGain 0 (?bouncespot=0) is bit-identical.
    let bounceSpot: ReturnType<typeof computeBounceSpot> = null;
    if (ctx.lighting.bounceSpotGain > 0 && flashGate > 0) {
      const key = ctx.world.level.keyAt(ctx.player.player.pos[0], ctx.player.player.pos[2]);
      const roomDef = ctx.world.level.rooms.find(r => r.name === key);
      const enc = ctx.world.level.enclosureFor(key);
      if (enc) {
        const walls = roomDef ? {
          negX: roomDef.wallColor, posX: roomDef.wallColor, negY: roomDef.floorColor,
          posY: roomDef.ceilColor, negZ: roomDef.wallColor, posZ: roomDef.wallColor,
        } : enc.walls;
        const occ = roomDef ? ctx.world.level.furniture.filter(f => f.room === roomDef.id)
          .map(f => ({ min: [f.minX, 0, f.minZ] as Vec3, max: [f.maxX, f.height, f.maxZ] as Vec3 })) : [];
        const sp = ctx.lighting.flashlight.spot.position, sc = ctx.lighting.flashlight.spot.color;
        bounceSpot = computeBounceSpot({
          pos: [sp.x, sp.y, sp.z], axis: [sAxis.x, sAxis.y, sAxis.z],
          intensity: flashGate, cosInner: flashInner, cosOuter: flashOuter,
          range: ctx.lighting.flashlight.spot.distance, keyGain: ctx.vfx.beamTuning.gain, color: [sc.r, sc.g, sc.b],
        }, enc.box, walls, occ,
        // Outdoor v1 §7: no bounce patch on the sky (top face, walls above the edge).
        roomDef && (roomDef as Partial<LevelRoom>).sky
          ? { above: ((roomDef as Partial<LevelRoom>).floor ?? 0) + ((roomDef as Partial<LevelRoom>).edge?.height ?? roomDef.height) }
          : undefined);
      }
    }
    // GPU PROBE GATHER (P3/P4 dynamic layer). Once per frame for the
    // player's room: its box + furniture as boxes, every posed bone as a
    // capsule, the muzzle flash as the light. Bodies in that room read the
    // layer; everyone else keeps both gains at 0.
    // The room the gather serves: the player's, or — from a tunnel or a
    // doorway — the NEAREST room by centre, so stepping back to watch a
    // firefight through the arch does not switch the layer off (owner:
    // "close it works, medium or far it doesn't").
    const dynKey = ctx.world.level.keyAt(ctx.player.player.pos[0], ctx.player.player.pos[2]);
    let dynRoom: RoomDef | null = ctx.world.level.rooms.find(r => r.name === dynKey) ?? null;
    if (!dynRoom) {
      let bestD = Infinity;
      for (const r of ctx.world.level.rooms) {
        const cx = (r.minX + r.maxX) / 2, cz = (r.minZ + r.maxZ) / 2;
        const d = (cx - ctx.player.player.pos[0]) ** 2 + (cz - ctx.player.player.pos[2]) ** 2;
        if (d < bestD) { bestD = d; dynRoom = r; }
      }
    }
    const dynGrid = dynRoom ? ctx.world.roomProbes.gridOf(dynRoom.id) : null;
    const dynOn = ctx.probes.gather !== null && dynRoom !== null && dynGrid !== null
      && (ctx.probes.dynGain > 0 || ctx.probes.visStrength > 0);
    ctx.probes.gateLogs++;
    ctx.probes.lastGates = { bound: ctx.probes.gather !== null, dynKey, room: dynRoom?.id ?? null, grid: !!dynGrid, gain: ctx.probes.dynGain, vis: ctx.probes.visStrength, dynOn, flashI: playerFlashLightIntensity(), flashAge: ctx.weapon.flashAge, capsules: ctx.probes.lastCapsules, lights: ctx.probes.lastLights };
    let probeCapsuleCount = 0;
    // Amortized rate: pack (and therefore dispatch, one frame later) only
    // on due ticks; skipped frames leave the dynamic layer frozen, which
    // the kernel's own cross-dispatch blending already models.
    const gatherDue = ctx.probes.gatherRate <= 1 || ctx.probes.gatherTick % ctx.probes.gatherRate === 0;
    ctx.probes.gatherTick++;
    if (dynOn && ctx.probes.gather && dynRoom && dynGrid && gatherDue) {
      for (const a of ctx.world.actors) {
        if (!nearRoom(a, dynRoom) || probeCapsuleCount >= PROBE_MAX_BONE_INSTANCES) continue;
        const posed = a.posed();
        const sub = { ab: ctx.probes.capsuleArrays.ab.subarray(probeCapsuleCount * INSTANCE_FLOATS), overflowed: false };
        probeCapsuleCount += packBoneInstances(posed.bonePrims ?? [], posed.clusters.map(c => c.alive), sub, PROBE_MAX_BONE_INSTANCES - probeCapsuleCount);
      }
      ctx.probes.lastCapsules = probeCapsuleCount;
      // THE LIGHTS. (1) The player's muzzle flash, a point light while its
      // envelope burns. (2) Every soldier's muzzle flash in this room, from
      // the same muzzle the effects sprite is posed at, 0.14 s like the
      // sprite. (3) The flashlight BEAM as a spot light — the level lit by
      // the beam bounces onto bodies, which the analytic bounce spot only
      // approximated with one disc; that spot now ships at gain 0.
      const gatherLights: import('../probe-dynamic').DynLightInput[] = [];
      // The PLAYER's flash as a LIGHT uses the soldiers' 0.14 s burst shape,
      // not the sprite's envelope: that one is gone within two frames, and
      // with one frame of gather lag the layer never saw it (owner: "why
      // doesn't my muzzle flash do the same").
      const fI = playerFlashLightIntensity();
      if (ctx.weapon.flashLight && fI > 0) {
        ctx.weapon.flashLight.getWorldPosition(_flashWorld);
        gatherLights.push({ pos: [_flashWorld.x, _flashWorld.y, _flashWorld.z], color: [1.0, 0.81, 0.58], intensity: fI * ctx.probes.flashBoost });
      }
      for (const a of ctx.world.actors) {
        if (!nearRoom(a, dynRoom) || !a.character) continue;
        const age = a.sinceFire();
        if (!(age >= 0 && age < 0.14)) continue;
        const m = a.character.muzzle();
        if (!m) continue;
        const k = 1 - age / 0.14;
        gatherLights.push({ pos: [m[0], m[1], m[2]], color: [1.0, 0.72, 0.45], intensity: 35 * k * k * ctx.probes.flashBoost });
      }
      if (spotOn > 0 && ctx.lighting.flashlight.spot.intensity > 0) {
        const sp = ctx.lighting.flashlight.spot.position, sc = ctx.lighting.flashlight.spot.color;
        gatherLights.push({
          pos: [sp.x, sp.y, sp.z], color: [sc.r, sc.g, sc.b], intensity: ctx.lighting.flashlight.spot.intensity,
          axis: [sAxis.x, sAxis.y, sAxis.z], cosInner, cosOuter,
        });
      }
      // (4) Live tracers LAST, filling only the slots the lights above left.
      // They are the least important read, so the flashes and the beam keep
      // their place; the gather's 8-light allocation is never exceeded.
      //
      // TRACER SLOT CAP (spike program, 2026-09-10): the gather's cost is
      // per-thread over the PACKED light count (32 rays x every light), and
      // a firefight fills all 8 slots with tracers — the fire-segment bench
      // measured the gather at p95 27 ms with tracers vs ~11 with them off,
      // in BOTH tracerGain arms of an interleaved A/B. Capping the tracer
      // contribution at 2 slots bounds the packed count near the flashes
      // alone; __sdfGame.setTracerLightSlots restores more if the look
      // wants them.
      // (3b) LIVE EXPLOSIONS. Placed BEFORE the tracers for the same reason
      // the flashes are: a detonation is the brightest event in the game and
      // it must not lose its slot to a bullet trail. `explosionLights` is the
      // same list the mesh-side pool reads, so the walls and the bodies cannot
      // disagree about where the blast was or how bright it is.
      for (const e of ctx.vfx.explosionLights) {
        const k = explosionLightEnv(ctx, e.age);
        if (k <= 0.001) continue;
        if (gatherLights.length >= 8) break;
        // Needs to be near the gather's room to reach it at all: the layer is
        // the PLAYER'S enclosure, so a blast in the next room is dropped here
        // for the same reason a tracer is (tracer-lights.ts).
        if (!nearRoomPoint(e.pos, dynRoom)) continue;
        gatherLights.push({
          pos: [e.pos[0], e.pos[1], e.pos[2]],
          color: e.color ? [...e.color] : [1.0, 0.55, 0.24],
          intensity: EXPLOSION_LIGHT.gatherPeak * (e.gain ?? 1) * k * ctx.lighting.fxLightScale,
          // The blast is the one light in the game that has to fill a ROOM
          // rather than pool around its own position — see `fxSpread`.
          fill: ctx.vfx.spread,
        });
      }
      // (3b') ROCKETS IN FLIGHT (the tallow's volley, rocket-light.ts): after the blasts, before the fires and
      // the tracers. A rocket outside the gather's room cannot reach it, as for a blast.
      for (const r of liveRocketLights(ctx)) {
        if (gatherLights.length >= 8) break;
        if (!nearRoomPoint(r.pos, dynRoom)) continue;
        gatherLights.push({
          pos: [r.pos[0], r.pos[1], r.pos[2]], color: [...ROCKET_LIGHT.colour],
          intensity: ROCKET_LIGHT.gatherPeak * r.level * ctx.lighting.fxLightScale,
        });
      }
      // (3c) BURNING BODIES feed the same list (≤2 slots; surplus burners
      // merge into the nearest slot) so a future anchor or shadow fix lights
      // the room here. NOTE: at the chest anchor the light self-shadows on
      // the burner's own capsules and contributes no visible radiance — see
      // pushGatherLights; the mesh pool carries the shipped room light.
      ctx.vfx.burning.pushGatherLights(
        gatherLights, ctx.player.player.pos, nearRoomPoint, dynRoom,
        Math.min(2, 8 - gatherLights.length), ctx.vfx.spread,
      );
      const tracerSlots = Math.min(ctx.lighting.tracerLightSlots, 8 - gatherLights.length);
      if (tracerSlots > 0 && ctx.lighting.tracerLightGain > 0) {
        gatherLights.push(...tracerGatherLights(ctx.lighting.liveTracers?.() ?? [], {
          eye: ctx.player.player.pos, room: dynRoom, margin: 1.5, gain: ctx.lighting.tracerLightGain,
          slugRadius: SLUG.radius, cap: tracerSlots,
        }));
      }
      ctx.probes.lastLights = gatherLights.length;
      ctx.probes.pendingGather = {
        grid: dynGrid,
        enclosure: { min: [dynRoom.minX, 0, dynRoom.minZ], max: [dynRoom.maxX, dynRoom.height, dynRoom.maxZ] },
        wallAlbedo: dynRoom.wallColor,
        occluders: ctx.world.level.furniture.filter(f => f.room === dynRoom.id).map(f => ({
          box: { min: [f.minX, 0, f.minZ] as Vec3, max: [f.maxX, f.height, f.maxZ] as Vec3 },
          albedo: [0.35, 0.33, 0.30] as Vec3,
        })),
        instances: ctx.probes.capsuleArrays.ab, instanceCount: probeCapsuleCount,
        capsuleMargin: 0.06,
        optimized: ctx.probes.optimized,
        // Diagnostic seams (see ?dynrays / ?dynlights above); both default to
        // the shipped values, so an unset URL is bit-identical to before.
        lights: ctx.probes.lightsBoot === null ? gatherLights : gatherLights.slice(0, ctx.probes.lightsBoot),
        // THE SEED IS PINNED WHILE A DEMO IS HELD. The rotation exists so the
        // estimate does not strobe in play, but it makes each dispatch report
        // the estimate of a DIFFERENT ray set, and the kernel blends toward it
        // (`blend 0.6`), so the dynamic layer oscillates over the seed cycle
        // instead of settling. Measured 2026-09-10: on a render-locked scene
        // the march digest took 24 DISTINCT values over 24 consecutive
        // positions, and two boots never aligned at any offset.
        //
        // Pinning removes the source rather than tracking it: with one ray set
        // the EMA converges to a fixed point of a FROZEN scene, which is what
        // a recording needs. It is a RECORDING-ONLY change — normal play keeps
        // the rotation — and it is the one thing here that does alter the look
        // of a recording (a settled estimate rather than an oscillating one).
        frameSeed: ctx.demo.hold ? 0 : (ctx.probes.frame % 64) / 64,
        blend: ctx.probes.blendBoot ?? 0.6,
        fall: ctx.probes.fallBoot ?? 0.12,
        raysPerProbe: ctx.probes.raysBoot === null ? 32 : ctx.probes.raysBoot,
      };
    }
    // DIRECT FLASH SOURCES for the bodyFlash slot: every burning muzzle in
    // play (the player's and the soldiers'), unboosted; each body takes the
    // strongest by I/d^2 from its own position.
    const directFlashes: { pos: Vec3; intensity: number; fire?: boolean }[] = [];
    const playerFlashI = playerFlashLightIntensity();
    if (ctx.weapon.flashLight && playerFlashI > 0) {
      ctx.weapon.flashLight.getWorldPosition(_flashWorld);
      directFlashes.push({ pos: [_flashWorld.x, _flashWorld.y, _flashWorld.z], intensity: playerFlashI });
    }
    for (const a of ctx.world.actors) {
      if (!a.character) continue;
      const age = a.sinceFire();
      if (!(age >= 0 && age < 0.14)) continue;
      const m = a.character.muzzle();
      if (!m) continue;
      const k = 1 - age / 0.14;
      directFlashes.push({ pos: [m[0], m[1], m[2]], intensity: 35 * k * k });
    }
    // Rockets in flight key the bodies they pass (rocket-light.ts).
    for (const r of liveRocketLights(ctx)) directFlashes.push({ pos: r.pos, intensity: ROCKET_LIGHT.flashPeak * r.level });
    // BURNING BODIES feed the SAME bodyFlash slot (flare test harness).
    ctx.vfx.burning.pushFlashes(directFlashes);
    // The shared light list: every light that can touch a body, one buffer, once a frame.
    writeLightList(ctx, directFlashes);
    // `?lightlist=0`, or no list on this level: the old key path.
    const listOn = lightListOn() && !!ctx.world.light?.list;
    const camPos = ctx.boot.handle.camera.position.toArray();
    // The level's rooms take the same dynamic cfg as the bodies: the room
    // the gather serves reads it, every other room reads 0 — and with the
    // level probes off the level never reads the buffer at all.
    for (const [roomId, node] of ctx.lighting.levelProbeNodes) {
      const on = dynOn && dynRoom !== null && dynRoom.id === roomId && ctx.lighting.levelProbeWeight > 0;
      node.slots.probeDynCfg.value.set(on ? ctx.probes.dynGain : 0, on ? ctx.probes.visStrength : 0, 0, 0);
    }
    for (const a of ctx.world.actors) {
      const inDyn = dynOn && dynRoom !== null && nearRoom(a, dynRoom);
      a.view.uniforms.probeDynCfg.value.set(inDyn ? ctx.probes.dynGain : 0, inDyn ? ctx.probes.visStrength : 0, 0, 0);
      let best: { pos: Vec3; intensity: number } | null = null, bestScore = 0;
      // List mode zeroes bodyFlash below (the flashes are list lights): skip the scan.
      if (!listOn && ctx.lighting.bodyFlashGain > 0 && directFlashes.length > 0) {
        const q = a.pose().pos;
        for (const f of directFlashes) {
          const dx = f.pos[0] - q[0], dy = f.pos[1] - (q[1] + 1.0), dz = f.pos[2] - q[2];
          const score = f.intensity / Math.max(0.25, dx * dx + dy * dy + dz * dz);
          if (score > bestScore) { bestScore = score; best = f; }
        }
      }
      if (best) a.view.uniforms.bodyFlash.value.set(best.pos[0], best.pos[1], best.pos[2], best.intensity * ctx.lighting.bodyFlashGain);
      else a.view.uniforms.bodyFlash.value.w = 0;
      a.view.uniforms.spotPos.value.copy(ctx.lighting.flashlight.spot.position);
      a.view.uniforms.spotAxis.value.copy(sAxis);
      a.view.uniforms.spotCfg.value.set(flashGate, flashInner, flashOuter, ctx.lighting.flashlight.spot.distance);
      a.view.uniforms.spotColor.value.copy(ctx.lighting.flashlight.spot.color);
      if (bounceSpot) {
        a.view.uniforms.bounceSpotPos.value.set(bounceSpot.pos[0], bounceSpot.pos[1], bounceSpot.pos[2]);
        a.view.uniforms.bounceSpotNormal.value.set(bounceSpot.normal[0], bounceSpot.normal[1], bounceSpot.normal[2]);
        a.view.uniforms.bounceSpotRadiance.value.set(bounceSpot.radiance[0], bounceSpot.radiance[1], bounceSpot.radiance[2]);
        a.view.uniforms.bounceSpotCfg.value.set(ctx.lighting.bounceSpotGain, bounceSpot.radius, 0, 0);
      } else {
        a.view.uniforms.bounceSpotCfg.value.x = 0;
      }
      if (fv > 0) {
        // Push warm. The flash is burning powder, not the flashlight's white.
        const c = a.view.uniforms.spotColor.value;
        c.setRGB(c.r + 0.35 * fv, c.g + 0.16 * fv, c.b);
      }
      a.view.uniforms.spotCfg2.value.set(ctx.vfx.beamTuning.gain, ctx.vfx.beamTuning.shoulder, ctx.vfx.beamTuning.keyFloor, 0);
      if (listOn) {
        // THE SHARED LIST (plan 1, Task 10): the body is lit by its own 4 picks. The old key
        // steering (applyWindowKey) is skipped, so keyColor stays the spawn fill colour
        // (COLD_FILL on storm levels) and spotCfg2.w (the old lamp rim) stays 0; the muzzle is a
        // list light now, so bodyFlash would count it twice. The room fill still follows the
        // room's live lamps (applyRoomFill): it is the body's only floor where no light picks it.
        const bp = a.pose().pos;
        releaseWindowKey(a.view.uniforms);
        applyBodyLights(ctx, a.view.uniforms, pickBodyFor(bp, a.room, camPos, scratchPickBody));
        a.view.uniforms.bodyFlash.value.w = 0;
        applyRoomFill(ctx, a.view.uniforms as never, bp[0], bp[2]);
        // Task 11b: the same factor for this actor's bones (their ambient is seeded once).
        ctx.lighting.actorFill.set(a, roomFillFactor(ctx, bp[0], bp[2]));
        applySelfShadow(a.view.uniforms);
      } else { a.view.uniforms.lightListCfg.value.x = 0; const bp = a.pose().pos; applyWindowKey(ctx, a.view.uniforms, bp); applyRoomFill(ctx, a.view.uniforms as never, bp[0], bp[2]); applySelfShadow(a.view.uniforms); }
      a.view.uniforms.levelShadowMatrix.value.copy(twin.shadow.matrix);
      a.view.uniforms.levelShadowCfg.value.x = lvlOn;
      if (map !== null) a.view.levelShadowTex.value = map;
      // Crowd stage a: flush the per-instance record AFTER every setter and
      // the loop's own bodyFlash write, so the type's shared buffer holds
      // this frame's state before CrowdType.sync flushes it. Idempotent on
      // the per-body path (the view's own material reads the same record).
      a.view.syncRecord();
    }
    // Detached views copied the lamp only at spawn, so moving/turning the
    // camera left their flashlight behind until the bake suddenly caught up.
    // Refresh at draw time, including render-locked diagnostic frames.
    for (const c of ctx.bake.reference ? [...ctx.bake.liveChunks, ...ctx.bake.chunks] : ctx.bake.liveChunks) {
      const u = c.view.uniforms;
      u.spotPos.value.copy(ctx.lighting.flashlight.spot.position);
      u.spotAxis.value.copy(sAxis);
      u.spotCfg.value.set(spotOn, cosInner, cosOuter, ctx.lighting.flashlight.spot.distance);
      u.spotColor.value.copy(ctx.lighting.flashlight.spot.color);
      u.spotCfg2.value.set(ctx.vfx.beamTuning.gain, ctx.vfx.beamTuning.shoulder, ctx.vfx.beamTuning.keyFloor, 0);
      if (listOn) {
        // THE SHARED LIST for marched gibs (plan 1, Task 12): each view owns a record slot, so it
        // picks at its own position like an actor (room -1 in a tunnel matches every light; a
        // chunk has no front and tumbles, facing [0, 0]). The list is on whatever it picks, as
        // for actors: no picks = fill only, never the old global key. Its fill follows its room
        // like an actor's (applyRoomFill), re-based on the ORIGIN body's unscaled fill (the view
        // copied an already room-scaled value at spawn). The record is re-written now because
        // update() wrote it earlier in the frame; the `?lightlist=0` branch is the old path.
        const cp = c.view.object.position;
        releaseWindowKey(u);
        scratchChunkPos[0] = cp.x; scratchChunkPos[1] = cp.y; scratchChunkPos[2] = cp.z;
        applyBodyLights(ctx, u, chunkPickBody(scratchChunkPos, levelRoomIdAt(ctx, cp.x, cp.z), scratchPickBody));
        u.bodyFlash.value.w = 0;
        applyRoomFill(ctx, u as never, cp.x, cp.z, c.template.uniforms);
        c.view.syncRecord();
      } else {
        u.lightListCfg.value.x = 0;
        applyWindowKey(ctx, u);
      }
    }
    // Bone tubes take the SAME beam (bone-instancer's boneShade is the
    // march's own cone formula on these exact values).
    ctx.render.boneInstancer.uniforms.spotPos.value.copy(ctx.lighting.flashlight.spot.position);
    ctx.render.boneInstancer.uniforms.spotAxis.value.copy(sAxis);
    // The muzzle flash rides the beam here too (owner, 2026-09-26: a flash lit the flesh but left
    // the mesh skull dark): the same gate, widened cone and warm push as the bodies above.
    ctx.render.boneInstancer.uniforms.spotCfg.value.set(flashGate, flashInner, flashOuter, ctx.lighting.flashlight.spot.distance);
    ctx.render.boneInstancer.uniforms.spotColor.value.copy(ctx.lighting.flashlight.spot.color);
    if (fv > 0) { const c = ctx.render.boneInstancer.uniforms.spotColor.value; c.setRGB(c.r + 0.35 * fv, c.g + 0.16 * fv, c.b); }
    ctx.render.boneInstancer.uniforms.spotCfg2.value.set(ctx.vfx.beamTuning.gain, ctx.vfx.beamTuning.shoulder, ctx.vfx.beamTuning.keyFloor, 0);
    { const pp = ctx.player.player.pos; applyWindowKey(ctx, ctx.render.boneInstancer.uniforms, [pp[0], pp[1], pp[2]]); }
    if (ctx.render.segMeshRenderer) {
      // skeleton=mesh: the SAME beam — segment boneShade is the march's
      // formula on the same uniform values, like the tubes.
      ctx.render.segMeshRenderer.uniforms.spotPos.value.copy(ctx.lighting.flashlight.spot.position);
      ctx.render.segMeshRenderer.uniforms.spotAxis.value.copy(sAxis);
      ctx.render.segMeshRenderer.uniforms.spotCfg.value.set(flashGate, flashInner, flashOuter, ctx.lighting.flashlight.spot.distance);
      ctx.render.segMeshRenderer.uniforms.spotColor.value.copy(ctx.lighting.flashlight.spot.color);
      if (fv > 0) { const c = ctx.render.segMeshRenderer.uniforms.spotColor.value; c.setRGB(c.r + 0.35 * fv, c.g + 0.16 * fv, c.b); }
      ctx.render.segMeshRenderer.uniforms.spotCfg2.value.set(ctx.vfx.beamTuning.gain, ctx.vfx.beamTuning.shoulder, ctx.vfx.beamTuning.keyFloor, 0);
      { const pp = ctx.player.player.pos; applyWindowKey(ctx, ctx.render.segMeshRenderer.uniforms, [pp[0], pp[1], pp[2]]); }
    }
    // THE SHARED LIST for bones (plan 1, Task 11): each tube and each bone-mesh instance takes
    // its OWNER actor's 4 picks (its view's bodyLights, written in the actor loop above, so the
    // copy runs here, after it). The old key above is still steered: an instance with no owner
    // (a chunk's bones, an ejected eye) keeps it in list mode, and `?lightlist=0` (x = 0) is
    // exactly the old path.
    ctx.render.boneInstancer.uniforms.lightListCfg.value.x = listOn ? 1 : 0;
    if (listOn) ctx.render.boneInstancer.syncLights(ownerFill);
    if (ctx.render.segMeshRenderer) {
      ctx.render.segMeshRenderer.uniforms.lightListCfg.value.x = listOn ? 1 : 0;
      if (listOn) ctx.render.segMeshRenderer.syncLights(ownerBodyLights, ownerFill);
    }
    // Baked chunks ride the same beam — same values, same formula. EVERY
    // registered instance, not just the shared one: the gore-parts bench and
    // the carved library build their OWN instances (they need their own
    // `goreCfg`), and an instance that misses this block is lit by the static
    // defaults — a fixed 2.4 directional key with the flashlight OFF, which
    // blows flesh albedo to white in a dark room. That was the owner's "pale …
    // nothing even abit fleshy".
    // ...and the same MICRO-DETAIL. A settled chunk stops being marched, and
    // the bake drops every per-pixel term the march had — which is why the
    // owner's read was that the pieces "turn into this baked smooth albedo"
    // beside a living zombie that "is pink and has a noisy normal texture".
    // `surfCfg2.y` IS that texture (surfaceNoiseAmp), so it is copied off a
    // LIVE body rather than re-authored: a piece and the creature it came off
    // cannot drift apart, and the wound panel's slider moves both at once.
    // Falls through with the last value when the cast is empty, so a piece
    // does not go smooth the moment its own body is the last one gibbed.
    const liveSurf = ctx.world.actors[0]?.view.uniforms.surfCfg2.value;
    // THE ROOM'S LIGHT, every frame — not just the beam.
    //
    // `seedBaked` copies lightDir/keyColor/lightCfg and derives an ambient from
    // body 1's six wall colours ONCE, when the material is created. So a
    // settled piece was frozen to whatever room the FIRST chunk happened to
    // bake in: carry the gore next door and it keeps the old room's fill,
    // while the marched bodies beside it track the new one. The owner:
    // "it doesnt appeart they follow the ambient and other enviroment light".
    //
    // Re-derived here from the same live view the seed read, by the same
    // formula, so the only thing that changes is WHEN it is sampled.
    const liveView = ctx.world.actors[0]?.view.uniforms;
    // `?chunkdetail=` / `__sdfGame.setChunkDetail(x)` overrides the creature's
    // own amplitude. The shipped value is the flesh preset's surfaceNoiseAmp
    // (0.06), which is deliberately subtle on a marched body and is therefore
    // hard to judge on a settled piece without sweeping it — so it sweeps.
    const detailAmp = ctx.bake.detailOverride
      ?? (liveSurf ? Math.min(1, liveSurf.y * CHUNK_DETAIL_GAIN) : null);
    // The live room fill, once per frame (the same formula for every material).
    let fill = 0, kr = 0, kg = 0, kb = 0, br = 0, bg = 0, bb = 0;
    if (liveView) {
      const w = liveView;
      const mr = (w.wallNegX.value.r + w.wallPosX.value.r + w.wallNegY.value.r + w.wallPosY.value.r + w.wallNegZ.value.r + w.wallPosZ.value.r) / 6;
      const mg = (w.wallNegX.value.g + w.wallPosX.value.g + w.wallNegY.value.g + w.wallPosY.value.g + w.wallNegZ.value.g + w.wallPosZ.value.g) / 6;
      const mb = (w.wallNegX.value.b + w.wallPosX.value.b + w.wallNegY.value.b + w.wallPosY.value.b + w.wallNegZ.value.b + w.wallPosZ.value.b) / 6;
      fill = w.lightCfg.value.y;
      const key = w.keyColor.value;
      kr = key.r; kg = key.g; kb = key.b;
      const pw = w.bounceCfg.value.x;
      br = pw * mr * 0.5; bg = pw * mg * 0.5; bb = pw * mb * 0.5;
    }
    for (const lm of ctx.world.litChunkMaterials) {
      const bu = lm.uniforms;
      bu.spotPos.value.copy(ctx.lighting.flashlight.spot.position);
      bu.spotAxis.value.copy(sAxis);
      bu.spotCfg.value.set(spotOn, cosInner, cosOuter, ctx.lighting.flashlight.spot.distance);
      bu.spotColor.value.copy(ctx.lighting.flashlight.spot.color);
      bu.spotCfg2.value.set(ctx.vfx.beamTuning.gain, ctx.vfx.beamTuning.shoulder, ctx.vfx.beamTuning.keyFloor, 0);
      // THE SHARED LIST for baked gibs (plan 1, Task 12): the material's switch. On, each drawn
      // mesh shades by its OWN picks (pickChunkObjects below, per-object bindings); the old key
      // steering is skipped (lightDir/keyColor are overwritten from body 0 just below either way;
      // spotCfg2.z/w only feed the old key). Off (`?lightlist=0`): the old path exactly.
      bu.lightListCfg.value.x = listOn ? 1 : 0;
      if (listOn) releaseWindowKey(bu); else applyWindowKey(ctx, bu);
      if (detailAmp !== null) {
        bu.fleshDetail.value.set(
          detailAmp, ctx.bake.detailFreq, ctx.bake.detailAlbedo, 0);
      }
      if (liveView) {
        bu.lightDir.value.copy(liveView.lightDir.value);
        bu.keyColor.value.copy(liveView.keyColor.value);
        bu.lightCfg.value.copy(liveView.lightCfg.value);
        bu.ambient.value.setRGB(fill * kr + br, fill * kg + bg, fill * kb + bb);
      }
    }
    if (listOn) {
      // Every drawn gib mesh picks at its own position (Task 12 review; granularity and cost in
      // game-chunk-bake.ts forEachDrawnChunkMesh / pickChunkObjects). Its list-mode ambient
      // re-bases body 0's room fill on the piece's own room (Task 11b's bone rule).
      const f = scratchChunkFrame;
      f.list = ctx.world.light?.list?.list ?? f.list;
      f.gain = chunkListGainNow();
      f.amb = !!liveView;
      f.fill = fill; f.kr = kr; f.kg = kg; f.kb = kb; f.br = br; f.bg = bg; f.bb = bb;
      const body0 = ctx.world.actors[0];
      f.bodyFactor = (body0 && ctx.lighting.actorFill.get(body0)) ?? 1;
      pickChunkObjects(ctx, f);
    }
  };
}
