// src/lab/sdf-zombie/webgpu/game-gib-settings.ts
//
// Apply the gib, chunk, tearing and explosion settings from the game URL.

import type { GameContext } from './game-context';
import { parseFloatParam, parseIntParam } from './boot-params';
import { TEAR_TUNING } from '../gib-tear';
import { GIB_SWITCH_TEAR_SEC, parseGibSwitch } from '../gib-switch';
import { setCarveProbeCapEnabled } from '../damage';
import { GIB_SPRITE_TUNING } from './gib-sprite-pieces';
import { MAX_CHUNK_BUDGET } from './game-dynamite-tuning';

export function applyGibSettings(ctx: GameContext, params: URLSearchParams): void {
  // A full-body gib can create 19–20 pieces in one call. A pool smaller than
  // that visibly recycles the first pieces before the frame is drawn.
  // The URL seeds the live settings exposed in the dynamite panel.
  ctx.bake.maxChunks = parseIntParam(params.get('maxchunks'), { min: 1, max: MAX_CHUNK_BUDGET }) ?? 64;
  // GIBS ARE NOT BODIES. The resolver's concussion launch is tuned for DUDES
  // (EXPLOSION_LAUNCH.velocityScale 0.028 on impulse 900 = ~25 m/s point-blank,
  // "a survivor crosses the room"), and firing CHUNKS at that speed threw them
  // out of an 8-16 m room before a single frame could be read — owner: "i cannot
  // see the gibs its like they are launched at such a high velocity i barely even
  // see them... they are supposed to explode and rain down". Chunks are small and
  // light; this scales the launch. The resolver's upwardBias and its 6 m/s
  // vertical floor are kept, so a slow piece still POPS UP and falls back —
  // which is what "rain down" means.
  ctx.gibs.velScale = parseFloatParam(params.get('gibvel'), { min: 0, max: 2 }) ?? 0.35;
  // CLUSTERS BY DEFAULT (2026-09-10, owner look pass). `pieces` (gibAllPieces)
  // makes ONE CHUNK PER ADDITIVE PRIM and, by that function's own design, gives
  // each one `bones: []` — a single-prim fragment has no bone that matches it
  // without splitting the bone. So the default shipped as: 19-20 small blobs,
  // no bones, and a 20-deep bake queue. The owner's read was exactly that —
  // "when a zombie SDF body gibs it turns into like weird lil balls but it
  // should keep the body part shapes... another thing is there are no bones".
  //
  // `clusters` (gibAll) is one chunk per LIMB, carrying that cluster's live BONE
  // prims: arm, forearm, thigh, shin, head, torso — body-part shapes, with
  // skeletons, at ~6 views instead of 20. It is both the better look and the
  // cheaper one, which is rare enough to take. `?gib=pieces` keeps the fine
  // confetti for comparison; the real answer for "lots of small chunks WITH
  // shape and bones" is pre-baked part meshes (see the dev-note).
  //
  // `parts` IS THE DEFAULT SINCE 2026-09-11 (gib-parts.ts). BOTH modes above
  // were rejected by the owner in one review — "it just breaks into like tubes
  // (arms and legs) and orbs (torso) which doesnt really read as gibs" plus "i
  // still dont see anything bone related like idk rib cage or something" — and
  // the two modes ARE those two complaints: clusters is one tube per limb and
  // one orb per torso; pieces is bone-free confetti. `parts` splits the torso
  // three ways, every limb at its joint, and releases the authored skeleton as
  // its own bone-only chunks. The old modes stay as A/B controls in the knobs
  // (`?gib=clusters` is the cheap one, for a cost comparison).
  ctx.gibs.param = params.get('gib');
  ctx.gibs.mode =
    ctx.gibs.param === 'pieces' || ctx.gibs.param === 'clusters' ? ctx.gibs.param : 'parts';
  /**
   * HOW A PIECE IS DRAWN — `?gibrender=sprite` swaps the marched SDF piece for a
   * billboard cut from our own rendered zombie (`public/assets/lab/gore/`).
   *
   * ORTHOGONAL TO `?gib=` ON PURPOSE, and that is the whole design: `gibMode`
   * chooses the piece SET (which chunks leave the body, from which module), and
   * this chooses what each chunk looks like on screen. The two never have to
   * agree, so every piece set stays available to compare against the sprites and
   * the blast's shape logic is untouched — a sprite piece is the SAME `Chunk`
   * state, stepped by the SAME `stepChunk`, with the same stagger, the same
   * settle rule and the same impulse release.
   *
   * DEFAULT IS `march`: this ships OPT-IN. Nothing about the shipped look
   * changes until the owner has seen the paired numbers and said so.
   */
  // `?gibrender=carve` is the third mode: pieces are REAL MESHES carved from the
  // archetype's own body, cut on a nearest-bone-group Voronoi so the boundaries
  // land at joints (see webgpu/gib-carve.ts) — not marched SDF and not
  // billboards. NB the bones are NOT in that field: `sdBody` skips op 'bone'
  // outright, so the skeleton shows on a cut as MATERIAL (goreKind), not as
  // silhouette. An earlier version of this comment claimed otherwise.
  ctx.gibs.renderParam = params.get('gibrender');
  ctx.gibs.renderMode =
    ctx.gibs.renderParam === 'sprite' ? 'sprite'
      : ctx.gibs.renderParam === 'carve' ? 'carve'
        : ctx.gibs.renderParam === 'march' ? 'march' : 'assets';
  /** Slabs per cluster for the carved library — the GRANULARITY dial. */
  // 1 SINCE THE ANATOMICAL PARTITION (2026-09-11): `cells` used to mean slabs per
  // CLUSTER, where 3 was the owner's "more granular" ask; it now means
  // SUBDIVISIONS OF AN ANATOMICAL PART, and 1 is one piece per bone group — a
  // forearm, a shin, a skull. Leaving it at 3 cut every part into three again and
  // put back exactly the abstraction the partition was written to remove
  // ("they read a little too abstract ... should at least somewhat resemble
  // pieces from the character"). `?gibcarvecells=2+` trades it back for gore.
  ctx.gibs.carveCells = parseIntParam(params.get('gibcarvecells'), { min: 1, max: 8 }) ?? 1;
  ctx.gibs.carveCellSize = parseFloatParam(params.get('gibcarvecell'), { min: 0.005, max: 0.05 }) ?? 0.01;
  /** Domain scale for the settled piece's detail noise — the march uses 22 and
   *  that is WRONG HERE. `fbm` sums octaves at 4x and 9x, so 22 lands them at
   *  1.1 cm and 5 mm; the bake's cells are 1 cm, so the fine octave is sub-facet
   *  and aliases into speckle ("little dots ... like glitter"). At 7 the octaves
   *  are 3.6 cm and 1.6 cm — the finest is still ~1.6 cells, which is the
   *  smallest a vertex-normal mesh can carry without sparkling. */
  const CHUNK_DETAIL_FREQ = 7;
  /** How hard the same field pushes the ALBEDO, +/- this fraction. Normal
   *  perturbation alone reads as low contrast on a mesh; the living skin's
   *  contrast is mostly colour. */
  const CHUNK_DETAIL_ALBEDO = 0.28;
  /** Override for the settled piece's micro-detail amplitude; null = follow the
   *  live creature's `surfCfg2.y` through CHUNK_DETAIL_GAIN. See the per-frame
   *  push and `setChunkDetail`. */
  ctx.bake.detailOverride =
    parseFloatParam(params.get('chunkdetail'), { min: 0, max: 1 }) ?? null;
  /** Live twins of CHUNK_DETAIL_FREQ / CHUNK_DETAIL_ALBEDO. Both are LOOK
   *  judgements — how coarse the grain should be, and how much of the contrast
   *  should be colour rather than relief — so both sweep without a reload. */
  ctx.bake.detailFreq = parseFloatParam(params.get('chunkdetailfreq'), { min: 0.5, max: 64 })
    ?? CHUNK_DETAIL_FREQ;
  ctx.bake.detailAlbedo = parseFloatParam(params.get('chunkdetailalbedo'), { min: 0, max: 1.5 })
    ?? CHUNK_DETAIL_ALBEDO;
  ctx.gibs.spriteLiveCap = parseIntParam(params.get('gibspritelive'), { min: 1, max: 512 })
    ?? GIB_SPRITE_TUNING.liveCap;
  ctx.gibs.spriteRestCap = parseIntParam(params.get('gibspriterest'), { min: 0, max: 512 })
    ?? GIB_SPRITE_TUNING.restCap;
  ctx.gibs.spriteSizeScale = parseFloatParam(params.get('gibspritesize'), { min: 0.2, max: 3 })
    ?? GIB_SPRITE_TUNING.sizeScale;
  // WHICH BONE GROUPS A BLAST RELEASES. `all` is the eleven rigid groups
  // (skull, cage, pelvis, eight long bones); `core` is the three torso masses
  // plus the skull — the A/B for what the skeleton costs; `off` is the
  // flesh-only control. `bone.cage` alone is 31 bone prims in ONE chunk, so
  // this is the first knob to reach for if a blast's cost spikes.
  ctx.gibs.bonesParam = params.get('gibbones');
  // CORE BY DEFAULT (2026-09-15, owner's call). `all` releases the eleven rigid
  // groups; `core` is the three torso masses plus the skull. Bones are the
  // expensive half of a gib and they NEVER BAKE — a bone piece is a marched
  // chunk for as long as it exists, while flesh retires to a static mesh a
  // second or two after it lands — so the eight long bones are eight permanent
  // marched chunks holding view slots the flesh could have used. `?gibbones=all`
  // restores the full skeleton; `off` is the flesh-only control.
  ctx.gibs.bones =
    ctx.gibs.bonesParam === 'off' ? 'off' : ctx.gibs.bonesParam === 'all' ? 'all' : 'core';
  // THE STAGED RELEASE (dev-note §3a/b). Every piece spawns AT ITS CURRENT
  // POSED TRANSFORM WITH ZERO VELOCITY, so the frame the blast lands shows the
  // BODY's silhouette in place instead of a substitution, and the pieces then
  // go over this many frames, NEAREST THE BLAST FIRST — which is what reads as
  // the blast ripping outward through the body rather than a swap. 1 disables
  // the stagger (everything leaves on the blast frame) and is the A/B control.
  ctx.gibs.staggerFrames = parseIntParam(params.get('gibstagger'), { min: 1, max: 8 }) ?? 3;
  /**
   * GIB LAUNCH DISTRIBUTION (2026-09-16 task 3). Default `notblood` is the
   * source-derived independent spread + one shared body shove (gib-launch.ts).
   * `?giblaunch=radial` restores the OLD per-piece `concussionVelocity(at,
   * g.origin, ...)` — a labelled A/B CONTROL for normal-speed review, not a
   * supported gameplay mode. It exists because the owner's report ("pieces
   * cluster too much") can only be judged against the thing that clustered.
   */
  ctx.gibs.launchMode = params.get('giblaunch') === 'radial' ? 'radial' : 'notblood';
  // DOES A BODY THIS BLAST IS ABOUT TO GIB GET THE 16 WOUNDS STAMPED ON IT?
  //
  // No. The gibbed branch below takes `gibActor` and `continue`s, so those
  // wounds are stamped, carried through the meter arithmetic and never read —
  // and measured in the arena the wound phase is the blast's dominant cost
  // (18.1 of a 22.0 ms resolve with 5 bodies in range). `?gibwounds=1`
  // restores the old behaviour as the A/B; `setGibWounds` is the live seam so
  // the two arms can be alternated INSIDE ONE BOOT, which is the only way an
  // A/B on this machine is a measurement at all.
  ctx.gibs.wounds = params.get('gibwounds') === '1';
  // The carve probe's cap, the OTHER half of the wound cost: `?carvecap=0`
  // restores the uncapped march. Separate from `?woundcap` (the rim probe's)
  // because the two probes have different consumers — the rim's is thresholded
  // and was capped in the first pass, the carve's feeds a continuous depth and
  // is capped at the point where the shader's slab stops binding.
  setCarveProbeCapEnabled(params.get('carvecap') !== '0');
  // THE RUPTURE WINDOW (gib-tear.ts): seconds the body's planned regions take
  // to pull apart before they become chunks. 0 restores the old behaviour — the
  // body is swapped for debris in the very frame the bundle goes off — and is
  // the A/B for whether the window reads. Contract range 0.15–0.25 s; 0.2 is
  // the agreed start.
  // THE LIVE -> GIB SWITCH steps (gib-switch.ts, `?gibswitch=beat,blood,launch,timing`; `none` = the old
  // switch). `timing` shortens the window to GIB_SWITCH_TEAR_SEC; an explicit `?gibtear=` still wins.
  ctx.gibs.switchSteps = parseGibSwitch(params.get('gibswitch'));
  ctx.gibs.kitDebris = params.get('gibkit') !== '0';
  ctx.gibs.tearSec = parseFloatParam(params.get('gibtear'), { min: 0, max: 0.4 })
    ?? (ctx.gibs.switchSteps.has('timing') ? GIB_SWITCH_TEAR_SEC : 0.2);
  /**
   * NON-RIGID SLOUGH multiplier (`?tearslough=`, 0..3, default 1). The rupture
   * deforms flesh endpoints rather than sliding rigid regions; this scales the
   * outward/downward pull and the within-prim stretch together. `?tearslough=0`
   * is the honest A/B control: the old rigid-region motion with the head
   * attachment intact. There is no way to restore the rejected 0.3 m cranial
   * chest peel — that code path is gone.
   */
  ctx.vfx.sloughScale = parseFloatParam(params.get('tearslough'), { min: 0, max: 3 }) ?? 1;
  /** The rupture window's SHAPE, page-level so the panel owns it and every
   *  actor is pushed the same values (ZombieActor keeps its own copy, which is
   *  what makes a capture reproducible per body). `amplitudeM`/`jiggleAmp` are
   *  the panel knobs; the rest are the coherent defaults for a body that
   *  separates into real regions (see gib-tear.ts's TearTuning). */
  ctx.vfx.tearShape = {
    amplitudeM: 0.045, jiggleAmp: 0.35, seamM: 0.09, boneLag: 0.15, headDamp: 0.3,
    sloughOutM: TEAR_TUNING.sloughOutM * ctx.vfx.sloughScale,
    sloughSagM: TEAR_TUNING.sloughSagM * ctx.vfx.sloughScale,
    sloughStretchM: TEAR_TUNING.sloughStretchM * ctx.vfx.sloughScale,
    // HEAD ATTACHMENT / ROOT RECOIL (2026-09-16 playtest follow-up task 4). The
    // defaults come from TEAR_TUNING so the page and the module cannot drift;
    // `?tearhead=0&tearneck=0&tearrecoil=0` restores the OLD independent-damped
    // head + no whole-body jolt, which is the honest A/B control for whether the
    // attachment actually removes the chest-overtakes-head read.
    headFollow: parseFloatParam(params.get('tearhead'), { min: 0, max: 1 }) ?? TEAR_TUNING.headFollow,
    neckGapM: parseFloatParam(params.get('tearneck'), { min: 0, max: 0.2 }) ?? TEAR_TUNING.neckGapM,
    recoilM: parseFloatParam(params.get('tearrecoil'), { min: 0, max: 0.2 }) ?? TEAR_TUNING.recoilM,
    // THE HIT BEAT (`?gibswitch=beat`): the doomed body is struck back like a survivor (gib-switch.ts).
    ...(ctx.gibs.switchSteps.has('beat') ? { followPose: true } : {}),
  };
  // Owner-approved optical wave defaults; URL flags retain off/on A/B control.
  ctx.vfx.blastDistortStrength = parseFloatParam(params.get('bdstrength'), { min: 0, max: 4 }) ?? 2.7;
  ctx.render.postAa.setBlastDistort(
    params.get('blastdistort') !== '0' && params.get('blastdistort') !== 'off');
  ctx.render.postAa.setBlastDistortStrength(ctx.vfx.blastDistortStrength);
  ctx.dynamite.speedScale = parseFloatParam(params.get('dynspeed'), { min: 0.1, max: 4 }) ?? 1;
  // ——— EXPLOSION SIZE (owner feedback, 2026-09-10) ————————————————————————
  // "the explosion makes it impossible to see the gibs... its not really what im
  // going for - the current one is kinda like a big round fireball but in the
  // original its more like a little mushroom cloud". The gib is the thing being
  // tuned, so the blast must not stand in front of it.
  //
  // `resolveExplosion` sizes the burst from the GAMEPLAY radius: radiusM 4.69 m
  // x EXPLOSION_VFX_HEIGHT_SCALE 0.42 = a 1.97 m half-height, i.e. a ~4 m tall
  // burst in an 8 x 8 m room. Every layer scales off that half-height (the fire
  // billboards, the smoke that rises 2.2x it, the ring), so ONE multiplier on
  // the visual is the whole fix — and it stays decoupled from the AOE, which is
  // what EXPLOSION_VFX_HEIGHT_SCALE's own comment says the visual is for.
  ctx.vfx.size = parseFloatParam(params.get('fxsize'), { min: 0.1, max: 2 }) ?? 0.42;
  // ——— THE BLAST'S FOCUS (owner, 2026-09-11): "it seems the effective radius of
  // the explosion is quite large … the area of effect should be abit more
  // focused". Both default to the reference behaviour, so nothing about the
  // shipped blast moves; they are the panel's two blast sliders.
  ctx.vfx.aoeRadiusScale = parseFloatParam(params.get('aoesize'), { min: 0.3, max: 1.5 }) ?? .82;
  // 0.45 is EXPLOSION_LAUNCH.falloffFloor — the resolver's default, kept here so
  // the panel's read-back shows the value the blast actually uses.
  ctx.vfx.aoeLaunchFloor = parseFloatParam(params.get('edgekick'), { min: 0, max: 1 }) ?? 0.45;
  ctx.vfx.smoke = parseFloatParam(params.get('fxsmoke'), { min: 0, max: 2 }) ?? .76;
  ctx.vfx.life = parseFloatParam(params.get('fxlife'), { min: 0.3, max: 3 }) ?? 1.55;
  ctx.vfx.gain = parseFloatParam(params.get('fxgain'), { min: 0, max: 4 }) ?? 3.3;
  // THE PLUME A/B. 1 (default) is the mushroom — the neck converges, the cap
  // rolls outward and flattens, the smoke spawns on a rim. 0 is the round
  // fireball this effect was before, blended term by term so ONE boot can A/B
  // the two on the same burst. Kept off the four size/colour knobs because it
  // is a SHAPE switch, and because `?explosionfx=atlas` is the reference the
  // shape is judged against: run 0, run 1, run atlas, in that order.
  ctx.vfx.plume = parseFloatParam(params.get('fxplume'), { min: 0, max: 1 }) ?? .1;
}
