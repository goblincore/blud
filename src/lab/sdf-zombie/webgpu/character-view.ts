// src/lab/sdf-zombie/webgpu/character-view.ts
//
// THE BODY: how a character looks, how it animates, and (from task 4) what
// happens to it when it is hit. One module, two consumers — the lab previews
// one and puts sliders on it; the game spawns a roomful and shoots them.
//
// WHY IT EXISTS. The lab is meant to be a preview of things that then drop
// into the game, and it was not: kit overlays, held props, motion profiles and
// baked faces were all previewed in the lab, and getting the soldier into the
// game then cost three hand-porting tasks. This is that seam.
//
// WHAT IT DOES NOT OWN: behaviour, motion, wander, crowd separation, the melee
// ring. Those are game-actor's — the line is BODY versus FIGHTER. The lab
// needs a body it can shoot; it has never needed a fighter.
//
// Follows the factory-closure pattern the codebase already uses in
// createZombieActor, KitOverlay, GooLayer, HeldProp and WoundPanel. main() is
// the one place that never adopted it.
//
// TASK 3 SCOPE (of the shared-character-view plan). Presentation half only:
// build, GPU view, the `sheet` data (compile + the loud catch), kit, prop and
// the per-frame pose. Damage arrives in task 4. Face TEXTURES stay with the
// caller for now: the lab wears ONE sheet across the hero AND the crowd, and
// that fan-out is lab plumbing this pass leaves alone — the lab calls
// compileCharacterSheet() for the data and keeps the GL half.
import * as THREE from 'three/webgpu';
import { characterEntry, type CharacterEntry, type FaceSheet } from '../character-registry';
import { parseBlob } from '../blob-parse';
import { compileBlob, compileFace, compilePalette, compileSheet } from '../blob-compile';
import { BlobError } from '../blob-ast';
import { checkStance } from '../blob-checks';
import { buildBody, BodyBuildCache, DEFAULT_BUILD_OPTS, type BodyOverride, type BuildResult } from '../build-body';
import { makeZombie } from '../body';
import { translateBody } from '../translate';
import { rotateYaw } from '../gait';
import { kitFrames, type BoundRig } from '../rig-bind';
import type { ArcDrive } from '../brain-arcs';
import type { MotionFrame } from '../motion';
import { DEFAULT_FACE, type FaceParams } from '../face';
import type { FleshMaterial } from '../material';
import type { BodyDef, Primitive, Vec3 } from '../types';
import type { DebrisGround, DebrisSeat } from '../debris-ground';
import type { VisualWound } from '../shared-wounds/torso';
import { tearUpload, wetLipUpload } from '../torn-lips';
import { ripAxis, ripCode, ripLookFor, ripShape, ripSide } from '../wound-rip';
import { RIP_ON, ripLooks } from './march/rip-walls';
import type { FaceSheetParams } from '../blob-face-sheet';
import { loadKit, type KitOverlay, type KitWreck } from './kit-overlay';
import { loadHeldProp, type HeldProp } from './held-prop';
import { applyKitBeam } from './kit-lights';
import { hash01 } from '../gib-launch';
import { KIT_BURST, kitBurstLaunch } from '../kit-burst';
import { createArmorSparks, createBrainArcs, createMuzzleFlash } from './character-effects';
import { createEjectionCycle, createShotgunCasings } from './shotgun-casings';
import { levelBatchOn } from './level-batch';

/** `?batch=0` keeps every casing pool an InstancedMesh drawn even while empty (level-batch.ts). */
const casingsBatched = typeof location !== 'undefined' && levelBatchOn(location.search);
import { CUT } from '../cut-wound';
import { createZombieGpuView, type ZombieGpuView } from './zombie-gpu';
import { WOUND_VOL, WV_LIST_KEEP, WV_MAX_ENTRIES } from './march/wound-volume-flag';
import { WOUND_GRID } from './march/wound-grid-flag';
import { WG_MAX_WOUNDS } from '../wound-grid';
import { createBodyWoundVolumes, stampable, woundVolumeAtlas, WV_DEFAULT_CFG, type WoundVolumeCfg } from './wound-volume-store';
import {
  MAX_WOUNDS, MERGE, pushWound, WOUND_PROFILES, woundCarveNormal, woundDirToWorld, woundWorldPos,
  type Wound, type WoundType,
} from '../damage';
import { isSoldierFamily } from '../motion-profile';
import { statusLights, type StatusLights } from '../status-lights';

// ---------------------------------------------------------------------------
// The build step
//
// Moved verbatim out of lab-main.ts, where it wired zombie.blob for the
// initial body, the crowd spawner and rebuildBody(). It now takes the
// registry entry instead of reading the URL, so every consumer renders the
// same document and none of them can silently drift back to the TS body.
//
// Logged once per failure kind so a spammy [ crowd-spawn doesn't flood the
// console with the same BlobError fifteen times.
// ---------------------------------------------------------------------------
let blobCompileWarned = false;

/**
 * Parses and compiles the character's .blob for the given face, or null if
 * the document is broken. Never throws: a bad .blob must not blank the lab.
 * The failure is reported to the caller through the returned parts so it can
 * surface on-screen instead of only in the console — a silent fallback would
 * hide exactly the typed BlobError this format exists to catch.
 *
 * `compileFace(doc)` is called explicitly rather than left to compileBlob's
 * default parameter. compileBlob's signature is
 * `(doc, face = compileFace(doc))` — a default that only fires when the
 * CALLER omits the argument. This function always supplies an explicit
 * `face` (DEFAULT_FACE merged with the panel's live overrides, computed by
 * the caller), so relying on that default here would mean compileFace(doc)
 * — and with it every bit of validation against the .blob's OWN `face`
 * block, including the unknown-key check this format exists to give — never
 * runs at all. The panel override still wins for the values actually
 * rendered (unchanged from before this format existed); this call exists
 * purely so a typo in a face section is caught instead of silently
 * compiling with the panel's values and no diagnostic.
 *
 * The character's own flesh material, if it declared a `palette` block, is
 * handed back through `out.palette` so the caller can dress the body in it
 * instead of its default preset — recorded on the way past rather than
 * re-parsed at the call site, because a second parse is a second place for
 * the two to disagree about which character is loaded. Null means "no
 * palette declared" — wear the caller's preset, which is what every
 * character did before palettes existed.
 */
function compileCharacter(
  entry: CharacterEntry,
  face: FaceParams,
  out: { palette: FleshMaterial | null },
): { compiled: BodyDef | null; stance: 'humanoid' | 'digitigrade' | null; error: string | null } {
  try {
    const doc = parseBlob(entry.src);
    const stance = doc.stance;
    compileFace(doc); // validates the .blob's face block; return value unused, see above
    out.palette = compilePalette(doc);
    const compiled = compileBlob(doc, face);
    return { compiled, stance, error: null };
  } catch (e) {
    const msg = e instanceof BlobError ? e.message : e instanceof Error ? e.message : String(e);
    // Clear the palette too: the fallback body is the TS zombie, and dressing
    // it in a half-parsed character's colours would make a compile error look
    // like a rendering bug instead of the missing character it is.
    out.palette = null;
    if (!blobCompileWarned) {
      blobCompileWarned = true;
      console.error('[blob] zombie.blob failed to compile, falling back to the TS zombie', e);
    }
    return { compiled: null, stance: null, error: msg };
  }
}

/**
 * Builds a character body from its registry entry at `start`, reporting
 * diagnostics into `errors` (and, unchanged from the lab's original wiring,
 * onto the result itself). Falls back to makeZombie(face) — the pinned TS
 * reference — if the document fails to compile; the entry's `face` block
 * seeds the face when the caller passes none. The single seam used by the
 * lab's initial body, its crowd spawner and its rebuild, and by the game
 * from task 5 — see the comment above compileCharacter().
 */
export function buildCharacterBody(
  entry: CharacterEntry,
  start: Vec3,
  errors: string[],
  face?: FaceParams,
  opts?: BodyOverride,
  out?: { palette: FleshMaterial | null },
  /** Bone-thickness ratio override, applied to the COMPILED body before
   *  buildBody — bone ratio changes which bone prims exist, so like faceParams
   *  it must act before the build, not after.
   *
   *  A GAME-ONLY KNOB TODAY, and the reason it is a separate parameter rather
   *  than a BodyOverride field: BodyOverride is buildBody's contract and this
   *  never reaches buildBody. game-main's wound panel drives it and rebuilds
   *  the whole cast through the same spawn path as boot, which is the
   *  invariant that keeps a tuned ratio from drifting between the two. The lab
   *  has no equivalent control; undefined leaves the .blob's own value. */
  boneRatio?: number,
): BuildResult {
  const paletteOut = out ?? { palette: null };
  // COLD-START MEMO (2026-09-16 playtest follow-ups task 1). The pre-translate
  // half — face derivation, .blob compile, bone derivation and the containment
  // checks — is deterministic in the key below, but spawnAll called it once per
  // actor (23 bodies) and the whole boot paid it 23 times. The key carries
  // EVERY input that can change the result; anything added here that changes
  // the body must be folded into `bodyBuildKey` too. On a HIT the caller still
  // gets its own translated body because translateBody copies every array.
  //
  // `?bodycache=0` disables the memo for a matched A/B (same build, same
  // instrumentation, only the memo differs); it is the verification knob, not a
  // gameplay setting.
  const build = () => {
    let f = face;
    if (f === undefined) {
      // Seed the face from the character's OWN `face` block (compileFace parses
      // the .blob), so a .blob-authored head renders at the size its author
      // declared. Before that seeding existed, every character built from
      // DEFAULT_FACE alone and the .blob's headRadius/headWidth were silently
      // ignored at render time — the clown's 0.235 x 1.18 ball rendered as the
      // 0.118 x 0.76 DEFAULT_FACE skull.
      try {
        f = { ...DEFAULT_FACE, ...compileFace(parseBlob(entry.src)) };
      } catch {
        f = { ...DEFAULT_FACE };
      }
    }
    // The cache owns the palette side effect for a miss; the caller's `out`
    // is filled from the cached entry below so a hit reports it identically.
    const sideOut = { palette: null as FleshMaterial | null };
    const { compiled, stance, error } = compileCharacter(entry, f, sideOut);
    // The panel's ratio, once the owner has touched it, overrides whatever the
    // doc would have done (nothing today; an authored ratio from the bones
    // block, later). Applied to the COMPILED body only — the TS fallback zombie
    // has no bones block to override. `compiled` is created inside this
    // memoized builder (and the ratio is part of the key), so this mutation
    // never leaks across cache entries.
    if (compiled && boneRatio !== undefined) compiled.boneRatio = boneRatio;
    const result = buildBody(compiled ?? makeZombie(f), DEFAULT_BUILD_OPTS, opts ?? {});
    // Declared-vs-actual knee fold. Surfaced next to validateBody's own errors
    // because it is the same kind of finding — something the author almost
    // certainly did not mean — and because a backward knee is otherwise
    // invisible to every geometric check: it is perfectly closed, connected and
    // non-interpenetrating.
    if (compiled && stance)
      result.errors = [...checkStance(result.bones, stance), ...result.errors];
    if (error) {
      const msg = `zombie.blob failed to compile, rendering the fallback TS zombie: ${error}`;
      result.errors = [msg, ...result.errors];
      // Report a per-character compile failure once, not once per actor.
      errors.push(msg);
    }
    return { body: result, palette: sideOut.palette };
  };
  const cached = bodyBuildMemoEnabled()
    ? characterBodyCache.get(bodyBuildKey(entry, face, boneRatio, opts), build)
    : build();
  paletteOut.palette = cached.palette;
  return translateBody(cached.body, start);
}

/** `?bodycache=0` turns off the body-build memo (matched A/B only). Guarded for
 *  the Node test environment, where `location` does not exist. */
export function bodyBuildMemoEnabled(): boolean {
  if (typeof location === 'undefined') return true;
  return new URLSearchParams(location.search).get('bodycache') !== '0';
}

/** Cache for the pre-translate half of buildCharacterBody. Module-scoped like
 *  the character registry: a page load rebuilds both together, so there is no
 *  cross-load staleness to expire. Diagnostics only — never a correctness
 *  dependency. */
const characterBodyCache = new BodyBuildCache<{ body: BuildResult; palette: FleshMaterial | null }>();

/** Signature of every input that can change a built body. Keep in step with
 *  buildCharacterBody: an input that is not in this key is an input a cache hit
 *  would silently ignore. */
function bodyBuildKey(
  entry: CharacterEntry,
  face: FaceParams | undefined,
  boneRatio: number | undefined,
  opts: BodyOverride | undefined,
): string {
  return [
    entry.name,
    // Equal-length edits can change anatomy. Key on the complete source so
    // rebuilding an edited character cannot reuse its previous geometry.
    entry.src,
    face === undefined ? '@auto' : JSON.stringify(face),
    boneRatio === undefined ? '@default' : String(boneRatio),
    opts === undefined ? '@none' : JSON.stringify(opts),
  ].join('\u0000');
}

/** Cold-start diagnostics: how many body builds the memo actually ran. */
export const bodyBuildCacheStats = () => characterBodyCache.stats();
/** Test/rebuild seam: drop every memoized body and keep the counters. */
export const clearBodyBuildCache = () => characterBodyCache.clear();

// ---------------------------------------------------------------------------
// The face step — the `sheet` block's data half
// ---------------------------------------------------------------------------

export interface CharacterSheet {
  /** The compiled `sheet` block parameters, or null when the .blob declares
   *  no block — or when the block exists but is BROKEN (see `error`). */
  sheet: FaceSheetParams | null;
  /** Why `sheet` is null when the .blob declares a block. Null otherwise. */
  error: string | null;
  /** The registry's declared face for this character — what to wear when
   *  `sheet` is null, which is the shared zombie flat for most of the cast. */
  face: FaceSheet;
}

/**
 * The one home of the `sheet` compile and its catch. The catch is LOUD on
 * purpose, and its comments are the record of why:
 *
 * A BROKEN SHEET BLOCK IS LOUD NOW. This used to swallow the error on the
 * grounds that "the body compile path reports it" -- it does not, because
 * the body compiles fine with a bad SHEET. What actually happened (and cost
 * an hour on 2026-09-04): one invalid key in the soldier's sheet block made
 * compileSheet throw, the whole block was discarded, the lab silently fell
 * back to the GENERATED procedural sheet, and the character rendered with
 * the zombie's face and head. Nothing anywhere said why. The keys are
 * validated against a fixed list, so a typo or a guessed-at parameter --
 * `eyeGlowCut`, which is panel-only -- lands here, and silence is the worst
 * possible response to it.
 *
 * The same lie used to live in a SECOND silent catch on the generated-face
 * path: the body compile path does NOT report this, because the body
 * compiles fine with a broken SHEET. Returning "no sheet" there sent the
 * caller to the zombie face texture -- so one bad key in a sheet block put
 * the ZOMBIE'S FACE on the character with nothing said anywhere. That is
 * exactly how the soldier lost his face on 2026-09-04. One catch now, in
 * one place, and it reports before it falls back.
 */
export function compileCharacterSheet(entry: CharacterEntry): CharacterSheet {
  try {
    return { sheet: compileSheet(parseBlob(entry.src)), error: null, face: entry.face };
  } catch (e) {
    const msg = String(e instanceof Error ? e.message : e);
    console.error(
      `[character-view] ${entry.name}: its \`sheet\` block FAILED TO COMPILE, so the `
      + `baked face is being ignored and this character is falling back to the generated `
      + `sheet / the ZOMBIE face texture (which reads as the zombie's face). `
      + `Fix the sheet block:\n  ` + msg);
    return { sheet: null, error: msg, face: entry.face };
  }
}

// ---------------------------------------------------------------------------
// The factory
// ---------------------------------------------------------------------------


// ---------------------------------------------------------------------------
// The wound ring (task 4b)
//
// WHAT MOVED, AND WHAT DID NOT. The owner's call was the SMALLEST boundary:
// character-view owns the wound DATA and the carve UPLOAD; the reaction to a
// hit stays with each caller. That is not a compromise, it is what the code
// allows — `impulseAt` mutates the rig, `mind.stagger()` is behaviour, and
// `flushHitTail` (runSeverChecks -> applyRig -> view.update -> setHeadRotation)
// is rig work from end to end. All of that is state the CALLER owns, so
// dragging it in here would mean dragging the rig in with it.
//
// CONSEQUENCE, STATED SO NOBODY IS SURPRISED: the lab converges onto the
// game's carve-normal upload (it had ZERO references to woundCarveNormal), but
// NOT onto the hit batching, because batching defers the rig re-solve rather
// than the wound upload. Closing that gap means moving the rig here too.
//
// A FACTORY, not fields on CharacterView, because game-actor's `character` is
// OPTIONAL — eight test call sites and hull-spike-main build actors from a
// bare body and view. Those get their own ring from this same factory, so
// there is ONE implementation of the ring regardless of who owns it. That is
// the whole point: the drift this module exists to kill came from two
// hand-written copies of the same sequence.
// ---------------------------------------------------------------------------

/** Wound-type ids the shader expects — the mapping lab-main and game-actor
 *  each declared as their own TYPE_ID const. */
const TYPE_ID: Record<WoundType, number> = { pellet: 0, blast: 1, burn: 2 };

/**
 * An extra rigid transform applied to a wound's world position (`dir=false`) or
 * carve normal (`dir=true`) at upload time, keyed by the wound's prim index.
 *
 * The rupture (gib-tear.ts) uses this to carry a crater with the region it is
 * stamped on while that region rotates during the breakup. It is applied to the
 * position `woundWorldPos` computes from the CLEAN prims — never by handing
 * `woundWorldPos` the rotated prims, which would reinterpret the stored
 * body-frame offset in a different frame.
 */
export type WoundPointTransform = (v: Vec3, primIdx: number, dir: boolean) => Vec3;

export interface WoundRing {
  /** The live ring, oldest evicted at MAX_WOUNDS. */
  all(): readonly Wound[];
  /** The wounds that left the ring into the baked wound volume (wound-volume-store.ts), oldest first; empty without
   *  the volume. They are still holes in the body: what asks "where is this body wounded" (the sever rules, the
   *  wounded limbs, the skeleton's and organs' exposure) reads these beside all(). Capped at MAX_BAKED_RECORD
   *  (the oldest forgotten); a wound whose primitive has died is dropped. */
  baked(): readonly Wound[];
  /**
   * Push a freshly stamped wound and record where it was placed.
   * `posed` and `bodyYaw` are the pose it was stamped against — the caller
   * owns those, so it passes them in.
   */
  stamp(wound: Wound, posed: BuildResult, bodyYaw: number): Wound;
  /** Push a bundle with no stamp-time record (resolveExplosion's blast
   *  wounds arrive already resolved against a posed body). */
  stampBundle(wounds: readonly Wound[]): void;
  /** Rewrite the wound whose event id is `eventId`, in its slot (the chainsaw's growing cut, chainsaw/cut.ts): `wound`
   *  takes that id. False when no such wound is on the ring any more (evicted, merged away, baked, or the ring was
   *  rebuilt): the caller stamps afresh. No stamp-time record is kept for it. */
  update(eventId: number, wound: Wound): boolean;
  /**
   * Where `wound` was placed AT STAMP TIME, before any recoil moved the body.
   *
   * `woundWorldPos` reconstructs from the CURRENT pose, which is right for
   * rendering — a crater must ride the flesh it is carved into — and wrong for
   * asking "did this land where the shot hit?", because a hit shoves the rig
   * by IMPULSE[type] METRES (0.18 for a slug). sdf-game-slug-gate.mjs made
   * exactly that mistake and read 18.3 cm of "placement error" that was
   * entirely recoil. DIAGNOSTIC ONLY — never render from this.
   */
  stampWorldOf(wound: Wound): Vec3 | null;
  /**
   * Upload the carve rows: the surface anchor (the shader's sphere centre)
   * plus the per-wound depth-slab cap, which clips the sphere so a crater on
   * thin flesh floors before it perforates.
   *
   * THE WOUND FRAME IS THE BODY FRAME (2026-09-02, the billboarding fix).
   * Wounds are stamped on applyRig output WITH the live bodyYaw and uploaded
   * from the posed prims WITH the live bodyYaw. damage.ts uses the yaw to pick
   * a canonical BODY-FRAME basis (de-yaw the prim axis, build, re-yaw), so
   * `local` comes out in the body frame and the frame turns with the flesh.
   * Without it every SPHERE prim — all four torso blobs, the shoulder balls —
   * has no axis to carry the turn and its crater stays viewer-fixed while the
   * body rotates under it (the owner's back-wound-rotates-to-the-front
   * report). Head wounds ride the orient quat and were fine; limb capsules
   * carry it in their axis.
   * `rest`: the body's prims unposed, for what must not change as it moves (a ripped wound's neighbours).
   */
  refresh(
    gpu: ZombieGpuView, posed: BuildResult, bodyYaw: number,
    visual?: readonly VisualWound[], xf?: WoundPointTransform, rest?: Primitive[],
  ): void;
  /** Replace the ring wholesale — the sever path rebuilds it. */
  set(wounds: Wound[]): void;
  /** The radius past which an overflow merge evicts instead (damage.ts pushWound; MERGE.maxRadius until set). A body
   *  whose gun craters are scaled up (MotionProfile.gore.craterScale, the teratoma) sets it scaled the same, or its
   *  ring fills after two volleys and every further crater evicts an old one instead of deepening the damage. */
  setMergeMaxRadius(r: number): void;
  /** Free what the ring holds off the heap (the baked wound volume's boxes, `?woundvol`). */
  dispose(): void;
}

/** The most wounds a ring holds (and so the rows a body's wound upload must carry): the crater grid keeps
 *  WG_MAX_WOUNDS, the list without it MAX_WOUNDS. A render list cut shorter than this hides live wounds. */
export const WOUND_RING_CAP: number = WOUND_GRID ? WG_MAX_WOUNDS : MAX_WOUNDS;

/** Baked wounds a ring remembers for the rules that read wounds (WoundRing.baked). */
export const MAX_BAKED_RECORD = 256;

export function createWoundRing(character?: string): WoundRing {
  let wounds: Wound[] = [];
  let nextEventId = 1;
  let mergeMax: number = MERGE.maxRadius;
  const stampWorld = new WeakMap<Wound, Vec3>();
  // THE BAKED WOUND VOLUME (`?woundvol`, wound-volume-store.ts): the ring never merges at its cap; the crater that
  // overflows it waits here for the next refresh (which has the pose) and is stamped into its primitive's box.
  const volumes = WOUND_VOL ? createBodyWoundVolumes() : null;
  let overflow: Wound[] = [];
  let bakedRecord: Wound[] = [];
  let tableUp = false;
  const table = volumes ? new Float32Array(WV_MAX_ENTRIES * 16) : null;
  // NO ROOM: the atlas is full (or this body has every box it may have). A wound is never dropped for it: the one
  // that could not be baked goes back on the list, and from then on the list merges at its cap as it did before
  // the volume, until a box is freed somewhere (the atlas counts them) and baking is tried again.
  const atlas = volumes ? woundVolumeAtlas() : null;
  let noRoomAt = -1;
  const push = (w: Wound) => {
    // THE CRATER GRID (`?woundgrid`, wound-grid.ts): every wound stays on the list, WG_MAX_WOUNDS of them, and none
    // is merged; the oldest is dropped past that.
    if (WOUND_GRID) { wounds = pushWound(wounds, w, WG_MAX_WOUNDS, 0); return; }
    if (!volumes || noRoomAt === atlas!.frees) { wounds = pushWound(wounds, w, MAX_WOUNDS, mergeMax); return; }
    const before = wounds;
    wounds = pushWound(wounds, w, MAX_WOUNDS, 0);
    for (const o of before) if (!wounds.includes(o) && stampable(o)) overflow.push(o);
    // `?woundlist=<n>` (wound-volume-flag.ts): only the newest n bakeable wounds stay exact; the oldest past that
    // is baked now. The list is oldest first.
    if (WV_LIST_KEEP < MAX_WOUNDS) {
      let n = 0;
      for (const o of wounds) if (stampable(o)) n++;
      for (let i = 0; i < wounds.length && n > WV_LIST_KEEP; i++) {
        if (!stampable(wounds[i]!)) continue;
        overflow.push(wounds[i]!);
        wounds = wounds.filter((_, j) => j !== i);
        i--; n--;
      }
    }
  };
  const volumeCfg = (gpu: ZombieGpuView): WoundVolumeCfg => {
    const c = gpu.uniforms?.woundCfg?.value, c2 = gpu.uniforms?.woundCfg2?.value;
    return c && c2 ? { blendK: c.y, rimSplay: c.z, rimOffset: c.w, rimWidth: c2.x } : WV_DEFAULT_CFG;
  };
  const identify = (w: Wound) => {
    if (w.eventId === undefined) w.eventId = nextEventId++;
    else nextEventId = Math.max(nextEventId, w.eventId + 1);
    return w;
  };
  return {
    all: () => wounds,
    baked: () => bakedRecord,
    stamp(wound, posed, bodyYaw) {
      identify(wound); push(wound);
      stampWorld.set(wound, woundWorldPos(posed.prims, wound, bodyYaw));
      return wound;
    },
    stampBundle(ws) {
      for (const w of ws) push(identify(w));
    },
    update(eventId, wound) {
      const i = wounds.findIndex(w => w.eventId === eventId);
      if (i < 0) return false;
      wound.eventId = eventId;
      // The wound keeps its age: a rewrite is the same wound grown (stampCut hands back age 0, which would hold a
      // live cut at age 0 and restart it when it settles).
      wound.ageSec = wounds[i]!.ageSec;
      wounds = wounds.map((w, j) => (j === i ? wound : w));
      return true;
    },
    stampWorldOf: (w) => stampWorld.get(w) ?? null,
    set(next) { wounds = next.map(identify); },
    setMergeMaxRadius(r) { mergeMax = Number.isFinite(r) && r > 0 ? r : MERGE.maxRadius; },
    dispose() { volumes?.dispose(); overflow = []; bakedRecord = []; },
    refresh(gpu, posed, bodyYaw, visual, xf, rest) {
      if (volumes && table && typeof gpu.setWoundVolumes === 'function') {
        if (overflow.length) {
          const cfg = volumeCfg(gpu);
          const next = bakedRecord.filter(w => !posed.prims[w.primIdx]?.dead);
          for (const o of overflow) {
            if (volumes.stamp(o, posed.prims, bodyYaw, cfg)) next.push(o);
            else if (volumes.noRoom) { noRoomAt = atlas!.frees; wounds = pushWound(wounds, o, MAX_WOUNDS, mergeMax); }
          }
          bakedRecord = next.length > MAX_BAKED_RECORD ? next.slice(next.length - MAX_BAKED_RECORD) : next;
          overflow = [];
        }
        if (volumes.size || tableUp) {
          const t = volumes.table(table, posed.prims, bodyYaw, xf);
          gpu.setWoundVolumes(t ? table : null, t ? t.bound : null);
          tableUp = !!t;
        }
      }
      const rows = visual ?? wounds;
      if ((!visual && wounds.length === 0) || typeof gpu.setWounds !== 'function') return;
      // The wound position is computed from the CLEAN prims (its stored offset
      // is in that frame), then the caller's rigid transform carries it with the
      // rotating region. The normal takes the same transform WITHOUT the
      // translation.
      const map = (v: Vec3, w: Wound, dir: boolean): Vec3 =>
        xf ? xf(v, w.primIdx, dir) : v;
      // Torn wounds (Wound.tear, torn-lips.ts): a raised ragged fraction, a taller lip pushed
      // outward, and flags bit 3. tear absent/0 = the stock values exactly.
      // RIPPED WOUNDS (?woundlook, wound-rip.ts): the shape is dealt here, at the upload, from the wound's own seed, so
      // the same wounds can be looked at under each look.
      const rips = !RIP_ON ? null : rows.map(w => {
        const prim = posed.prims[w.primIdx], s = ripShape(w as Wound, ripLookFor(w as Wound, ripLooks()), prim?.limb), n = s && woundCarveNormal(posed.prims, w, bodyYaw);
        if (!prim || !s || !n || ('presetCut' in w && w.presetCut)) return null;
        // The long axis in a body's frame, and the wound's place in it.
        const laid = (prims: Primitive[], yaw: number, n: Vec3) => {
          const world = (v: Vec3) => woundDirToWorld(prims, w, v, yaw), p = prims[w.primIdx]!;
          const g = w.graze && world(w.graze), head = g ? Math.abs(g[0] * n[0] + g[1] * n[1] + g[2] * n[2]) : 1;
          const along: Vec3 = [p.b[0] - p.a[0], p.b[1] - p.a[1], p.b[2] - p.a[2]], len = Math.hypot(...along);
          const limb: Vec3 | undefined = p.limb !== 'torso' && p.limb !== 'head' && len > 0.08 ? [along[0] / len, along[1] / len, along[2] / len] : undefined;
          return ripAxis(s, n, world, head < 0.75 ? g : undefined, limb);
        };
        const a = map(laid(posed.prims, bodyYaw, n), w, true);
        // What lies beside the wound is read off the body at rest: read off the pose, an arm swinging past cut the
        // flaps off and grew them back as it went (owner, 2027-01-02).
        const still = rest?.[w.primIdx] ? rest : posed.prims, yaw = still === rest ? 0 : bodyYaw, m = woundCarveNormal(still, w, yaw)!;
        return { axis: [a[0] * s.stretch, a[1] * s.stretch, a[2] * s.stretch] as Vec3, code: ripCode(s), height: s.height,
          side: ripSide(still, still[w.primIdx]!, woundWorldPos(still, w, yaw), m, laid(still, yaw, m), w.radius) };
      });
      const torn = rows.map((w, i) => {
        if (rips?.[i]) return { torn: true, ragged: 0, splayMul: rips[i]!.height, offsetMul: 1 };
        // Give a shot through a soldier's face an uneven, everted edge.
        // Keep the authored crown, sever suppression and gameplay wound intact.
        if (character === 'soldier' && posed.prims[w.primIdx]?.limb === 'head' && w.type !== 'burn'
          && !w.decal && !w.cloth && !w.shape && !w.crown && w.tear === undefined && w.rimScale !== 0 && !('presetCut' in w && w.presetCut)) {
          const lip = tearUpload(0.65, w.ragged);
          // Cap the height at a 10 cm crater's lip. A slug would otherwise
          // push a continuous overhang past the eyes.
          lip.splayMul *= Math.min(1, 0.10 / w.radius);
          return lip;
        }
        return tearUpload(w.tear, w.ragged);
      });
      // One cut condition for every cut upload: META.w sag, ROW_WOUND_CUT and flag bit 32 must agree.
      const isCut = rows.map(w => w.shape === 'cut' && !!w.cutDir);
      gpu.setWounds(
        rows.map(w => map(woundWorldPos(posed.prims, w, bodyYaw), w, false)),
        rows.map(w => w.radius),
        rows.map((w, i) => 'presetCut' in w && w.presetCut ? -1 : TYPE_ID[w.type] + Math.min(0.45, Math.max(0, torn[i]!.torn ? torn[i]!.ragged : w.ragged ?? 0))),
        rows.map(w => w.ageSec),
        // A wound with no lip (rimScale 0: a cloth hole, a crater with no flesh behind it, a lip a sever took) uploads
        // a height of exactly 0: the shader's lip term is then a bump of no height.
        rows.map((w, i) => (rips?.[i] ? 1 : WOUND_PROFILES[w.type].rimSplayScale) * (w.rimScale ?? 1) * torn[i]!.splayMul),
        // META.w: the crater rim code reads it as an offset scale; cut wounds (flag 32) carry their sag there,
        // which requires Task 5's cut branch to skip the rim for them.
        rows.map((w, i) => isCut[i] ? (w.sag ?? 0) : WOUND_PROFILES[w.type].rimOffsetScale * torn[i]!.offsetMul),
        rows.map((w, i) => {
          const n = woundCarveNormal(posed.prims, w, bodyYaw);
          // The preview repacks slots as its second cutter appears. Clear
          // an uncapped slot explicitly so it cannot inherit an old cap.
          // A CUT row without a normal must clear it too: a null leaves the slot's stale CAP row in place, and the
          // shader's cut branches skip a row only when its inward axis is zero.
          return n ? { n: map(n, w, true), depth: w.carveDepth ?? 0 } : (visual || isCut[i]) ? { n: [0, 0, 0] as Vec3, depth: 0 } : null;
        }),
        rows.map(w => {
          // Severing retains wound history and primitive indices. A hidden
          // cluster still owns its wounds; null would turn them into global
          // cutters that can erase surviving head/torso flesh.
          const cluster = posed.clusters.findIndex(c =>
            w.primIdx >= c.start && w.primIdx < c.start + c.count);
          const c = posed.clusters[cluster];
          return c ? { cluster, start: c.start, count: c.count } : null;
        }),
        // Cloth bullet holes shade dark inside, not as tissue (damage.ts).
        rows.map(w => w.cloth === 'hole'),
        // Soft-target cloth decals are painted on, never carved (damage.ts).
        rows.map(w => !!w.decal),
        // Torn lips (flags bit 3); a decal never tears (it carves nothing).
        rows.map((w, i) => torn[i]!.torn && !w.decal),
        // Gun wounds' wet red lip (flags bit 4, torn-lips.ts): shading only, never on cloth.
        rows.map(w => wetLipUpload(w)),
        // CUT WOUNDS (cut-wound.ts): the along unit rides the same transform as the cap normal.
        rows.map((w, i) => (isCut[i]
          ? { dir: map(woundDirToWorld(posed.prims, w, w.cutDir!, bodyYaw), w, true), kerf: w.kerf ?? CUT.defaultKerf, sawn: !!w.sawn, live: !!w.live }
          : null)),
        // CROWN wounds (the crown spike, march/crown-flag.ts: the ?crown page's splash round): flags bit 6.
        rows.map((w, i) => !!w.crown && !w.decal && !rips?.[i]),
        ...(rips ? [rips] : []),
      );
    },
  };
}

/** What a gibbed body leaves behind (surrenderEquipment). */
export interface SurrenderedEquipment {
  kit: KitOverlay | null;
  wreck: KitWreck | null;
  prop: HeldProp | null;
}

export interface CharacterView {
  readonly entry: CharacterEntry;
  /** This body's wounds and their carve upload. */
  readonly wounds: WoundRing;
  /** The built, translated body. Severing replaces it (task 4); the lab's
   *  rebuild swaps the body under a live view, so per-frame calls take the
   *  caller's current body rather than trusting this field. */
  readonly body: BuildResult;
  /** The GPU view. NAMED `gpu`, NOT `view`: callers hold this whole object in
   *  a field called `view` (ZombieActor.view), and `a.view.view` is the kind
   *  of name that produces a wrong-object bug at the first refactor. */
  readonly gpu: ZombieGpuView;
  /** The character's own `palette` block, if it declared one — else null and
   *  the caller dresses the body in its default preset. */
  readonly palette: FleshMaterial | null;
  /** The polygon kit once its glTF resolves; null until then, and forever
   *  for flesh-only characters. Callers toggle its visibility (reset, gib). */
  readonly kit: KitOverlay | null;
  /** The held prop once its glTF resolves; null until then. */
  readonly prop: HeldProp | null;
  /** Staged actors frozen before their first frame can pose late arrivals. */
  onEquipmentLoaded?: () => void;
  /** Drive kit and prop from one rig solve. The BODY argument is the
   *  character's REST body — boneFrames reads its bones (rig-frames.ts
   *  header) — which is the caller's current body, not this view's birth
   *  body (see the note on `body`). `frame` is the caller's latest motion
   *  frame; null in statue mode, where the prop holds its last pose. The
   *  trailing params are the ones the moved block read at its old site in
   *  lab-main, each named for the line that needs it. */
  pose(
    body: BuildResult,
    bound: BoundRig,
    bodyYaw: number,
    sinceFire: number,
    frame: MotionFrame | null,
    dt: number,
    releaseSeed: number,
    damageBody?: BuildResult,
    /** The held prop's barrel angle (rad), for a prop with a `Barrels` node
     *  (the juggernaut's chaingun). Absent = 0. */
    barrelSpin?: number,
    /** Plate armour state (game-actor armorView): the kit sheds by it. */
    armor?: { shed: ReadonlySet<string>; hits: readonly Vec3[] } | null,
    /** The kit's status lights (status-lights.ts; game-actor statusLights).
     *  Absent = an idle heartbeat on this view's own clock, so the lab's
     *  turntable blinks too. Only kits with `led`/`core` materials react. */
    lights?: StatusLights | null,
    /** The brain's electricity (brain-arcs.ts; game-actor arcDrive): null or absent is dark. */
    arcs?: ArcDrive | null,
  ): void;
  /** World muzzle of the held prop, or null when this character carries
   *  nothing or the glTF has not loaded yet. The soldier's shot reads it. */
  muzzle(): Vec3 | null;
  /** Let the held prop go (collapse, gib). */
  releaseProp(vel: Vec3, seed: number): void;
  /** What this body has dropped (the debris seam): casings, the released gun, shed kit pieces. */
  debris(): { casings: { pos: Vec3; resting: boolean }[]; prop: { pos: Vec3; resting: boolean } | null;
    kit: { x: number; z: number; minY: number; resting: boolean }[] };
  /** Restore equipment and clear detached armor when a fresh body replaces this one. */
  resetEquipment(): void;
  /** The body has gibbed: the kit comes apart and the gun lets go, both thrown by `launch`, and both are handed to the
   *  caller, who steps and disposes them from now on (kit-remains.ts). A later retireEquipment leaves them alone.
   *  Null when there is nothing to hand over. */
  surrenderEquipment(launch: (key: string, centre: Vec3) => Vec3, torso: Vec3, seed: number): SurrenderedEquipment | null;
  /** Permanently remove attachments when the actor leaves the simulation. */
  retireEquipment(): void;
  dispose(): void;
}

export interface CharacterViewOpts {
  name: string;
  start: Vec3;
  renderer: THREE.WebGPURenderer;
  /** Where async kit/prop objects attach. Scene in every existing caller;
   *  the deferred game passes a per-actor GROUP so one router registration
   *  propagates to the kit/prop whenever their glTF resolves (M2 task 5).
   *  Only .add() is used — Object3D is the honest type. */
  scene: THREE.Object3D;
  /** Transparent character effects, rendered after the SDF composite. */
  effectsScene?: THREE.Scene;
  /** Passed through to createZombieGpuView unchanged — the caller still owns
   *  the sdf layer, the flashlight and the lighting preset. Use the exact
   *  parameter type createZombieGpuView already declares; do not invent a
   *  new one.
   *
   *  May be a FUNCTION of the built body, called once, after the build and
   *  before the view exists: the game reserves its crowd slot there, because
   *  the crowd type's atlas width is the body's primStride (validate.ts) and
   *  the view's material binds that atlas at creation. */
  gpu: Parameters<typeof createZombieGpuView>[1]
    | ((body: BuildResult) => Parameters<typeof createZombieGpuView>[1]);
  /** Build errors are pushed here rather than thrown: one bad character must
   *  not take the page down, which is how the lab behaves today. */
  errors: string[];
  /** Panel/live overrides for the build. The lab passes its per-character
   *  saved override and its face-seeded params; the game passes neither and
   *  gets the .blob's own face with no overrides. */
  face?: FaceParams;
  /** Visual variants keep the profile's grip locators, scale and effects. */
  bodySource?: string;
  equipment?: { kit: string; prop: string };
  override?: BodyOverride;
  /** Bone-thickness ratio override — see buildCharacterBody. Game-only today
   *  (the wound panel drives it); undefined leaves the .blob's own value. */
  boneRatio?: number;
  /** No held prop (the goblin at home, goblin-puppet.ts): the profile's gun, its muzzle flash and brass are never made; the kit
   *  still loads. Absent: armed as the profile says. */
  unarmed?: boolean;
  /** Called with the loaded kit (before it is added to the scene) and the character's palette, so the game can draw its
   *  FLESH parts with the flesh shader's lighting (kit-flesh.ts). Absent (the lab): kit-overlay's own standard look. */
  dressKitFlesh?: (kitRoot: THREE.Object3D, palette: FleshMaterial | null) => void;
  /** SECTOR levels: what dropped equipment lands on (plan 3b). Absent on room levels: the y = 0 plane. */
  ground?: DebrisGround;
  /** SECTOR levels (plan 3b): where a released gun, a shed kit piece or an ejected casing starts — inside the level
   *  from the body's centre, on the body's floor (game-spawn.ts builds it per actor). Absent on room levels. */
  seat?: DebrisSeat;
}

/**
 * Builds the character named `opts.name` and returns everything needed to put
 * it on screen and keep it posed.
 *
 * SYNCHRONOUS, DELIBERATELY. There is no `await` anywhere in this function —
 * the kit and prop load fire-and-forget below — so the `async` this shipped
 * with bought nothing and cost something real: the GAME's spawn path is
 * synchronous (`spawnAll` at boot, and `rebuildCast` from a panel callback
 * that does hull work immediately after it), and an async factory would have
 * forced both of those async to satisfy a promise that never suspends.
 * Rippling `await` into a panel callback is exactly the kind of "small"
 * change that admits a frame between steps that assume none.
 *
 * lab-main's `await createCharacterView(...)` is unaffected: awaiting a
 * non-promise is legal, yields the value, and still costs one microtask — so
 * its setDrawFn/gooLayer ordering is bit-identical either way.
 */
export function createCharacterView(opts: CharacterViewOpts): CharacterView {
  const base = characterEntry(opts.name);
  const entry = opts.bodySource ? { ...base, src: opts.bodySource } : base;
  const out = { palette: null as FleshMaterial | null };
  const body = buildCharacterBody(
    entry, opts.start, opts.errors, opts.face, opts.override, out, opts.boneRatio,
  );
  const gpu = createZombieGpuView(body, typeof opts.gpu === 'function' ? opts.gpu(body) : opts.gpu);

  // The character's polygon kit and held prop, on the DEFAULT layer with the
  // floor and the reference cube — NOT SDF_LAYER. That is what puts them in
  // the polygonal pass whose depth the march already composites against
  // (sdf-layer.ts's header), so armour and gun occlude and are occluded by
  // flesh with nothing added here.
  //
  // Fire-and-forget: a kit or prop that fails to load must not take the lab
  // down with it, and there is nothing to fall back to — the character is
  // simply undressed/unarmed, which is exactly how it rendered before.
  let kit: KitOverlay | null = null;
  let heldProp: HeldProp | null = null;
  let disposed = false;
  let equipmentRetired = false;
  /** Sim seconds this view has posed, for the default idle heartbeat. */
  let lightsClock = 0;
  const wounds = createWoundRing(opts.name);
  const armed = opts.unarmed !== true;
  const muzzleFlash = armed && entry.profile.prop && opts.effectsScene ? createMuzzleFlash() : null;
  const armorSparks = entry.armoured === true && opts.effectsScene ? createArmorSparks() : null;
  // A convulsing brain (MotionProfile.fleshJiggle, the cerebrax) crackles with electricity while it seizes.
  const brainArcs = entry.profile.fleshJiggle && opts.effectsScene ? createBrainArcs() : null;
  if (brainArcs) opts.effectsScene!.add(brainArcs.object);
  if (muzzleFlash) opts.effectsScene!.add(muzzleFlash.object);
  if (armorSparks) opts.effectsScene!.add(armorSparks.object);
  const chaingun = entry.profile.gunner?.weapon === 'chaingun';
  // The warbull's launcher throws no brass: its rockets leave nothing behind.
  const casings = armed && isSoldierFamily(entry.profile) && entry.profile.gunner?.weapon !== 'rocket'
    ? (chaingun ? createShotgunCasings(256, 0xc8963c, casingsBatched) : createShotgunCasings(128, 0xc53424, casingsBatched)) : null;
  const ejection = createEjectionCycle();
  const ejectOrigin = new THREE.Vector3(), ejectRight = new THREE.Vector3();
  if (casings) opts.scene.add(casings.object);
  const kitUrl = opts.equipment?.kit ?? entry.kit;
  if (kitUrl) {
    // Breakable: the kit leaves with the anatomy under it (character-registry.ts kitSheds); armour also takes hits.
    const breakable = entry.armoured === true ? 'armour' : entry.kitSheds === true ? 'sheds' : false;
    const kitLoad = entry.kitOnly || entry.kitScale !== undefined ? loadKit(kitUrl, opts.renderer, [0, 0, 0], breakable,
      { only: entry.kitOnly, scale: entry.kitScale }) : loadKit(kitUrl, opts.renderer, [0, 0, 0], breakable);
    kitLoad
      .then(k => {
        if (disposed || equipmentRetired) { k.dispose(); return; }
        kit = k; opts.dressKitFlesh?.(k.object, out.palette); applyKitBeam(k.object); opts.scene.add(k.object, k.debris);
        view.onEquipmentLoaded?.();
      })
      .catch(e => console.error(`[kit] ${kitUrl} failed to load; rendering the body undressed`, e));
  }
  if (armed && entry.profile.prop) {
    const propUrl = opts.equipment?.prop ?? entry.profile.prop.url;
    loadHeldProp(propUrl, opts.renderer, entry.profile.prop.muzzle)
      .then(p => {
        if (disposed || equipmentRetired) { p.dispose(); return; }
        heldProp = p; applyKitBeam(p.object); opts.scene.add(p.object);
        view.onEquipmentLoaded?.();
      })
      .catch(e => console.error(`[prop] ${propUrl} failed to load; rendering unarmed`, e));
  }

  function surrenderEquipment(launch: (key: string, centre: Vec3) => Vec3, torso: Vec3, seed: number): SurrenderedEquipment | null {
    if (equipmentRetired) return null;
    const rolls = (key: string) => [hash01(key, 5, seed), hash01(key, 6, seed), hash01(key, 7, seed)] as const;
    const launchKit = (key: string, centre: Vec3) => kitBurstLaunch(launch(key, centre), centre, torso, rolls(key));
    const wreck = kit?.burst(launchKit, rolls, opts.seat) ?? null;
    const keptKit = wreck ? kit : null;
    if (keptKit) kit = null; // never posed: left for retireEquipment, which disposes it
    let prop: HeldProp | null = null;
    if (heldProp?.posed) {
      prop = heldProp;
      heldProp = null;
      prop.object.visible = true; // the sight cull's, while there was a body to cull
      if (!prop.released) {
        const m = prop.muzzle();
        const v = launchKit('prop', m);
        prop.release([v[0] * KIT_BURST.velGain, v[1] * KIT_BURST.velGain, v[2] * KIT_BURST.velGain], seed, opts.seat);
      }
    }
    return keptKit || prop ? { kit: keptKit, wreck, prop } : null;
  }

  function retireEquipment(): void {
    if (equipmentRetired) return;
    equipmentRetired = true;
    kit?.object.removeFromParent();
    kit?.dispose();
    heldProp?.object.removeFromParent();
    heldProp?.dispose();
    kit = null;
    heldProp = null;
    muzzleFlash?.dispose();
    armorSparks?.dispose();
    brainArcs?.dispose();
    casings?.dispose();
  }

  const view: CharacterView = {
    entry,
    body,
    gpu,
    wounds,
    get palette() { return out.palette; },
    get kit() { return kit; },
    get prop() { return heldProp; },
    pose(body, bound, bodyYaw, sinceFire, frame, dt, releaseSeed, damageBody, barrelSpin = 0, armor = null, lights = null, arcs = null) {
      if (equipmentRetired) { brainArcs?.update(null, dt); return; }
      lightsClock += dt;
      brainArcs?.update(arcs, dt);
      kit?.glow(lights ?? statusLights({ mode: 'idle', t: lightsClock, phase: releaseSeed * 0.37 }));
      // Polygon halves ride the rig: the kit from per-bone frames, the gun from
      // the motion frame's gun pose (right forearm). Collapse and gib release
      // the gun; the kit simply keeps following the (fallen) rig.
      casings?.step(dt, opts.ground);
      if (!kit && !heldProp) {
        ejection.update(sinceFire, false);
        return;
      }
      // kitFrames = boneFrames, but a jaw bone takes the `on jaw` prims' own transform (rig-bind.ts; the cinematic goblin's lower
      // teeth): pass the bound applyRig was given, gape included.
      // Anchor the Mauler's dentures to the same clamped head as the flesh during turns.
      const rigidSkull = entry.name === 'windlass' || entry.name.startsWith('windlass-')
        || entry.name === 'chaingunner' || entry.name === 'mauler-iron' || entry.name === 'mauler';
      const frames = kitFrames(body, bound, bodyYaw, rigidSkull);
      const armorSpec = entry.profile.armor?.spec;
      const events=kit?.pose(frames, { body: damageBody ?? body, wounds: wounds.all(), bodyYaw, dt,
        armor: armor && armorSpec ? { spec: armorSpec, shed: armor.shed, hits: armor.hits } : null,
        ground: opts.ground ?? null, seat: opts.seat ?? null }) ?? [];
      // Sparks with no kit loaded yet (the juggernaut before his glTF is built)
      // still show the round glancing off.
      if (!kit && armor) for (const p of armor.hits) armorSparks?.burst(p, 5);
      for(const e of events) armorSparks?.burst(e.point,e.kind==='armor-shed'?10:5);
      armorSparks?.step(dt);
      if (heldProp) {
        if (frame?.gun && !heldProp.released) {
          heldProp.pose(frame.gun, sinceFire, rotateYaw([1, 0, 0], bodyYaw), barrelSpin);
        }
        if (frame?.collapsed && !heldProp.released) heldProp.release([0, 0, 0], releaseSeed, opts.seat);
        heldProp.step(Math.min(dt, 1 / 30), 0, opts.ground);
        if (ejection.update(sinceFire, !!frame?.gun && !heldProp.released) && casings) {
          // Receiver's right-side port, using the rendered gun's recoil transform.
          heldProp.object.updateWorldMatrix(true, false);
          ejectOrigin.set(.038, .006, -.025).applyMatrix4(heldProp.object.matrixWorld);
          ejectRight.set(1, 0, 0).transformDirection(heldProp.object.matrixWorld);
          casings.eject(ejectOrigin.toArray() as Vec3, ejectRight.toArray() as Vec3, opts.seat);
        }
        // Gas begins just outside the bore, so the barrel doesn't punch a
        // black hole through the hot core when viewed from the side.
        muzzleFlash?.pose(!heldProp.released && frame?.gun ? heldProp.muzzle(0.018) : null, sinceFire);
      }
    },
    muzzle() {
      return heldProp ? heldProp.muzzle() : null;
    },
    releaseProp(vel, seed) {
      heldProp?.release(vel, seed, opts.seat);
      muzzleFlash?.pose(null, Infinity);
    },
    debris() {
      return { casings: casings?.debris() ?? [], prop: heldProp?.dropped() ?? null, kit: kit?.dropped() ?? [] };
    },
    resetEquipment() {
      if (equipmentRetired) return;
      ejection.reset();
      kit?.resetDamage();
      armorSparks?.reset();
      brainArcs?.reset();
      heldProp?.reset();
      muzzleFlash?.pose(null, Infinity);
    },
    surrenderEquipment,
    retireEquipment,
    dispose() {
      if (disposed) return;
      disposed = true;
      retireEquipment();
      wounds.dispose();
      gpu.dispose();
    },
  };
  return view;
}
