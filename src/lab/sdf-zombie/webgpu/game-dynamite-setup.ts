// src/lab/sdf-zombie/webgpu/game-dynamite-setup.ts
//
// Set up dynamite props, impulse queues, explosion effects and the blast pass.

import * as THREE from 'three/webgpu';
import { flashPixels, smokePixels } from './flash-sprite';
import type { GameContext } from './game-context';
import { parseFloatParam } from './boot-params';
import { explosionRadiusM } from '../explosion-aoe';
import type { FlightState } from '../dynamite-flight';
import { parseBlastFx } from '../blast-fx';
import { createBurstLayer, createStickProp, type StickProp } from './fpv-view';
import { createExplosionVfx } from './explosion-vfx';
import { defaultsFrom as dynamiteDefaults } from './dynamite-panel';
import { setShotFix, shotFixOn } from '../body-field';
import { goreSpreadOn, setGoreSpread } from '../gore-spread';
import { meatPoolOn, setMeatPool } from '../meat-pool';
import { seedUploadOn, setSeedUpload } from '../seed-band';
import { setProbeCapEnabled } from '../damage';
import { applyBlastFx } from './game-dynamite-tuning';
import { newBlastProfile } from './game-gib-spawn';
import { BUNDLE_HOLD, BURST_SLOTS } from './game-weapon-rig';

export function setupDynamite(ctx: GameContext, params: URLSearchParams, mark: (name: string) => void): void {
  /** How many bundles may be in the air at once — and therefore how many prop
   *  instances exist (1 held + the rest in flight). Small on purpose: this is a
   *  tuning tool, not a grenade-spam simulator. */
  const MAX_BUNDLES = 4;

  ctx.vfx.cook = { phase: 'idle', phaseAt: 0, cookStart: 0 };
  /** The cook clock in SIM seconds, advanced by tick(dt) — not a wall clock,
   *  so a frozen/render-locked capture cannot advance the fuse behind its own
   *  back. */
  ctx.dynamite.now = 0;
  // One-frame input edges, consumed by the next tick.
  ctx.dynamite.press = false;
  ctx.dynamite.release = false;
  /** 0..1 charge of the live cook, for the HUD. */
  ctx.dynamite.charge = 0;

  /** Prop pool. The HELD one is parented to `bundleRig` (inside aimRig, so it
   *  rides the free-aim lean and the walk bob); a thrown one is moved to the
   *  scene root and posed in WORLD space from its flight state. */
  ctx.bake.bundleProps = [];
  ctx.bake.bundleRig = new THREE.Group();
  ctx.bake.bundleRig.name = 'bundle-rig';
  ctx.bake.bundleReady = false;
  {
    const errs: string[] = [];
    for (let i = 0; i < MAX_BUNDLES; i++) {
      try {
        const p = createStickProp();
        p.object.visible = false;
        ctx.bake.bundleProps.push(p);
      } catch (e) { errs.push(String(e)); }
    }
    if (errs.length > 0) console.error('[sdf-game] dynamite prop pool:', errs.join(' | '));
    ctx.bake.bundleRig.position.copy(BUNDLE_HOLD.pos);
    ctx.bake.bundleRig.rotation.copy(BUNDLE_HOLD.rot);
    (ctx.weapon.aimRig ?? ctx.weapon.viewModelAnchor).add(ctx.bake.bundleRig);
    ctx.bake.bundleReady = ctx.bake.bundleProps.length > 0;
  }

  /** The prop currently IN HAND, or null while the bundle it became is in the
   *  air. This is deliberately NOT `bundleProps[0]`: after a throw that very
   *  object belongs to the flight, and drawing it in the rig as well would put
   *  a second bundle in the player's hand. */
  ctx.weapon.heldProp = ctx.bake.bundleProps[0] ?? null;
  // `bundleRig.visible` is the gate for the whole in-hand model, so the prop's
  // OWN flag must stay true: setting it false here made the held bundle
  // invisible from boot until the first throw cycle happened to re-acquire one
  // (owner report, 2026-09-10: "after like the first 2 throws i dont see the
  // dynamite"). One gate, not two.
  if (ctx.weapon.heldProp) { ctx.bake.bundleRig.add(ctx.weapon.heldProp.object); ctx.weapon.heldProp.object.visible = true; }
  /** Props not in hand and not in flight. */
  ctx.bake.spareBundles = ctx.bake.bundleProps.slice(1);

  /** A bundle in the air. `prop` is null when more bundles are flying than the
   *  pool can draw — the SIM is never dropped, only the drawing of it. */
  interface LiveBundle { state: FlightState; prop: StickProp | null }
  ctx.bake.liveBundles = [];
  /**
   * THE STAGED RELEASE'S QUEUE — the impulses a gib has NOT applied yet.
   *
   * A piece is born with ZERO velocity and sits at the body's own posed
   * transform; its concussion velocity arrives `frame` frames later, and the
   * frame is later the further the piece is from the blast. That is the whole
   * mechanism behind dev-note §3(a)/(b): the frame the bundle goes off shows
   * the BODY's silhouette in place — the pieces are co-located with it, so the
   * substitution is invisible — and the body then comes apart outward from the
   * epicentre over `gibStaggerFrames` frames instead of being replaced in one.
   *
   * It is a few frames of state, not new geometry, and it is drained in the
   * same fixed step that integrates the chunks (see stepPendingGibImpulses). */
  ctx.gibs.pendingGibImpulses = [];
  /**
   * BODIES IN THEIR RUPTURE WINDOW, waiting to become pieces. A gibbed body is
   * NOT retired at the blast any more: it stays in the world, drawn with its
   * planned regions separating, for `gibTearSec`, and the pieces are spawned
   * when its own window closes. The actor owns that clock (see
   * ZombieActor.beginTear); this queue remembers the plan and where to release.
   * The plan is prepared ONCE here and handed BOTH to the visualization (via
   * beginTear) and to `gibActor` at release, so the drawn regions and the
   * spawned chunks cannot disagree.
   */
  ctx.gibs.pendingGibs = [];
  // `?fxlight=K` scales BOTH peaks together — the owner tunes "how much does the
  // room light up" as one number, and scaling only one side would let the walls
  // and the bodies disagree about the blast's brightness.
  ctx.lighting.fxLightScale = parseFloatParam(params.get('fxlight'), { min: 0, max: 4 }) ?? 1;
  /** How far the blast's light reaches (the soft room-fill component): see the
   *  panel's `light reach` row and LIGHT_FILL_REF_M. 0 = the pure point light. */
  ctx.vfx.spread = parseFloatParam(params.get('fxspread'), { min: 0, max: 3 }) ?? 1.2;
  // ?woundcap=0 restores the uncapped flesh probe (see damage.ts probeFlesh):
  // the A/B control for the wound-stamping cost, settable per boot so the two
  // arms can be measured interleaved rather than across runs.
  setProbeCapEnabled(params.get('woundcap') !== '0');
  // ?shotfix=0 restores the full CPU body folds on the shot path (body-field.ts: the pellet trace and the wound probes).
  setShotFix(shotFixOn(location.search));
  // ?gorespread=0 restores the gore in the hit frame and drops the boot gore warm (gore-spread.ts, game-gore-spread.ts).
  setGoreSpread(goreSpreadOn(location.search));
  // ?meatpool=0: a new torn-meat mesh a chunk (meat-pool.ts). ?seedupload=0: the shutter seed uploaded whole every
  // frame (seed-band.ts, seed-upload.ts).
  setMeatPool(meatPoolOn(location.search));
  setSeedUpload(seedUploadOn(location.search));
  /** Live explosions lighting something, newest last. Bounded by the pool. */
  ctx.vfx.explosionLights = [];

  // Telemetry for the tuning pass — read back through __sdfGame.dynamite().
  ctx.dynamite.thrown = 0;
  ctx.dynamite.detonations = 0;
  ctx.dynamite.gibbed = 0;
  ctx.dynamite.gibPieces = 0;
  /** DIAGNOSTIC (temporary): what the pre-tear window's drain did, so a census
   *  that disagrees with it says WHICH side is wrong. */
  ctx.dynamite.scheduledGibBodies = 0;
  ctx.dynamite.scheduledGibPieces = 0;
  ctx.dynamite.lastBlastMs = 0;
  /** THE RADIUS THE LAST BLAST ACTUALLY RESOLVED AT. The `detonate` seam used
   *  to return `explosionRadiusM()` — the reference CONSTANT — so the radius a
   *  rig read back could never move no matter what was tuned, and the new
   *  `?aoesize` slider looked inert to every instrument in the repo while it
   *  was in fact working. The gate caught it; this is the honest readback. */
  ctx.dynamite.lastRadiusM = explosionRadiusM();
  /** Pieces a gib had to leave OUT because the view pool was full — the number
   *  that says whether ?maxchunks needs raising for what is on screen. */
  ctx.dynamite.lastGibDropped = 0;
  /** Which piece SHAPE the last body got (see gibActor's tiers) and how many
   *  pieces it actually spawned — the two numbers the census cannot infer. */
  ctx.dynamite.lastGibTier = 'parts';
  /** EVERY body's tier for the last blast, in the order they were gibbed —
   *  because "what did the owner actually see" is a question about ALL of them,
   *  and a single last-body field answers it wrongly: a five-body blast in the
   *  arena gives the first body `parts` and the rest the cheap rungs, and only
   *  the log shows that. Cleared at the top of each detonation. */
  ctx.dynamite.gibTierLog = [];
  ctx.dynamite.lastGibSpawned = 0;
  ctx.dynamite.lastGibParts = [];
  ctx.dynamite.lastGibHeld = 0;
  ctx.dynamite.bloodOrphans = 0;

  // -----------------------------------------------------------------------
  mark('detonation-start');
  ctx.dynamite.blastProfile = newBlastProfile(ctx);

  // -----------------------------------------------------------------------
  mark('burst-start');
  ctx.vfx.burstTex = new THREE.DataTexture(flashPixels(64, 11), 64, 64);
  ctx.vfx.burstTex.needsUpdate = true;
  ctx.vfx.smokeBurstTex = new THREE.DataTexture(smokePixels(64), 64, 64);
  ctx.vfx.smokeBurstTex.needsUpdate = true;
  interface BurstSlot {
    core: THREE.Sprite; halo: THREE.Sprite; smoke: THREE.Sprite;
    age: number; life: number; h: number;
  }
  ctx.weapon.burstSlots = [];
  for (let i = 0; i < BURST_SLOTS; i++) {
    const core = new THREE.Sprite(new THREE.SpriteMaterial({
      map: ctx.vfx.burstTex, color: new THREE.Color(7, 4.4, 1.9), transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthTest: true, depthWrite: false, toneMapped: false,
    }));
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: ctx.vfx.burstTex, color: new THREE.Color(2.2, 0.62, 0.14), transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthTest: true, depthWrite: false, toneMapped: false,
    }));
    const smoke = new THREE.Sprite(new THREE.SpriteMaterial({
      map: ctx.vfx.smokeBurstTex, color: new THREE.Color(0.22, 0.20, 0.185), transparent: true, opacity: 0,
      depthTest: true, depthWrite: false, toneMapped: false,
    }));
    for (const s of [core, halo, smoke]) { s.visible = false; ctx.vfx.characterEffects.scene.add(s); }
    ctx.weapon.burstSlots.push({ core, halo, smoke, age: Infinity, life: 0.55, h: 1 });
  }
  ctx.weapon.burstCursor = 0;

  /**
   * One frame of the slot machine and the holster travel it drives.
   *
   * `slotLowerAmount` is TOTAL (see the module): the gun is at 1 whenever the
   * dynamite is up and vice versa, so each model's transform is one multiply
   * and neither needs to know which phase the switch is in.
   */
  // ——— THE PROCEDURAL EXPLOSION (stage 3) ————————————————————————————————
  // The stand-in above draws an explosion that is merely VISIBLE; this is the
  // real one: webgpu/explosion-vfx.ts's GPU fireball / smoke / ember / ring,
  // whose look is generated in TSL node graphs rather than sampled from an
  // atlas. Four draw calls in total however many bursts are live (each layer is
  // one dynamic geometry refilled in world space), and it is routed into
  // characterEffects.scene for the same reason the tracers are: that scene
  // renders after the SDF composite against the finished depth buffer, so the
  // composite cannot erase the burst while bodies still occlude it.
  //
  //   ?explosionfx=procedural (default) | standin
  // so the two can be A/B'd without a rebuild and the stand-in keeps its job as
  // the control it was written to be.
  //   ?explosionfx=procedural (default) | atlas | standin
  // `atlas` is the extracted Blood SEQ flipbook — the dev-placeholder art the
  // OWNER asked to keep available while the procedural burst is still finding
  // its shape ("we can also use the placeholder sprite animation for now if its
  // an issue"). It is the authentic mushroom, and it is the reference the
  // procedural path has to match. DEV ONLY: those tiles are gitignored, never
  // committed and never shipped, and the layer falls back to the procedural
  // discs when they are absent (a fresh clone without scripts/link-dev-assets.sh).
  ctx.vfx.mode = params.get('explosionfx') ?? 'procedural';
  ctx.vfx.explosionVfx = null;
  ctx.vfx.burstLayer = null;
  if (ctx.vfx.mode === 'atlas') {
    ctx.vfx.burstLayer = createBurstLayer(ctx.vfx.characterEffects.scene);
  } else if (ctx.vfx.mode !== 'standin') {
    try {
      ctx.vfx.explosionVfx = createExplosionVfx();
      // The owner's size/smoke calls, applied as DEFAULTS rather than left to a
      // caller: a burst that hides the gib is the wrong default whatever the
      // module's own taste is. Three of the four stay overridable (?fxsmoke
      // ?fxlife ?fxgain) and live via __sdfGame.setExplosionFxTuning().
      //
      // `fireScale` IS DELIBERATELY NOT ONE OF THEM. It is the module's own
      // multiplier on the burst's half-height, and `scaleBurstVisual` below
      // already carries the owner's `?fxsize` into that same half-height — so
      // setting both applied `fxSize` TWICE to the procedural path only
      // (0.42 × 0.42 × heightM) while the atlas path took it once. At the
      // shipped knobs that made the procedural burst 0.69 m tall against the
      // atlas quad's 1.65 m: `?explosionfx=atlas` is the reference the plume is
      // supposed to be matched against, and a 2.38x size mismatch is not a
      // comparison. One multiplier, all three modes.
      ctx.vfx.explosionVfx.setTuning({
        smokeOpacity: ctx.vfx.smoke, lifeSec: ctx.vfx.life, gain: ctx.vfx.gain,
        // THE SHAPE SWITCH IS FOUR SETTINGS, NOT ONE. `plumeMix` alone blends
        // the envelope terms, and measured through the differential capture it
        // barely moved the silhouette (cap/stem 20.6 against 21.8): the fire's
        // CAP ROLE is what puts mass up top, and that is a separate knob. An
        // A/B that does not move the number it exists to compare is not an A/B.
        plumeMix: ctx.vfx.plume,
        fireCapShare: ctx.vfx.plume,
        capFlatten: parseFloatParam(params.get('capflat'), { min: 0, max: 1 }) ?? dynamiteDefaults().capflat,
        capFireFlatten: Math.min(1, 0.5 + (parseFloatParam(params.get('capflat'), { min: 0, max: 1 }) ?? dynamiteDefaults().capflat) * 0.25),
      });
      ctx.vfx.characterEffects.scene.add(ctx.vfx.explosionVfx.object);
    } catch (e) {
      // Fail OPEN to the stand-in rather than take the page down: a node graph
      // this GPU cannot compile is a look problem, not a reason to have no
      // explosion at all.
      console.error('[sdf-game] explosion-vfx unavailable, using the stand-in:', e);
      ctx.vfx.explosionVfx = null;
    }
  }
  // THE EXPLOSION PASS (blast-fx.ts, `?blastfx=depth,front,timing`; `none` = the old look).
  applyBlastFx(ctx, parseBlastFx(params.get('blastfx')));
}
