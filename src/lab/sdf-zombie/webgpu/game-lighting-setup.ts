// src/lab/sdf-zombie/webgpu/game-lighting-setup.ts
//
// Install the level lights, ambient rig, flashlight and shadow settings.

import * as THREE from 'three/webgpu';
import { createFlashlight, DUNGEON_RIG, GALLERY_RIG } from './dungeon-lighting';
import { ProbeLightingNode } from './probe-lighting-node';
import { isLevelCheap } from './level-tier';
import type { GameContext } from './game-context';
import { emitterAccent } from './game-sector-light';
import { createDisco } from './game-disco';
import { createEgg } from './game-egg';
import { createEmergence } from './game-emergence';
import { createDynamicLight } from './game-dynamic-light';
import { EXPLOSION_LIGHTS } from './game-dynamite-throw';
import { createRocketLightPool } from './rocket-light';
import { KitLightsNode, setKitBeam } from './kit-lights';
import { applyRig } from './game-ambient-rig';

export function setupLighting(ctx: GameContext, mark: (name: string) => void): void {
  const { scene } = ctx.boot.handle;
  // CEILING FILL. The sun points down; ceilings (and north-south walls in
  // shadow) have normals pointing away from it, so with only a dim ambient
  // they rendered BLACK — read by the owner as "the same failure pointing
  // up" as the missing walls. A hemisphere light pays normal-dependent fill.
  // This touches ONLY these MeshStandardMaterials — the SDF bodies carry
  // their own lighting uniforms (enclosure bounce), so probe/bounce tuning
  // is untouched.
  ctx.lighting.hemi = new THREE.HemisphereLight(0xa39c93, 0x8f8880, 0.8);
  scene.add(ctx.lighting.hemi);
  // LEVEL PROBES (lighting P3/P4 step 3): the walls, floor and ceiling take
  // their indirect diffuse from the room's probe grid + the GPU gather's
  // dynamic layer (probe-lighting-node.ts, wired below the gather). The
  // hemisphere is the fill that replaces, so it fades as the weight rises —
  // otherwise the level double-lights on the flip. ?levelprobes=0 pins the
  // hemisphere at the rig's full intensity and the nodes at zero: the
  // pre-probe look. Gain -1 = each room's matched level (levelMatchedGain).
  // The cheap level tier: ON by default (owner, 2026-09-29: no visible difference in play, ~free); ?levellist=0 opts out,
  // and it needs the list on (spec 2026-09-29-level-list-lighting-design.md).
  ctx.lighting.levelListOn = new URLSearchParams(location.search).get('levellist') !== '0' && new URLSearchParams(location.search).get('lightlist') !== '0';
  ctx.lighting.levelProbesParam = new URLSearchParams(location.search).get('levelprobes');
  ctx.lighting.levelProbeWeight = ctx.lighting.levelProbesParam === '0' || ctx.lighting.levelProbesParam === 'off' ? 0 : 1;
  ctx.lighting.levelProbeGain = -1;
  ctx.lighting.hemiBase = ctx.lighting.hemi.intensity;
  // The first applyRig needs these collections before the probe gather populates them.
  ctx.lighting.levelProbeNodes = new Map<number, ProbeLightingNode>();
  ctx.world.levelLightLists = new Map<number, THREE.LightsNode>();
  ctx.world.levelNodeMaterials = [];

  // -----------------------------------------------------------------------
  mark('gallery-start');
  // THE GALLERY RIG (mesh side only). The lab factory ships a warm-sun +
  // dim-purple-ambient default that made the rooms read dark; the owner
  // wants a bright white-wall gallery. We give THIS PAGE its own rig by
  // recolouring/releveling the factory's two lights rather than editing
  // the shared factory (the lab's look must not move).
  // -----------------------------------------------------------------------
  for (const child of [...scene.children]) {
    if (child instanceof THREE.DirectionalLight) {
      child.color.setHex(0xfff8ef); // neutral-warm key, not orange sunset
      child.intensity = 0.9;
    }
    if (child instanceof THREE.AmbientLight) {
      child.color.setHex(0xffffff); // bright WHITE fill, was 0x4a3a40 @ 0.6
      child.intensity = 0.95;
    }
  }
  ctx.lighting.hemi.color.setHex(0xf5f3f0);   // sky term: near-white
  ctx.lighting.hemi.groundColor.setHex(0x8f8c86); // floor bounce: mid grey
  ctx.lighting.hemi.intensity = 0.75;

  // COLOURED ACCENTS as real mesh-side lights, straight from the level data
  // — the same entries litWallAlbedo folded into the bounce albedos, which
  // is what keeps walls and zombies agreeing about the light. Five point
  // lights total (one per room + room3's second): few, on purpose — every
  // real-time light here spends frame time on WALLS, not on what the owner
  // is watching.
  ctx.world.accentGroup = new THREE.Group();
  ctx.world.accentGroup.name = 'accent-lights';
  ctx.vfx.explosionLightPool = [];
  for (let i = 0; i < EXPLOSION_LIGHTS; i++) {
    const pl = new THREE.PointLight(0xffb060, 0, 0, 2);
    pl.visible = true;
    ctx.world.accentGroup.add(pl);
    ctx.vfx.explosionLightPool.push(pl);
  }
  // The volley rockets' flight light (rocket-light.ts): permanent too, beside the blast pool.
  createRocketLightPool(ctx, ctx.world.accentGroup);
  ctx.lighting.flickerLights = [];
  for (const r of ctx.world.level.rooms) {
    for (const a0 of r.accents) {
      // Emitter-surface lights (glow mood, item 2g B1): ?emitlights=0 drops them, ?emitlightgain= scales them.
      const a = emitterAccent(a0, location.search);
      if (!a) continue;
      const pl = new THREE.PointLight(
        new THREE.Color(a.color[0], a.color[1], a.color[2]), a.power);
      pl.position.set(a.pos[0], a.pos[1], a.pos[2]);
      // Tagged with its room so the level's per-room light lists can drop
      // the OTHER rooms' accents (see levelSceneLights below).
      pl.userData.accentRoom = r.id;
      // A beacon's omni stays at 0 (its swept spot is the light): list-only, it carries the
      // lamp's position and colour for the shared list, never a level material's light or a
      // deferred practical (levelSceneLights and the deferred candidates skip it).
      if (a.fixture === 'beacon') pl.userData.listOnly = true;
      // A tube's omni is only its spill (0.2 of the spot): it lights bodies through the shared list and
      // the level through the probe bounce, never as a level-material light. Every real light in a room
      // costs its level materials ~1 ms a frame (measured 2026-09-29): list-only spill saves ~3 ms in the
      // Boiler Room and the A/B frames were indistinguishable. The Boiler Room's second row (`shadow: false`)
      // also drops its spot from the level materials (makeTube): full second row +10 ms, list-only +2.
      if (a.fixture === 'tube') pl.userData.listOnly = true;
      // The cheap level tier (level-tier.ts isLevelCheap): when the tier is on (the default) the list node shades this light for the level.
      if (isLevelCheap({ fixture: a.fixture, mood: a.mood, shadow: a.shadow })) pl.userData.levelCheap = true;
      ctx.world.accentGroup.add(pl);
      // A visible source. Without it the light has no cause and reads as a bug.
      // A fluorescent tube (Night Train) runs along the carriage; a bulb is the old bowl. A beacon
      // has no bowl: the dynamic-light leaf builds its housing (makeBeacon). `none` has no bowl either:
      // the level's art draws the lamp (the Flat's lantern, candle and window).
      const tubeGeo = a.fixture === 'tube' ? new THREE.CylinderGeometry(0.035, 0.035, 1.3, 10).rotateX(Math.PI / 2) : null;
      const bowl = a.fixture === 'beacon' || a.fixture === 'none' ? null : new THREE.Mesh(
        tubeGeo ?? new THREE.IcosahedronGeometry(0.16, 1),
        new THREE.MeshStandardMaterial({
          color: new THREE.Color(a.color[0], a.color[1], a.color[2]),
          emissive: new THREE.Color(a.color[0], a.color[1], a.color[2]),
          emissiveIntensity: 2.2,
          roughness: 0.7,
        }));
      if (bowl) {
        bowl.position.set(a.pos[0], a.pos[1], a.pos[2]);
        ctx.world.accentGroup.add(bowl);
      }
      // The dynamic-light leaf drives each lamp (and its bowl) by its mood and scripts.
      ctx.lighting.flickerLights.push({
        light: pl, base: a.power, phase: a.pos[0] * 3.1 + a.pos[2] * 1.7,
        ...(bowl ? { bowl: bowl.material as THREE.MeshStandardMaterial, bowlMesh: bowl } : {}),
        mood: a.mood ?? 'steady', room: r.id,
        fixture: a.fixture ?? 'bulb', ...(a.spin !== undefined ? { spin: a.spin } : {}), ...(a.shadow === false ? { shadow: false } : {}),
        ...(a.gain !== undefined ? { gain: a.gain } : {}), ...(a.tint ? { tint: a.tint } : {}), ...(a.on ? { on: a.on } : {}),
      });
    }
  }
  scene.add(ctx.world.accentGroup);

  // ---------------------------------------------------------------------
  mark('dungeon-start');
  // DUNGEON RIG. Off-state parity matters: with dungeon disabled the gallery
  // must render exactly as before, so the rig is applied, not hard-coded.
  // ---------------------------------------------------------------------
  ctx.lighting.dungeonOn = true;
  /** Live beam tuning (panel + console). x is how hard the beam drives the
   *  key; y is the highlight shoulder that keeps WOUNDS readable under direct
   *  light — at 0 a lit body hard-clips and crater, lip and clean skin all
   *  saturate to the same white, so a shot enemy looks unshot exactly when you
   *  are close enough to aim (owner, 2026-09-01). */
  // Owner's tuned values (2026-09-01, second panel pass). The high gain works
  // precisely BECAUSE the shoulder is on: 4.0 would have clipped a body to a
  // featureless white silhouette under the old hard clamp.
  //
  // keyFloor is ZERO, and the earlier worry that zero would make an unlit body
  // vanish was wrong: ambientAt still returns the fill term (lightCfg.y *
  // keyColor), so a body out of the beam keeps a real floor without the preset
  // key. Owner: "higher makes the zombies a bit too bright against ambient
  // when not lit" — which is the point of a carried lamp. What you can see is
  // what you are pointing at.
  ctx.vfx.beamTuning = { gain: 4, shoulder: 0.35, keyFloor: 0 };
  // ?shadowmap=1024 for the old maps; 512 ships (SHADOW_MAP_SIZE). Both
  // maps ride it: the twin only feeds the march's soft level shadow.
  ctx.boot.shadowMapParam = Number(new URLSearchParams(location.search).get('shadowmap'));
  ctx.lighting.flashlight = createFlashlight(DUNGEON_RIG, ctx.boot.shadowMapParam > 0 ? { shadowMapSize: ctx.boot.shadowMapParam } : {});
  // BOOT-TIME shadow ablation (?spotshadow=0), for the dungeon bench legs.
  // castShadow has to be decided BEFORE the first frame: toggling it live
  // crashes three r185 WebGPU, and r186 keeps the unguarded read (ShadowNode.updateShadow dereferences the
  // disposed map's depthTexture — see the __dungeon note below), and
  // shadow.intensity=0 cannot stand in — it only zeroes the SAMPLING term;
  // the 1024² map still renders every frame, so it would measure the wrong
  // split. At boot, AnalyticLightNode.setup never builds the shadow node at
  // all, so the leg is a true zero-cost ablation.
  ctx.lighting.flashlight.spot.castShadow = new URLSearchParams(location.search).get('spotshadow') !== '0';
  scene.add(ctx.lighting.flashlight.spot);
  scene.add(ctx.lighting.flashlight.spot.target);
  // The level-shadow twin (perf round 2 task 7) rides every shadow boot
  // decision the spot makes: ?spotshadow=0 kills BOTH maps (a true ablation
  // of the shadow cost), and the gallery rig shows neither.
  ctx.lighting.flashlight.levelShadow.castShadow = ctx.lighting.flashlight.spot.castShadow;
  scene.add(ctx.lighting.flashlight.levelShadow);
  scene.add(ctx.lighting.flashlight.levelShadow.target);
  // KIT BEAM PARITY (kit-lights.ts): kits and held props swap this spot for
  // its fitted twin. The twin is in the graph (so its matrices update) but on
  // KIT_BEAM_LAYER, out of every camera's light list: the level's shaders do
  // not change. Registered before any character spawns. ?kitbeam=0 (boot-time
  // A/B) leaves kits on the level's flashlight, as before 2026-09-25.
  scene.add(ctx.lighting.flashlight.kitSpot);
  setKitBeam(new URLSearchParams(location.search).get('kitbeam') === '0'
    ? null : new KitLightsNode(ctx.lighting.flashlight.spot, ctx.lighting.flashlight.kitSpot));

  // DEFERRED MODE: three's own shadow traversal is OFF. The deferred shadow
  // maps (deferred-shadows.ts) are explicit raster passes that never consult
  // renderer.shadowMap, and every opaque surface is an unlit G-buffer
  // producer — three's per-light shadow maps would be 1024² passes of pure
  // waste per renderer.render call. Boot-time decision: three r185/r186 WebGPU
  // crashes when castShadow is toggled after maps were built, so this ships
  // as a boot property like the legacy ?spotshadow=0 ablation above.
  ctx.boot.handle.renderer.shadowMap.enabled = !ctx.boot.deferredMode;
  // PCF, not PCFSoft: the soft variant's kernel is FIXED and ignores
  // shadow.radius, which is the only edge-hardness knob the shadow map has
  // (owner ask, 2026-09-09). The WebGPU PCF filter is a 5-tap IGN-rotated
  // Vogel disk whose radius is a live reference uniform — tune at runtime
  // via __sdfGame.setShadowRadius (default SHADOW_RADIUS in
  // dungeon-lighting.ts). Changing the type needs a reload (shader
  // recompile); changing the radius after that does not.
  ctx.boot.handle.renderer.shadowMap.type = THREE.PCFShadowMap;
  ctx.world.levelGroup.traverse((o) => {
    // Level art may opt out of casting (mesh key §4: `shadow = false`).
    if (o instanceof THREE.Mesh) { o.castShadow = o.userData.shadow !== false; o.receiveShadow = true; }
  });
  applyRig(ctx, DUNGEON_RIG);
  // Dynamic light (lamp moods and scripts, the flashlight's switch, the train's storm window
  // lights): after the accents and the flashlight exist, before the per-room light lists.
  createDynamicLight(ctx);
  // The Boiler Room disco ball (after its room's lamps and beacons, before the light lists: unlit).
  createDisco(ctx);
  // The control room's egg (after the level art exists; before the light lists: unlit).
  createEgg(ctx);
  // The egg emerging from the CRT in the Flat (flat-early, or ?emergence=1): the set on the kotatsu joins the level group here, before
  // the light lists, so the room's lights light it.
  createEmergence(ctx);

  (globalThis as Record<string, unknown>).__dungeon = {
    setDungeon(on: boolean) { ctx.lighting.dungeonOn = on; applyRig(ctx, on ? DUNGEON_RIG : GALLERY_RIG); },
    get on() { return ctx.lighting.dungeonOn; },
    /** The weapon light itself, for runtime A/Bs (shadow.intensity 0/1 is the
     *  shadow kill switch — do NOT toggle spot.castShadow live, three r185/r186
     *  WebGPU crashes rebuilding a disposed shadow map). */
    spot: ctx.lighting.flashlight.spot,
    /** Beam knobs, also on the tuning panel. */
    /** Accepts BOTH the short names and the panel's slider names, because the
     *  panel's COPY button emits the slider names (beamGain, ...) and a line
     *  you paste back must actually do something — it silently did nothing
     *  until 2026-09-01. */
    setBeam(t: {
      gain?: number; shoulder?: number; keyFloor?: number;
      beamGain?: number; beamShoulder?: number; beamKeyFloor?: number;
    }) {
      const gain = t.gain ?? t.beamGain;
      const shoulder = t.shoulder ?? t.beamShoulder;
      const keyFloor = t.keyFloor ?? t.beamKeyFloor;
      if (gain !== undefined) ctx.vfx.beamTuning.gain = gain;
      if (shoulder !== undefined) ctx.vfx.beamTuning.shoulder = shoulder;
      if (keyFloor !== undefined) ctx.vfx.beamTuning.keyFloor = keyFloor;
      return { ...ctx.vfx.beamTuning };
    },
    get beam() { return { ...ctx.vfx.beamTuning }; },
  };
}
