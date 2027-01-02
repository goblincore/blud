// src/lab/sdf-zombie/webgpu/game-weapon-setup.ts
//
// Build the first-person rigs, attach weapons and load the shotgun and hands.

import * as THREE from 'three/webgpu';
import { GOBLIN_ARM_GLB, loadGoblinArms, seatOnBar } from './game-arms';
import { powderPixels, smokePixels } from './flash-sprite';
import type { GameContext } from './game-context';
import { headShape } from './game-zombie-face';
import { ownsSlot } from './game-loop';
import { eyeOf } from './game-player';
import { makeWeaponSlotState, playtestFirearm } from './game-weapon-slots';
import { spawnImpactGout, burstVolume } from '../blood-sim';
import { rngStreams } from './rng';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { createFlareHarness } from './game-flare';
import { createMelterHarness } from './game-melter';
import { createRodHarness } from './game-rod';
import { createAxeHarness } from './game-axe';
import { createChainsawHarness } from './game-chainsaw';
import { createFlail } from './game-flail';
import { lightHeldMeshes } from './viewmodel-lights';
import { createHeadDamage } from './game-head-damage';
import { createHeadSplit } from './game-head-split';
import { createHeadShot } from './game-head-shot';
import { createBrainGib } from './game-brain-gib';
import { createLauncherView } from './game-launcher-view';
import { applyViewmodelFovScale } from './game-render-controls';
import { locatorInView } from './game-weapon-rig';
import { setLoader } from './game-loader-status';
import { registerBleed, registerCutBleed, throwSawFlesh } from './game-bleed';
import { withCtx } from './game-context';
import { traceMeleeHitFrom, traceSlugHitFrom } from './game-hit-trace';
import { seatBurstSpawn } from './game-hit-trace';
import { aimDir } from './game-weapon-rig';
import { FORE_HAND_DORSAL, aimArms } from './game-weapon-rig';
import { MUZZLE_VIEW, MUZZLE_VIEW_SIDES } from './game-weapon-rig';
import { buildMuzzleFlash, FLASH_LIGHT } from './game-muzzle-flash';
import { refreshLevelLights } from './game-level-lights';
import { FORE_HAND_REST, GRIP_HAND_REST, GUN_REST } from './game-shotgun-rest';

/** From the gun's Fore_Hand locator to the fore-end's axis, where the fore hand's Grip_L goes (rig metres; measured
 *  against the fore-end mesh in the hand's frame, 2026-10-25). */
const FORE_BAR_OFFSET = new THREE.Vector3(0.010, 0.012, 0);

export async function setupWeapons(ctx: GameContext, mark: (name: string) => void, roomIdAt: (x: number, z: number) => number): Promise<void> {
  const { scene, camera } = ctx.boot.handle;
  const params = new URLSearchParams(location.search);
  const pistol = playtestFirearm(params.get('pistol'), import.meta.env.DEV);
  const machinegun = playtestFirearm(params.get('machinegun'), import.meta.env.DEV);
  // The seam for the grapeshot dispatch: a view-model hangs off this group,
  // which rides the camera every frame.
  // The FOV-compensation rig sits between the camera and everything the
  // player holds, and carries NOTHING but viewmodelFovScale()'s scale — so
  // the anchor's ride height below is scaled with the rest of the rig rather
  // than surviving as an unscaled camera-space offset. Every weapon slot
  // (flail, shotgun, dynamite, launcher, flare, rod, axe, chainsaw) is a descendant, so this is
  // one transform for all of them.
  ctx.weapon.fovRig = new THREE.Group();
  ctx.weapon.fovRig.name = 'view-model-fov-rig';
  ctx.weapon.viewModelAnchor = new THREE.Group();
  ctx.weapon.viewModelAnchor.name = 'view-model-anchor';
  // Ride height of the whole view-model (gun + orb hands move together).
  // Owner playtest 2026-08-26: the gun sat high enough to crowd the frame.
  // Captured current / −5 cm / −10 cm from the same spot and compared: −5 cm
  // frees the centre of the frame while the breech and hammers — the detail
  // that chose this model — stay fully in frame; −10 cm starts to sink the
  // grip out of the bottom edge. −5 cm is the shipped height.
  ctx.weapon.viewModelAnchor.position.y = -0.05;
  /** Everything that leans and bobs together: gun, hands, flash, smoke, cases. */
  ctx.weapon.aimRig = null;
  // One rig for the whole view model, so the free-aim lean and the walk bob are
  // a single transform instead of being applied to the gun, both hands, the
  // flash, the smoke and the cases separately (and inevitably inconsistently).
  ctx.weapon.aimRig = new THREE.Group();
  ctx.weapon.aimRig.name = 'aim-rig';
  ctx.weapon.viewModelAnchor.add(ctx.weapon.aimRig);
  // WEAPON SLOT 5 (flare test harness, game-flare.ts): its own rig on aimRig.
  ctx.weapon.flare = createFlareHarness(ctx, {
    burning: ctx.vfx.burning, traceSlugHitFrom: withCtx(ctx, traceSlugHitFrom), eye: () => eyeOf(ctx.player.player), aimDir: withCtx(ctx, aimDir),
  });
  // WEAPON SLOT 8 (the melt-death dev harness, game-melter.ts): its own rig on aimRig.
  ctx.weapon.melter = createMelterHarness(ctx, {
    traceSlugHitFrom: withCtx(ctx, traceSlugHitFrom), eye: () => eyeOf(ctx.player.player), aimDir: withCtx(ctx, aimDir),
  });
  // WEAPON SLOT 6 (the rod, cut wounds' stand-in blade, game-rod.ts): its own rig on aimRig.
  ctx.weapon.rod = createRodHarness(ctx, {
    traceMelee: withCtx(ctx, traceMeleeHitFrom), eye: () => eyeOf(ctx.player.player), aimDir: withCtx(ctx, aimDir),
    // 'slug' (was 'pellet'; 2026-10-04 look pass, "more excessive") plus gouts along the slot (registerCutBleed).
    bleed: (a, w, point, incoming) => registerCutBleed(ctx, a, w, 'slug', { point, incoming }),
  });
  // The head split (game-head-split.ts): the axe's head chops open, widen and kill through it. It refuses a head the
  // head damage leaf (built below, read lazily) already holds state for.
  ctx.weapon.headSplit = createHeadSplit(ctx, { headDamaged: a => ctx.weapon.headDamage?.has(a) ?? false });
  // WEAPON SLOT 7 (the axe, game-axe.ts): its own rig on aimRig.
  ctx.weapon.axe = createAxeHarness(ctx, {
    eye: () => eyeOf(ctx.player.player), aimDir: withCtx(ctx, aimDir),
    // 'slug' (spec §3; registerBleed's kinds are pellet | slug | stump, and 'stump' is a severed limb's), plus gouts along
    // the slot (registerCutBleed).
    bleed: (a, w, point, incoming) => registerCutBleed(ctx, a, w, 'slug', { point, incoming }),
    split: ctx.weapon.headSplit,
  });
  // WEAPON SLOT 9 (the chainsaw, game-chainsaw.ts): its own rig on aimRig.
  ctx.weapon.chainsaw = createChainsawHarness(ctx, {
    eye: () => eyeOf(ctx.player.player), aimDir: withCtx(ctx, aimDir), traceMelee: withCtx(ctx, traceMeleeHitFrom),
    // A saw cut's blood: the cut's own gouts along the slot (registerCutBleed), thrown the way the chain runs.
    bleed: (a, w, point, incoming) => registerCutBleed(ctx, a, w, 'slug', { point, incoming }),
    // Flesh off the cut: torn meat in the saw's own pool (game-bleed throwSawFlesh).
    flesh: (a, w, point, chain) => { throwSawFlesh(ctx, a, w, point, chain); },
  });
  // WEAPON SLOT 1 (the spike flail, game-flail.ts): its own rig on aimRig.
  ctx.weapon.flail = createFlail(ctx, {
    eye: () => eyeOf(ctx.player.player),
    aimDir: () => aimDir(ctx),
    bleed: (a, w, point, incoming) => registerBleed(ctx, a, w, 'slug', { point, incoming }),
    // False when the leaf declines (a split head): the flail then stamps its plain crater. With no leaf the hit
    // counts as taken (`?? true`), as it always has: a head hit before the leaf exists stamps nothing.
    headHit: (a, p, d, f) => ctx.weapon.headDamage?.hit(a, p, d, f) ?? true,
    // Read lazily: the chunk spawner that assigns onGoreDispatch is built further down.
    gore: (a, pieces) => ctx.boot.onGoreDispatch?.(a, pieces),
  });
  // The melee head damage model (game-head-damage.ts): the flail's head-region
  // hits climb its ladder. The gore/attach hooks are read lazily — the chunk
  // spawner that assigns them is built further down.
  ctx.weapon.headDamage = createHeadDamage(ctx, {
    headShape,
    crackSkull: (a,at,dir)=>ctx.render.segMeshRenderer?.fractureSkull(a,ctx.render.skeletonSources.get(a)?.sources ?? [],at,dir,'slug') ?? 0,
    gore: (a, pieces) => ctx.boot.onGoreDispatch?.(a, pieces),
    // The brain stage's blood (spec §14: it bleeds less, so the brain is seen). onHeadPop's volumetric burst at
    // HALF its reach: half the spawn radius (0.06, was 0.12), half the radial speed and 40% of the drops, with a
    // gentle bias (0.4 m/s up; was 1.5). The full burst is 74 drops at 2.5-7 m/s in every direction: three
    // frames on it was a 0.3 m red ball exactly around the brain's climb, and it hid the brain
    // (head-4-brain.png). And a PELLET gout, not the slug one (85 near-stationary 6-14 cm drops held at the
    // crown for up to 0.9 s).
    burst: (a, at, dir) => {
      // Sector levels (plan 3b): inside the level, on the body's floor — every burst drop too.
      const seat = seatBurstSpawn(ctx, a, at);
      burstVolume(ctx.vfx.bloodSim, seat.pos, 0.06, [dir[0] * 0.6, 0.4, dir[2] * 0.6], rngStreams.bleed, ctx.boot.nextEmitterStream++,
        { count: 0.4, speed: 0.5 }, seat.seat);
      const l = Math.hypot(dir[0], dir[1] + 0.6, dir[2]) || 1;
      spawnImpactGout(ctx.vfx.bloodSim, 'pellet', seat.pos, [dir[0] / l, (dir[1] + 0.6) / l, dir[2] / l], rngStreams.bleed, ctx.boot.nextEmitterStream++,
        undefined, seat.floorY);
    },
    bleed: (a, w, point, incoming, kind) => registerBleed(ctx, a, w, kind, { point, incoming }),
    attach: (a, prims, pos, opts) => ctx.boot.attachPiece?.(a, prims, pos, opts) ?? { update() {}, dispose() {} },
    // A split head is not head damage's: the flail's ladder and the slug burst both decline it (game-head-split.ts).
    splitOpen: a => ctx.weapon.headSplit?.isOpen(a) ?? false,
    // The modelled brain (game-brain-gib.ts), lit by the level's light list for the room it is thrown in.
    brain: createBrainGib(ctx, { lightsAt: p => ctx.world.levelLightLists.get(roomIdAt(p[0], p[2])) ?? null }),
  });
  // What a gun round does to a zombie's head besides an ordinary wound (game-head-shot.ts): a precisely aimed slug
  // from close to medium range opens the head through the head split, a slug from that range pops a head already
  // split wide; the burst opening stays behind its tuning.
  ctx.weapon.headShot = createHeadShot(ctx, {
    headShape,
    split: ctx.weapon.headSplit,
    headDamaged: a => ctx.weapon.headDamage?.has(a) ?? false,
    opening: (a, point, dir, shot, kind) => ctx.weapon.headDamage?.burst(a, point, dir, shot, kind) ?? false,
    bleed: (a, w, point, incoming) => registerCutBleed(ctx, a, w, 'slug', { point, incoming }),
  });
  // WEAPON SLOT 2's own subtree. Everything the grapeshot owns — the gun, both
  // orb hands, the muzzle flash, the smoke pool, the ejected/loaded cases and
  // its point light — hangs off THIS rather than off aimRig directly, so a
  // weapon switch is ONE transform (drop it out of frame) instead of a
  // per-node flag list that would silently miss whatever gets added next.
  // aimRig keeps the free-aim lean and the walk bob; gunRig carries only the
  // holster travel.
  ctx.weapon.gunRig = new THREE.Group();
  ctx.weapon.gunRig.name = 'gun-rig';
  ctx.weapon.aimRig.add(ctx.weapon.gunRig);
  ctx.weapon.fovRig.add(ctx.weapon.viewModelAnchor);
  camera.add(ctx.weapon.fovRig);
  applyViewmodelFovScale(ctx);
  scene.add(camera);

  // -----------------------------------------------------------------------
  mark('gun-start');
  // GRAPESHOT — the first weapon. View-model (k3 GLB + green orb hands),
  // travelling pellets, wound/sever wiring through the actors, and ballistic
  // chunks for whatever comes off. Fire model per the spec §2 as trimmed by
  // the dispatch brief: click = one barrel, right-click = both, cooldown +
  // camera kick in; break-open reload animation and muzzle smoke are not.
  // -----------------------------------------------------------------------
  const GUN_GLB = '/assets/lab/shorty-double.glb';
  /** Grip-point origin, muzzles down -Y in BLENDER space. The muzzle sits
   *  0.318 m down-barrel of the grip (model script: BMID - BLEN/2). */
  const MUZZLE_LOCAL: [number, number, number] = [0, -0.318, 0];
  /** Pivot parked at the hinge; rotating it about X breaks the action open.
   *  Blender's "muzzles down -Y" becomes +Z after the glTF y-up conversion, so
   *  a POSITIVE x-rotation swings the muzzles DOWN, which is the way a break
   *  action opens. */
  ctx.weapon.hingePivot = null;
  /** The GLB's own muzzle locators, kept so muzzleWorld() can read their LIVE
   *  world position each shot rather than a position sampled once at load. */
  ctx.weapon.muzzleNodes = [];
  /** Driven GLB nodes. Shells and the extractor live INSIDE Barrels, so they
   *  inherit the break rotation and the runtime only ever writes their LOCAL
   *  position -- no rotated basis is computed anywhere. */
  ctx.weapon.shellNodes = [];
  ctx.weapon.breechNodes = [];
  ctx.weapon.extractorNode = null;
  ctx.weapon.topLeverNode = null;
  /** Each shell's seated local position, so the extract slide is a delta. */
  ctx.weapon.shellRestZ = [];
  ctx.weapon.extractorRestZ = 0;
  ctx.weapon.gripHandGroup = null;
  ctx.weapon.foreHandGroup = null;
  ctx.weapon.gunGroup = null;
  ctx.weapon.flashGroup = null;
  ctx.weapon.flashMaterial = null;
  ctx.weapon.flashLight = null;
  ctx.weapon.handMaterial = null;
  /** The loaded arms, for the gate's seam. */
  ctx.weapon.arms = null;
  /** Gun body materials, kept so the finish is tunable at runtime. */
  ctx.weapon.gunMaterials = [];
  const FLASH_VARIANTS = 8;
  ctx.weapon.flashTextures = [];
  const SMOKE_COUNT = 7;
  ctx.vfx.smokePuffs = [];
  ctx.weapon.ejectedShells = [];
  ctx.weapon.loadShells = [];
  /** Where the last spent case was placed, in WORLD space, the moment it was
   *  handed from the extraction slide to the free tumble. Step 5b's proof
   *  that the eject origin is a real chamber mouth: this is asserted against
   *  breechWorld() rather than trusted by construction. */
  ctx.weapon.lastEjectOrigin = null;
  /** Seconds since the last shot, and how many barrels it was. Drives recoil. */
  ctx.weapon.fireAge = Infinity;
  ctx.weapon.fireBarrels = 1;

  // ——— FREE AIM (Realms of the Haunting scheme) ———————————————————————
  // The mouse drives a RETICLE around the viewport; the camera only turns once
  // that reticle pushes past a large central dead zone, and the weapon leans to
  // follow it. Shots go through the reticle, not through screen centre.
  ctx.player.freeAimOn = true;
  ctx.weapon.aim = { x: 0, y: 0 };
  ctx.weapon.yawDeg = 0;
  ctx.weapon.pitchDeg = 0;
  /** Lateral/vertical travel of the whole view model, METRES in camera space.
   *  Smoothed on the same lag as the angles so the gun arrives as one motion
   *  rather than sliding and turning at different rates. */
  ctx.weapon.slideXm = 0;
  ctx.weapon.slideYm = 0;
  /** Metres walked, and the smoothed 0..1 speed envelope. Bob is driven by
   *  DISTANCE so it stays locked to footfalls at any speed. */
  ctx.player.bobDistance = 0;
  ctx.player.bobAmount = 0;
  ctx.player.strafeAmount = 0;
  ctx.player.prevPlayerPos = [0, 0, 0];
  ctx.player.reticleEl = null;
  ctx.player.steerEl = null;
  ctx.weapon.gunReady = false;
  // LOADING SCREEN gate: resolved on BOTH paths below — a failed weapon load
  // still boots the game, and the loader must not hang on it.
  let resolveGunReady: () => void = () => {};
  ctx.weapon.gunReadyPromise = new Promise<void>((r) => { resolveGunReady = r; });
  setLoader(ctx, 'weapon + effects');
  try {
    const gltf = await new GLTFLoader().loadAsync(GUN_GLB);
    // PBR metal is black without something to reflect — this page has no
    // environment and the flesh's hand-written lighting does not apply to a
    // MeshStandardMaterial. Per-material env, kit-overlay style, so the level
    // meshes keep their gallery look.
    const pmrem = new THREE.PMREMGenerator(ctx.boot.handle.renderer);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    gltf.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      for (const mat of Array.isArray(m) ? m : m ? [m] : []) {
        const std = mat as THREE.MeshStandardMaterial;
        if (std.isMeshStandardMaterial) {
          std.envMap = env;
          // The whole point of the new palette is a gun that catches light in a
          // dark dungeon. 0.7 against its private RoomEnvironment was tuned for
          // the old near-black metal.
          std.envMapIntensity = 1.1;
          ctx.weapon.gunMaterials.push(std);
          std.needsUpdate = true;
        }
      }
    });
    ctx.weapon.gunGroup = new THREE.Group();
    ctx.weapon.gunGroup.name = 'grapeshot-k3';
    ctx.weapon.gunGroup.add(gltf.scene);
    // The break is a code-driven rotation of this node about the hinge locator
    // -- the GLB carries no animation. A null here means the export lost its
    // grouping, which must be loud: a silent null would present as a reload
    // animation that plays and moves nothing.
    const barrels = gltf.scene.getObjectByName('Barrels') ?? null;
    const hingeNode = gltf.scene.getObjectByName('Hinge') ?? null;
    if (!barrels || !hingeNode) {
      throw new Error('[sdf-game] shorty-double.glb is missing Barrels/Hinge nodes');
    }
    // Every moving part is a named node. A missing one must be LOUD: silently
    // skipping it presents as a reload that animates and moves nothing, which
    // is precisely the class of bug this whole change exists to remove.
    const need = (n: string): THREE.Object3D => {
      const o = gltf.scene.getObjectByName(n);
      if (!o) throw new Error(`[sdf-game] shorty-double.glb is missing the ${n} node`);
      return o;
    };
    ctx.weapon.shellNodes = [need('Shell_L'), need('Shell_R')];
    ctx.weapon.breechNodes = [need('Breech_L'), need('Breech_R')];
    ctx.weapon.extractorNode = need('Extractor');
    ctx.weapon.topLeverNode = need('TopLever');
    for (const s of ctx.weapon.shellNodes) ctx.weapon.shellRestZ.push(s.position.z);
    ctx.weapon.extractorRestZ = ctx.weapon.extractorNode.position.z;
    // Rotate about the HINGE, not about the barrel node's own origin -- the
    // latter would swing the barrels through the frame. Standard fix: a pivot
    // group parked at the hinge, with the barrels offset back by the same
    // amount, so the group's rotation IS the break.
    ctx.weapon.hingePivot = new THREE.Group();
    ctx.weapon.hingePivot.position.copy(hingeNode.position);
    (barrels.parent ?? gltf.scene).add(ctx.weapon.hingePivot);
    ctx.weapon.hingePivot.add(barrels);
    barrels.position.sub(hingeNode.position);
    // AXIS NOTE: the model script's "muzzles down -Y" is BLENDER space;
    // Blender's Z-up -> glTF Y-up conversion (x,z,-y) lands them at +Z in
    // GLB space, up stays +Y. rotation.y = PI aims +Z down the camera's -Z
    // (forward) with the hammers still on top. (rotation.x = PI/2 pointed
    // the gun at the sky — first live capture caught it.)
    // FPV pose, carried over from the model script's preview constants so the
    // Blender FPV render and the game agree. Yaw cants the barrels toward
    // screen centre so BOTH bores read; pitch lifts the muzzle off the floor.
    ctx.weapon.gunGroup.rotation.y = Math.PI;
    ctx.weapon.gunGroup.rotation.z = THREE.MathUtils.degToRad(GUN_REST.rollDeg);
    ctx.weapon.gunGroup.rotation.x = THREE.MathUtils.degToRad(GUN_REST.pitchDeg);
    ctx.weapon.gunGroup.position.copy(GUN_REST.pos);
    ctx.weapon.gunRig.add(ctx.weapon.gunGroup);
    // DEFERRED G-BUFFER ROUTE (composition review fix): the shorty is an
    // OPAQUE first-person surface — it belongs in the mesh pass (level-only
    // receiver, like the kits) so the shared light stage shades it, not a
    // parallel three lighting pass the deferred frame then overdraws. Its
    // materials are exactly the Standard family the adapter takes (the
    // loader filters to isMeshStandardMaterial), the version-tracking
    // adapter cache is what carries setGunTuning's live mutations into the
    // G-buffer, and castShadow stays FALSE — the shadow factory only casts
    // `castShadow === true` meshes, so routing never puts the viewmodel in
    // the flashlight maps. The flash sprite, smoke and blood stay FORWARD
    // (blended, unregistered).
    if (ctx.boot.deferredApi) ctx.boot.deferredApi.router.register(ctx.weapon.gunGroup, 'mesh', 'level-only');

    // Anchor points come off the GLB itself, so they cannot drift from the
    // weapon when its pose changes -- which is what left the support hand
    // floating unattached instead of gripping the fore-end.
    ctx.weapon.viewModelAnchor.updateMatrixWorld(true);
    {
      const mL = new THREE.Vector3(), mR = new THREE.Vector3();
      if (locatorInView(ctx, gltf.scene, 'Muzzle_L', mL) && locatorInView(ctx, gltf.scene, 'Muzzle_R', mR)) {
        MUZZLE_VIEW.copy(mL).add(mR).multiplyScalar(0.5);
        MUZZLE_VIEW_SIDES[0].copy(mL); MUZZLE_VIEW_SIDES[1].copy(mR);
      }
      const nL = gltf.scene.getObjectByName('Muzzle_L');
      const nR = gltf.scene.getObjectByName('Muzzle_R');
      if (nL && nR) ctx.weapon.muzzleNodes = [nL, nR];
      if (!locatorInView(ctx, gltf.scene, 'Grip_Hand', GRIP_HAND_REST)) {
        GRIP_HAND_REST.set(GUN_REST.pos.x + 0.02, GUN_REST.pos.y - 0.04, GUN_REST.pos.z + 0.05);
      }
      if (!locatorInView(ctx, gltf.scene, 'Fore_Hand', FORE_HAND_REST)) {
        FORE_HAND_REST.set(GUN_REST.pos.x, GUN_REST.pos.y - 0.05, GUN_REST.pos.z - 0.15);
      }
      // Sit the grip hand just off its locator so the fist wraps the wood rather than intersecting the middle of it.
      // (The fore hand is SEATED on the fore-end once the arms load, below.)
      GRIP_HAND_REST.y -= 0.014;
    }
    // THE ARMS. goblin-arm.glb, dressed by game-arms.ts: mottled skin with no
    // glow, a bracer whose steel and brass match the gun, a smartwatch on the
    // left wrist. Each group's origin is the HAND, so the rest positions read
    // off the gun's locators go straight onto it, and aimArm() swings the arm
    // behind the hand toward a fixed elbow without moving the hand.
    ctx.weapon.arms = await loadGoblinArms(GOBLIN_ARM_GLB, { env, envMapIntensity: 1.1 });
    // Clone the poses before aimArm caches scene nodes in userData.
    try {
      const { createPump } = await import('./game-pump');
      ctx.weapon.pump = await createPump(ctx, ctx.weapon.arms, env);
    } catch (error) {
      console.error('[sdf-game] Pump unavailable, keeping the regular loadout', error);
    }
    if (pistol !== 'off') {
      try {
        const { createPistol } = await import('./game-pistol');
        ctx.weapon.pistol = await createPistol(ctx, ctx.weapon.arms, env);
      } catch (error) {
        console.error('[sdf-game] Pistol unavailable', error);
      }
    }
    if (machinegun !== 'off') {
      try {
        const { createMachineGun } = await import('./game-machinegun');
        ctx.weapon.machinegun = await createMachineGun(ctx, ctx.weapon.arms, env);
      } catch (error) {
        console.error('[sdf-game] Machine gun unavailable', error);
      }
    }
    ctx.weapon.handMaterial = ctx.weapon.arms.skin;
    ctx.weapon.gripHandGroup = ctx.weapon.arms.right;
    ctx.weapon.foreHandGroup = ctx.weapon.arms.left;
    ctx.weapon.gripHandGroup.name = 'fpv-hand-grip';
    ctx.weapon.foreHandGroup.name = 'fpv-hand-fore';
    ctx.weapon.gripHandGroup.position.copy(GRIP_HAND_REST);
    ctx.weapon.foreHandGroup.position.copy(FORE_HAND_REST);
    ctx.weapon.gunRig.add(ctx.weapon.gripHandGroup, ctx.weapon.foreHandGroup);
    aimArms(ctx);
    // SEAT THE FORE HAND ON THE FORE-END (seatOnBar): palm up under the wood, the fingers' curl along the barrels with
    // the thumb forward up the left flank, the curl centre on the fore-end's axis at the Fore_Hand locator. Its rest
    // position and base roll are then that seat, so the reload, the recoil carry and aimArms all start from it.
    {
      const bar = new THREE.Vector3(), bL = new THREE.Vector3(), bR = new THREE.Vector3();
      if (locatorInView(ctx, gltf.scene, 'Fore_Hand', bar) && locatorInView(ctx, gltf.scene, 'Breech_L', bL)
        && locatorInView(ctx, gltf.scene, 'Breech_R', bR)) {
        bar.add(FORE_BAR_OFFSET);
        const toMuzzle = MUZZLE_VIEW.clone().sub(bL.add(bR).multiplyScalar(0.5)).normalize();
        const down = FORE_HAND_DORSAL.clone();
        const settled = seatOnBar(ctx.weapon.foreHandGroup, bar, toMuzzle, -1, (dorsal) => {
          FORE_HAND_DORSAL.copy(dorsal ?? down); aimArms(ctx);
        });
        FORE_HAND_DORSAL.copy(settled);
        FORE_HAND_REST.copy(ctx.weapon.foreHandGroup.position);
      }
    }
    // DEFERRED G-BUFFER ROUTE: the goblin arms are opaque Standard-material
    // surfaces (skin, bracer, watch screen — game-arms.ts) — same route as
    // the gun, same receiver, same castShadow reasoning.
    if (ctx.boot.deferredApi) {
      ctx.boot.deferredApi.router.register(ctx.weapon.gripHandGroup, 'mesh', 'level-only');
      ctx.boot.deferredApi.router.register(ctx.weapon.foreHandGroup, 'mesh', 'level-only');
    }

    // SHOTGUN CASES. Red hull, brass head -- the read the owner asked for.
    // Four meshes, all built now: two thrown out of the breech on the eject
    // beat, two carried up by the support hand and seated on the load beat.
    const hullGeo = new THREE.CylinderGeometry(0.0165, 0.0165, 0.049, 12);
    const headGeo = new THREE.CylinderGeometry(0.0172, 0.0172, 0.021, 12);
    const hullMat = new THREE.MeshStandardMaterial({ color: 0xa8231d, roughness: 0.55 });
    const headMat = new THREE.MeshStandardMaterial({ color: 0xb08d3a, roughness: 0.35, metalness: 0.9 });
    function makeShell(name: string): THREE.Group {
      const g = new THREE.Group();
      g.name = name;
      const hull = new THREE.Mesh(hullGeo, hullMat);
      hull.position.y = 0.0105;
      const head = new THREE.Mesh(headGeo, headMat);
      head.position.y = -0.0245;
      g.add(hull, head);
      // Orientation is written every frame from the live bore basis (hull +Y
      // onto -out); nothing here is a resting pose.
      g.visible = false;
      return g;
    }
    for (let i = 0; i < 2; i++) {
      const e = makeShell(`shell-eject-${i}`); ctx.weapon.ejectedShells.push(e); ctx.weapon.gunRig.add(e);
      const l = makeShell(`shell-load-${i}`); ctx.weapon.loadShells.push(l); ctx.weapon.gunRig.add(l);
      // DEFERRED G-BUFFER ROUTE: the shells are OPAQUE Standard meshes (red
      // hull, brass head) — level-only like the rest of the viewmodel. They
      // fly and tumble through the forward-composited frame, so this route
      // is also what makes them depth-test against the presented scene
      // (walls occlude a shell that landed behind it).
      if (ctx.boot.deferredApi) {
        ctx.boot.deferredApi.router.register(e, 'mesh', 'level-only');
        ctx.boot.deferredApi.router.register(l, 'mesh', 'level-only');
      }
    }

    // Both shotguns share a pool under the aim rig, independent of which
    // weapon is holstered. Each burst follows the active bore through recoil.
    for (let i = 0; i < FLASH_VARIANTS; i++) {
      const tex = new THREE.DataTexture(powderPixels(128, 17 + i * 31), 128, 128, THREE.RGBAFormat);
      tex.needsUpdate = true;
      ctx.weapon.flashTextures.push(tex);
    }
    // PER-BARREL FLAME JETS (game-muzzle-flash.ts): core, flame tongue, fireball
    // and sparks at EACH bore, placed every frame from the live muzzle nodes so
    // they ride the recoil. The group is overlay-sorted on top of the gun and
    // draws with depthTest off, like the single star it replaces.
    ctx.weapon.flashGroup = buildMuzzleFlash(ctx.weapon.flashTextures);
    ctx.weapon.aimRig.add(ctx.weapon.flashGroup);
    ctx.weapon.flashMaterial = null;

    // SMOKE. A small pool of soft puffs released at the muzzle, drifting up and
    // out while they expand and fade. No particle system exists on this page;
    // this is the same billboard-pool fallback fpv-view.ts uses for bursts.
    const smokeTex = new THREE.DataTexture(smokePixels(128), 128, 128, THREE.RGBAFormat);
    smokeTex.needsUpdate = true;
    for (let i = 0; i < SMOKE_COUNT; i++) {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(0.16, 0.16),
        new THREE.MeshBasicMaterial({
          map: smokeTex, transparent: true, opacity: 0, depthWrite: false,
          color: 0x9a938c,
        }),
      );
      m.visible = false;
      ctx.vfx.smokePuffs.push({ mesh: m, age: Infinity, vel: new THREE.Vector3(), roll: 0 });
      ctx.weapon.aimRig.add(m);
    }

    // MUZZLE FLASH -- level half. Allocated ONCE at intensity 0 and only ever
    // modulated: adding or removing a light at runtime forces a TSL shader
    // recompile, which would hitch on every trigger pull. Range and power are
    // both up from the first pass, which the owner reported as barely lighting
    // its surroundings.
    ctx.weapon.flashLight = new THREE.PointLight(0xffe7bb, 0, FLASH_LIGHT.range, FLASH_LIGHT.decay);
    // The deferred coordinator's muzzle candidate reads this (live closure) —
    // its own light entry, never a replay into the body flashlight uniforms.
    ctx.weapon.muzzleLight = ctx.weapon.flashLight;
    // A little AHEAD of the bores, so it throws light down the room instead of
    // mostly onto the gun's own barrels.
    ctx.weapon.flashLight.position.set(MUZZLE_VIEW.x, MUZZLE_VIEW.y, MUZZLE_VIEW.z - 0.10);
    // ON THE AIM RIG, NOT THE GUN RIG (weapon-switch stall, 2026-09-20).
    // stepWeaponSlots hides gunRig at the holster point, and a hidden parent
    // drops this light from the VISIBLE set — which re-keys the LightsNode and
    // rebuilds every lit material's pipeline (the explosion-pool trap again).
    // A gameplay recording showed a 115-445 ms frame exactly 166 ms after every
    // switch to/from the shotgun. stepMuzzleFlash tracks the live bore in aim space.
    ctx.weapon.aimRig.add(ctx.weapon.flashLight);
    // The level's light lists were built before this light existed.
    refreshLevelLights(ctx);
    // …and so were the flail's and the axe's own lists (viewmodel-lights.ts OWN LIGHT LIST).
    ctx.weapon.flail?.refreshLights();
    ctx.weapon.axe?.refreshLights();
    ctx.weapon.chainsaw?.refreshLights();
    ctx.weapon.pump?.refreshLights();
    ctx.weapon.pistol?.refreshLights();
    ctx.weapon.machinegun?.refreshLights();
    // …and the gun, the arms and the shells take the near-light list from here on (viewmodel-lights.ts).
    lightHeldMeshes(ctx);
    ctx.weapon.gunReady = true;
    resolveGunReady();
    mark('gun-ready');
  } catch (err) {
    console.error('[sdf-game] gun model failed to load — firing still works', err);
    resolveGunReady();
    mark('gun-ready');
  }

  // Start on the shotgun when it is owned; a melee-only loadout (Night Train,
  // the Wake) starts with the flail in hand instead of empty hands. (The loop
  // runtime ownsSlot reads is built long before this point.)
  ctx.weapon.slotState = makeWeaponSlotState(
    !ownsSlot(ctx, 'shotgun') && ownsSlot(ctx, 'flail') ? 'flail' : 'shotgun');
  // Art pass only: asset/material compilation is opt-in and the start-slot rule above remains the default.
  if (params.get('launcher') === '1') {
    ctx.weapon.launcher = await createLauncherView(ctx);
    ctx.weapon.slotState = makeWeaponSlotState('launcher');
    ctx.weapon.launcher.updateRig();
  } else if (pistol === 'start' && ctx.weapon.pistol) {
    ctx.weapon.slotState = makeWeaponSlotState('pistol');
  } else if (machinegun === 'start' && ctx.weapon.machinegun) {
    ctx.weapon.slotState = makeWeaponSlotState('machinegun');
  } else if (params.get('pump') === '1' && ownsSlot(ctx, 'pump')) {
    ctx.weapon.slotState = makeWeaponSlotState('pump');
  }
}
