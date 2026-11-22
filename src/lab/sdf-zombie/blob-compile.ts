// src/lab/sdf-zombie/blob-compile.ts
//
// Compiles a parsed `.blob` document into a BodyDef, plus its face, face sheet and flesh palette.

import { type BlobDoc, type BlobPart, BlobError } from './blob-ast';
import {
  STRAND_COUNT_MAX, STRAND_CYCLES_MAX, STRAND_CYCLES_MIN,
  STRAND_FAT_MAX, STRAND_FAT_MIN, STRAND_WAVE_MAX,
} from './strand';
import type { BodyDef, BoneDef, PrimDef, Vec3 } from './types';
import { DEFAULT_FACE, facePrims, type FaceParams } from './face';

/** No wrinkles. Typed so the ?? fallbacks below stay a Vec3, not a number[]. */
const ZERO_FREQ: Vec3 = [0, 0, 0];
import { DEFAULT_SHEET, type FaceSheetParams } from './blob-face-sheet';
import { FLESH_PRESETS, type FleshMaterial } from './material';
import { scaleBodyDef } from './body-scale';

/**
 * The only valid `.blob` face parameter names — every key of `FaceParams`,
 * read off `DEFAULT_FACE` rather than duplicated by hand so the two can never
 * drift apart.
 */
const FACE_KEYS = Object.keys(DEFAULT_FACE) as (keyof FaceParams)[];
const FACE_KEY_SET = new Set<string>(FACE_KEYS);

const RAD = Math.PI / 180;

/**
 * Angles → a direction vector, the ergonomic win borrowed from WAM.
 *
 * On `up`/`down` bases, both angles are AUTHOR-FACING conventions that don't
 * depend on which way the bone points: positive `pitch` tips the direction
 * toward +z, and positive `tilt` swings it toward +x, for both. An author
 * writing `pitch=5` means "tip it forward" whether that's a spine pointing
 * `up` or a forearm pointing `down` — so the zombie's 7-degree forward hunch
 * is a number you can reason about instead of the opaque `[0, 1, 0.12]`, and
 * the SAME number means the same thing lower down the skeleton.
 *
 * `side` and `fwd` don't follow that contract — see the inline comments
 * below for why. In short: on `side`, pitch is a no-op and tilt swings
 * toward +y, not +x (a sideways clavicle tilting "up"). On `fwd`, both
 * angles are inert.
 *
 * Magnitude is irrelevant: resolveBones normalises `dir` (resolve.ts:26), so
 * only the direction has to be right.
 */
export function dirVector(
  dir: 'up' | 'down' | 'side' | 'fwd', pitchDeg: number, tiltDeg: number,
): Vec3 {
  const base: Record<'up' | 'down' | 'side' | 'fwd', Vec3> = {
    up: [0, 1, 0], down: [0, -1, 0], side: [1, 0, 0], fwd: [0, 0, 1],
  };
  const [x0, y0, z0] = base[dir];

  // Pitch: y toward z, tipping toward +z regardless of the sign of y0.
  //
  // A plain rotation about X — y1 = y0 cos p - z0 sin p, z1 = y0 sin p + z0
  // cos p — carries `up` (y0 = +1) toward +z but `down` (y0 = -1) toward -z,
  // because the rotation's direction is fixed in world space while the base
  // it's rotating away from is not. That is the bug this function used to
  // have: `pitch=5` tipped a spine forward and a forearm backward.
  //
  // Scaling the rotation angle by sign(y0) — equivalently, always rotating
  // the same way RELATIVE TO the base's own vertical direction rather than
  // relative to world +y — cancels that dependency. Expanded out, the
  // y0-toward-z contribution becomes `|y0| * sin(p)`: positive for both `up`
  // and `down`. `side` has y0 = 0, so `sign(y0) = 0` and pitch is correctly a
  // no-op there — there is no vertical component for it to act on.
  const p = pitchDeg * RAD;
  const ySign = Math.sign(y0);
  const y1 = y0 * Math.cos(p) - ySign * z0 * Math.sin(p);
  const z1 = Math.abs(y0) * Math.sin(p) + z0 * Math.cos(p);

  // Tilt: y toward x, always toward +x regardless of the sign of y1 — the
  // exact twin of the pitch fix above, and the same bug: a plain rotation
  // about Z sends `down` (y1 < 0) toward +x but `up` (y1 > 0) toward -x for
  // the same positive tilt, because `-y1 * sin(t)` flips sign with y1. Using
  // `|y1| * sin(t)` instead makes the x contribution positive for both.
  //
  // Unlike pitch, the `x0`-cross term in `y2` is deliberately left
  // UNCOMPENSATED. Across the four base directions `x0` and `y1` are never
  // both nonzero at this point: `x0` is nonzero only for `side` (where pitch
  // always leaves `y1` at exactly 0), and `y1` is nonzero only for `up` and
  // `down` (where `x0` is 0). So `side`'s current behaviour — tilting a
  // sideways bone swings it toward +y (`troll.wam`'s clavicle relies on
  // this) — comes entirely from that `x0` term, and reworking it to mirror
  // pitch's `sign(y1)`-scaled cross term would zero it out for no gain: it
  // would only ever fire in a combination that cannot occur here.
  const t = tiltDeg * RAD;
  const x2 = x0 * Math.cos(t) + Math.abs(y1) * Math.sin(t);
  const y2 = x0 * Math.sin(t) + y1 * Math.cos(t);

  return [x2, y2, z1];
}

/**
 * Merges a `.blob` face block over the tuned defaults.
 *
 * Validates every key against `FaceParams` rather than trusting the blanket
 * spread that used to sit here. `doc.face` is a `Record<string, number>` —
 * `blob-parse.ts` never checks the parameter NAME, only that its value is a
 * number — so a typo (`headRadus` for `headRadius`) used to be silently
 * accepted: the bad key rode along as an inert extra property while
 * `headRadius` quietly kept `DEFAULT_FACE`'s default, with no error anywhere.
 * That is exactly the silent-shadowing class already fixed several times in
 * `blob-parse.ts`, and it bites hardest here: Task 5 hand-types all 14 face
 * parameter names into `zombie.blob`, where a typo would produce a subtly
 * wrong face with nothing to catch it.
 */
export function compileFace(doc: BlobDoc): FaceParams {
  const face: FaceParams = { ...DEFAULT_FACE };
  for (const [key, value] of Object.entries(doc.face ?? {})) {
    if (!FACE_KEY_SET.has(key)) {
      // Every entry in `doc.face` was written by `parseFaceLine`, which
      // pushes the SAME line into `faceTrivia` with that key as `words[0]`
      // (blob-parse.ts) — so this lookup always finds a real line. The `!`
      // records that invariant rather than inventing a fake location on a
      // lookup miss. `doc.face` is last-write-wins on a repeated key, but
      // `.find()` reports the FIRST line with that key — a key typo'd twice
      // points at the earlier occurrence. Low-stakes: it's the same bad key
      // text either way, just not always the exact line that "won".
      const line = doc.faceTrivia.find(l => l.words[0] === key)!;
      throw new BlobError(
        `unknown face parameter "${key}" — expected one of ${FACE_KEYS.join(', ')}`,
        line.line, line.indent + 1,
      );
    }
    face[key as keyof FaceParams] = value;
  }
  return face;
}

/**
 * A character's own face-sheet parameters, or null if it did not declare a
 * `sheet` block — in which case it wears the shared zombie sheet, which is what
 * every character did before generated faces existed.
 *
 * Validated the same way `compileFace` validates the `face` block, and for the
 * same reason: an unknown key would otherwise be silently ignored while the
 * intended parameter quietly kept its default.
 */
export function compileSheet(doc: BlobDoc): FaceSheetParams | null {
  if (doc.sheet === null) return null;
  const valid = new Set(Object.keys(DEFAULT_SHEET));
  for (const key of Object.keys(doc.sheet)) {
    if (valid.has(key)) continue;
    const at = doc.sheetTrivia.find(l => l.words[0] === key);
    throw new BlobError(
      `unknown sheet parameter "${key}" — expected one of ${[...valid].join(', ')}`,
      at ? at.line : 0, at ? at.indent + 1 : 1);
  }
  const out = { ...DEFAULT_SHEET, ...doc.sheet } as FaceSheetParams;
  if (out.decal > 0.5 && doc.sheetImage === null) {
    const at = doc.sheetTrivia.find(l => l.words[0] === 'decal');
    throw new BlobError('sheet "decal 1" needs an "image <file>" line to paste',
      at ? at.line : 0, at ? at.indent + 1 : 1);
  }
  return out;
}

/** The decal image a `sheet` block names, or null. See BlobDoc.sheetImage. */
export function compileSheetImage(doc: BlobDoc): string | null {
  return doc.sheetImage;
}

/**
 * The preset a `palette` block is a PARTIAL override of.
 *
 * A character declares only what makes it that character — a goblin says it is
 * green and matte and leaves scatter and wound colours alone — so the rest has
 * to come from somewhere fixed. Deliberately a NAMED preset rather than
 * "whatever the lab panel currently has selected": a character's look must not
 * depend on a dropdown, or the same `.blob` renders differently in the lab, in
 * a turntable capture and in the game. `henenlotter-latex` because it is the
 * lab's own default, so a palette that overrides nothing is a no-op.
 */
const PALETTE_BASE = FLESH_PRESETS['henenlotter-latex'];

/**
 * A character's own flesh material, or null if it declared no `palette` block
 * — in which case it wears whatever preset the lab has selected, which is what
 * every character did before palettes existed, and is most of why the whole
 * cast read as one pink creature in different shapes.
 *
 * Keys are `FleshMaterial`'s own field names, read off the base preset rather
 * than duplicated as a friendlier alias table, for the reason `compileFace`
 * gives: an alias table is a second list that can silently drift from the
 * first. The arity of each key comes from the same place — a field whose
 * reference value is an array wants three numbers, everything else wants one —
 * so adding a field to `FleshMaterial` makes it authorable here with no change
 * to this function.
 */
export function compilePalette(doc: BlobDoc): FleshMaterial | null {
  if (doc.palette === null) return null;
  const out: FleshMaterial = {
    ...PALETTE_BASE,
    baseColor: [...PALETTE_BASE.baseColor],
    deepColor: [...PALETTE_BASE.deepColor],
    charColor: [...PALETTE_BASE.charColor],
    mottleColor: [...PALETTE_BASE.mottleColor],
  };
  const keys = Object.keys(PALETTE_BASE) as (keyof FleshMaterial)[];
  for (const [key, nums] of Object.entries(doc.palette)) {
    const at = doc.paletteTrivia.find(l => l.words[0] === key);
    const line = at ? at.line : 0, col = at ? at.indent + 1 : 1;
    if (!keys.includes(key as keyof FleshMaterial))
      throw new BlobError(
        `unknown palette parameter "${key}" — expected one of ${keys.join(', ')}`, line, col);
    const isColor = Array.isArray(PALETTE_BASE[key as keyof FleshMaterial]);
    if (isColor && nums.length !== 3)
      throw new BlobError(`palette parameter "${key}" is a colour and needs 3 numbers (linear r g b)`, line, col);
    if (!isColor && nums.length !== 1)
      throw new BlobError(`palette parameter "${key}" is a single number, got ${nums.length}`, line, col);
    // Checked immediately above, so the casts record the arity rather than
    // asserting past an unknown.
    if (isColor) (out[key as 'baseColor']) = [nums[0]!, nums[1]!, nums[2]!];
    else (out[key as 'wetness']) = nums[0]!;
  }
  return out;
}

/**
 * `face` defaults to `compileFace(doc)`, which validates `doc.face`'s keys and
 * throws on an unknown one — but a default parameter only fires when the caller
 * OMITS the argument. Passing an explicit face (say, one merged from live panel
 * overrides) silently skips that validation: `doc.face` is never even read.
 *
 * This is not hypothetical. `lab-main.ts` always supplies an explicit face, so
 * the unknown-key check was dead in the lab from the moment it was written, and
 * every unit test missed it because they all omit the argument and take the
 * default. **If your caller always supplies a face, call `compileFace(doc)`
 * yourself first** to get the validation back.
 */
/**
 * Compiles ONE parsed part line into a PrimDef — the single grammar-to-engine
 * translation both the `body` block and the `bones` block (wound pass r2)
 * go through. The bones block reuses the body grammar word for word, so it
 * gets the same per-kind validation for free: the groove-zero, chamfer-carve,
 * chamfer-shell, r2=-on-blob and bend=-on-blob rejections below all fire for
 * an authored bone line too, at the same line and column.
 *
 * The caller decides the OP: body parts compile to what they wrote (a carve
 * is a sub); the bones block FORCES `op: 'bone'` on the result, because a
 * bone authored in the body grammar is still a bone no matter which words
 * placed it.
 */
function partToPrim(p: BlobPart): PrimDef {
    // A chamfered CARVE would fold through smax, and a chamfered subtraction
    // is a different operator with its own sign conventions — the shader's
    // carve pass deliberately does not read the profile. Rejecting it here is
    // what keeps that from silently doing the wrong thing: without this the
    // author gets a normal fillet-carve and no diagnostic.
    // A groove that cuts nothing is almost certainly a forgotten argument, not
    // an intentional no-op: with width 0 the channel is nowhere and with depth
    // 0 it is infinitely shallow, so the primitive silently does nothing at all
    // while still costing a slot in the fold and a row in the texture.
    if (p.kind === 'groove' && (p.grooveDepth <= 0 || p.grooveWidth <= 0))
      throw new BlobError(
        'groove needs depth= and width= above zero, or it cuts nothing',
        p.src.line, p.src.indent + 1);
    if (p.chamfer && p.kind === 'carve')
      throw new BlobError(
        'chamfer is not supported on a carve — carving folds through smax, '
        + 'which has no chamfered form here', p.src.line, p.src.indent + 1);
    // A shell's cut edge is rounded by `rim`, never by the fold profile; the
    // shell field folds with the round smooth-min regardless, so a `chamfer`
    // flag on a shell is silently meaningless and should fail loudly.
    if (p.chamfer && p.kind === 'shell')
      throw new BlobError(
        'chamfer is not supported on a shell — a shell folds round; round its cut '
        + 'edge with rim=', p.src.line, p.src.indent + 1);
    // A taper needs two ENDS to run between. A `blob` is a sphere (a === b
    // unless `tip=` displaces it), so `r2=` on one with no `tip=` is silently
    // meaningless — the round cone collapses to its larger sphere.
    if (p.radiusB !== null && p.kind === 'blob' && p.tip === null)
      throw new BlobError(
        'r2= needs something to taper ALONG: use it on a bar, or give the blob '
        + 'a tip=(x,y,z) so its far end sits somewhere else', p.src.line, p.src.indent + 1);
    // Same argument for a bend, and for the same reason a bent sphere is not
    // a shape anyone can reason about: with both ends coincident the control
    // point is defined against a midpoint that does not exist.
    if (p.bend !== null && p.kind === 'blob' && p.tip === null)
      throw new BlobError(
        'bend= needs two distinct ends to curve BETWEEN: use it on a bar, or '
        + 'give the blob a tip=(x,y,z) so its far end sits somewhere else',
        p.src.line, p.src.indent + 1);
    // A shell thins a CLOSED base field to a sheet; sdShellWrap takes that
    // base from the capsule path. Boxing the base is a shape nobody has asked
    // for and the spec puts out of scope, so it fails rather than silently
    // producing a boxed sheet nobody designed. This runs BEFORE the
    // argument-level box checks below (same ordering as chamfer-on-carve/shell
    // ahead of r2/bend-on-blob above): a `shell ... box bend=(...)` is a kind
    // mismatch, not an argument mismatch, and `box` is the thing to drop —
    // if the bend= check ran first it would tell the author to drop `bend`,
    // which does not fix anything.
    // WRINKLES are gated on BOTH parameters being non-zero — that is what
    // keeps an unwarped shell bit-identical — so half a pair is a silent
    // no-op: the author writes `warp=0.012`, the emitter echoes it back, and
    // the cloth comes out flat. Fail with the line instead. This is the same
    // class as `chamfer` on a shell, and it is caught here rather than
    // clamped because there is no sensible frequency to guess.
    const wf = p.warpFreq ?? ZERO_FREQ;
    const wfLen = Math.hypot(wf[0]!, wf[1]!, wf[2]!);
    const wa = p.warpAmp ?? 0;
    if (wa !== 0 && wfLen === 0)
      throw new BlobError(
        'warp= needs a warpFreq= to go with it — amplitude alone is a silent '
        + 'no-op. Wrinkles are metres of displacement at radians per metre; '
        + 'try warpFreq=40 for a fine weave, 15 for a heavy drape, or '
        + 'warpFreq=(20,0,20) for pleats that run vertically',
        p.src.line, p.src.indent + 1);
    const ru = p.ruffle ?? 0;
    if (ru < 0 || (ru > 0 && (p.kind !== 'shell' || wfLen === 0)))
      throw new BlobError(
        'ruffle= is a shell edge\'s wander into the sheet, in metres (>= 0): it needs a shell and a warpFreq= for '
        + 'its lattice', p.src.line, p.src.indent + 1);
    if (wfLen !== 0 && wa === 0 && ru === 0)
      throw new BlobError(
        'warpFreq= without warp= does nothing — set warp= to the wrinkle '
        + 'amplitude in metres', p.src.line, p.src.indent + 1);
    // Wrinkles live on the SHEET. On anything else the parser still reads the
    // arguments and the compiler would drop them, which is the silent-echo
    // failure again.
    if ((wa !== 0 || wfLen !== 0) && p.kind !== 'shell')
      throw new BlobError(
        `warp= is only supported on a shell — a ${p.kind} is a solid mass, not `
        + 'cloth. Author the garment as a shell, or drop warp=',
        p.src.line, p.src.indent + 1);
    // THE CAP IS ON THE PRODUCT, not on either factor. The sheet is the level
    // set of `base + warp`, and a displaced level set does not tear however
    // large the displacement — what breaks it is the warp's GRADIENT growing
    // enough to cancel the base's. That gradient is bounded by |A| * |F|, so
    // at |A| * |F| >= 1 the combined gradient can reach zero: the surface
    // pinches, and the Lipschitz divisor the field is scaled by hits 2 and
    // the march halves its step everywhere the cloth is on screen. Both are
    // the same number, which is why one check covers them.
    //
    // Wide amplitude at low frequency is a heavy drape and is fine; the
    // combination this rejects is deep AND fine, which is not a fabric.
    const warpLip = Math.abs(wa) * wfLen;
    if (warpLip >= 1)
      throw new BlobError(
        `warp=${wa} at warpFreq length ${wfLen.toFixed(1)} gives a warp gradient `
        + `of ${warpLip.toFixed(2)}, which can cancel the surface's own: the `
        + 'sheet pinches and the march halves its step. Keep warp * '
        + 'length(warpFreq) under 1 — deep wrinkles want a LOW frequency',
        p.src.line, p.src.indent + 1);
    if (p.box && p.kind === 'shell')
      throw new BlobError(
        'box is not supported on a shell — a shell thins a closed capsule; '
        + 'drop one of the two', p.src.line, p.src.indent + 1);
    // A box is swept along its segment as a rounded BOX, and sdRoundBox has
    // no bent, tapered or tip-displaced form. Each of these would otherwise
    // be silently dropped in the field while the emitter echoed it back, so
    // they fail here with the line rather than becoming a shape the author
    // wrote and never got.
    if (p.box && p.bend !== null)
      throw new BlobError(
        'bend= is not supported on a box — sdRoundBox has no bent form; use a '
        + 'chain of boxes at the inflections, or drop `box`',
        p.src.line, p.src.indent + 1);
    if (p.box && p.radiusB !== null)
      throw new BlobError(
        'r2= is not supported on a box — a box does not taper; use two boxes, '
        + 'or drop `box` for a round cone', p.src.line, p.src.indent + 1);
    if (p.box && p.tip !== null)
      throw new BlobError(
        'tip= is not supported on a box — its far end is the segment end; move '
        + 'the whole prim with offset=', p.src.line, p.src.indent + 1);
    // Deliberately NOT a clamp: above 1 the inset extent goes negative and the
    // field inverts, and a silent clamp would hide a typo in a character file.
    if (p.box && (p.round < 0 || p.round > 1))
      throw new BlobError(
        `round= must be between 0 and 1 (a fraction of r), got ${p.round}`,
        p.src.line, p.src.indent + 1);
    // STRAND (hairlock, 2026-09-05): the bundle-of-strands modifier. Every
    // rejection names the line and NONE clamps — a clamped wave or count is
    // a number whose authored value stopped being the value in effect.
    if (p.strand !== null) {
      // A strand bundle needs two ends to run between (its strands wave along
      // the curve parameter); a `blob` with no `tip=` has one point, and the
      // cross-section plane the strands repeat across is defined from a
      // tangent that does not exist. Same shape as the bend= rejection above.
      if (p.kind === 'blob' && p.tip === null)
        throw new BlobError(
          'strand= needs two distinct ends to run strands BETWEEN: use it on a '
          + 'bar, or give the blob a tip=(x,y,z) so its far end sits somewhere else',
          p.src.line, p.src.indent + 1);
      // A strand prim IS its own field construction (the tangent-capsule
      // fold in strand.ts); on a carve or groove it would silently never be
      // the cutter the words ask for, and on a shell or box it has no
      // meaning the field defines — so all four fail loudly.
      if (p.kind === 'carve' || p.kind === 'groove')
        throw new BlobError(
          'strand= is not supported on a carve/groove — strands are additive; '
          + 'a cutting bundle is a shape nobody has defined', p.src.line, p.src.indent + 1);
      if (p.kind === 'shell')
        throw new BlobError(
          'strand= is not supported on a shell — a shell thins a closed sweep; '
          + 'a bundle of strands is not one', p.src.line, p.src.indent + 1);
      if (p.box)
        throw new BlobError(
          'strand= is not supported on a box — strands repeat a swept tube, '
          + 'not a slab', p.src.line, p.src.indent + 1);
      if (!Number.isInteger(p.strand) || p.strand < 1 || p.strand > STRAND_COUNT_MAX)
        throw new BlobError(
          `strand= is an integer strand count, 1..${STRAND_COUNT_MAX}, got ${p.strand}`,
          p.src.line, p.src.indent + 1);
      // The 0.39 coverage budget is strand.ts's: past it the nearest strand
      // can sit outside the evaluated 3x3 neighbourhood and the repetition
      // stops being the union of strands. The static jitter spends
      // 0.4*wave of it, hence wave + 0.4*wave <= 0.39.
      if (p.strandWave < 0 || p.strandWave > STRAND_WAVE_MAX)
        throw new BlobError(
          `wave= is 0..${STRAND_WAVE_MAX} (the fold-coverage budget 0.39 less the `
          + `0.4x jitter), got ${p.strandWave}`, p.src.line, p.src.indent + 1);
      if (p.strandCycles < STRAND_CYCLES_MIN || p.strandCycles > STRAND_CYCLES_MAX)
        throw new BlobError(
          `cycles= is ${STRAND_CYCLES_MIN}..${STRAND_CYCLES_MAX}, got ${p.strandCycles}`,
          p.src.line, p.src.indent + 1);
      if (p.strandFat < STRAND_FAT_MIN || p.strandFat > STRAND_FAT_MAX)
        throw new BlobError(
          `fat= is ${STRAND_FAT_MIN}..${STRAND_FAT_MAX} (a fraction of the cell), got ${p.strandFat}`,
          p.src.line, p.src.indent + 1);
    }
    return {
      bone: p.bone,
      src: p.src.line,
      at: p.at,
      ...(p.to === null ? {} : { capTo: p.to }),
      radius: p.radius,
      ...(p.radiusB === null ? {} : { radiusB: p.radiusB }),
      scale: [p.wide, p.tall, p.deep] as Vec3,
      blendK: p.hard ? 0 : p.blend,
      ...(p.chamfer ? { blendProfile: 'chamfer' as const } : {}),
      limb: p.limb,
      ...(p.mirror ? { mirror: true } : {}),
      ...(p.side ? { side: p.side } : {}),
      ...(p.kind === 'carve' ? { op: 'sub' as const } : {}),
      ...(p.kind === 'groove'
        ? { op: 'groove' as const, grooveDepth: p.grooveDepth, grooveWidth: p.grooveWidth }
        : {}),
      ...(p.both ? { mirrorOffset: true } : {}),
      ...(p.offset ? { offset: p.offset as Vec3 } : {}),
      ...(p.tip ? { tip: p.tip as Vec3 } : {}),
      ...(p.bend ? { bend: p.bend as Vec3 } : {}),
      ...(p.color ? { color: p.color as Vec3 } : {}),
      ...(p.gloss === null ? {} : { gloss: p.gloss }),
      ...(p.glow === null ? {} : { glow: p.glow }),
      ...(p.shroud === null ? {} : { shroud: p.shroud }),
      ...(p.metal ? { metal: true } : {}),
      ...(p.core ? { core: true } : {}),
      ...(p.rigid ? { rigid: true } : {}),
      ...(p.skinned ? { skinned: true } : {}),
      ...(p.when ? { when: p.when } : {}),
      ...(p.lod ? { lod: p.lod } : {}),
      ...(p.morphs.length > 0 ? { morphs: p.morphs } : {}),
      ...(p.kind === 'shell'
        ? {
            shell: {
              thickness: p.thickness,
              clipNormal: p.clipNormal as Vec3,
              clipOffset: p.clipOffset,
              rim: p.rim,
              warpAmp: p.warpAmp ?? 0,
              warpFreq: p.warpFreq ?? ZERO_FREQ,
              ...((p.ruffle ?? 0) > 0 ? { ruffle: p.ruffle } : {}),
            },
          }
        : {}),
      ...(p.box ? { box: { round: p.round } } : {}),
      ...(p.strand === null ? {} : {
        strand: {
          count: p.strand,
          wave: p.strandWave,
          cycles: p.strandCycles,
          fat: p.strandFat,
        },
      }),
    } satisfies PrimDef;
}

/** The face block's `morph <tag> ...` lines (Task 15) attached to the generated face prims by tag. A tag the face does not
 *  generate (an unknown name, or `brow`/`nose` turned off by its numbers) is an error at the morph line. */
function withFaceMorphs(prims: ReturnType<typeof facePrims>, doc: BlobDoc): PrimDef[] {
  if (doc.faceMorphs.length === 0) return prims;
  for (const f of doc.faceMorphs) {
    if (!prims.some(p => p.tag === f.tag))
      throw new BlobError(`face morph: no generated face prim "${f.tag}" (this face has ${prims.map(p => p.tag).join(', ')})`,
        f.line, f.col);
  }
  return prims.map(p => {
    const f = doc.faceMorphs.find(m => m.tag === p.tag);
    return f ? { ...p, morphs: f.morphs } : p;
  });
}

const unit3 = (v: readonly number[]): Vec3 => {
  const n = Math.hypot(v[0]!, v[1]!, v[2]!) || 1;
  return [v[0]! / n, v[1]! / n, v[2]! / n];
};

export function compileBlob(doc: BlobDoc, face = compileFace(doc)): BodyDef {
  const bones: BoneDef[] = [
    { name: doc.rootBone, parent: null, dir: [0, 1, 0], length: doc.rootLen },
    ...doc.bones.map(b => ({
      name: b.name,
      parent: b.parent,
      dir: b.vec ? unit3(b.vec) : dirVector(b.dir, b.pitchDeg, b.tiltDeg),
      ...(b.vecR ? { dirR: unit3(b.vecR) } : {}),
      ...(b.off ? { offset: b.off } : {}),
      ...(b.offR ? { offsetR: b.offR } : {}),
      length: b.len,
      ...(b.lenR === undefined ? {} : { lengthR: b.lenR }),
      ...(b.hinge === undefined ? {} : { jawHinge: b.hinge }),
      side: b.side,
      mirror: b.mirror,
    } satisfies BoneDef)),
  ];

  const prims: PrimDef[] = doc.parts.map(partToPrim);

  const def: BodyDef = {
    name: doc.name,
    root: [0, doc.rootHeight, 0],
    bones,
    // facePrims() tags each prim for its own tests (`tag`), which is not a PrimDef field; scaleBodyDef rejects fields it has no unit for,
    // and nothing reads the tag off a compiled body, so it is dropped here (after the face-block `morph <tag>` lines have used it).
    prims: [...prims, ...withFaceMorphs(facePrims(face), doc).map(p => { const { tag: _tag, ...rest } = p as PrimDef & { tag?: string }; return rest as PrimDef; })],
    // Authored bones (a `bones` block) compile through the SAME partToPrim
    // path as body parts, then get `op: 'bone'` forced on: they are bones no
    // matter which words placed them. A line may opt into viscera with the
    // bare word `organ` (organs r3) — same array, same gates, different
    // material. They land on BodyDef.bonePrims — NEVER
    // on `prims` — so buildBody can expand/place them separately and every
    // unaudited prims consumer stays correct by construction. `ratio` rides
    // along only when the author wrote one (null = untouched); buildBody
    // applies DEFAULT_BONE_RATIO itself, and an explicit compile-time default
    // here would make `absent` and `defaulted` indistinguishable downstream.
    ...(doc.bonesBlock === null
      ? {}
      : {
          bonePrims: doc.bonesBlock.parts.map(p => ({
            ...partToPrim(p),
            op: p.organ ? 'organ' as const : 'bone' as const,
          })),
          ...(doc.bonesBlock.ratio === null ? {} : { boneRatio: doc.bonesBlock.ratio }),
        }),
  };

  // The model's `scale` line (1 when absent) is applied once, here, after the face prims are in, so everything downstream sees metres.
  return scaleBodyDef(def, doc.scale ?? 1);
}
