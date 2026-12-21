// src/lab/sdf-zombie/blob-compile/shape-checks.ts
//
// Reject incompatible part shapes and modifiers in source diagnostic order.

import { type BlobPart, BlobError } from '../blob-ast';
import {
  STRAND_COUNT_MAX, STRAND_CYCLES_MAX, STRAND_CYCLES_MIN, STRAND_FAT_MAX, STRAND_FAT_MIN, STRAND_WAVE_MAX,
} from '../strand';
import type { Vec3 } from '../types';

/** No wrinkles. Typed so the ?? fallbacks below stay a Vec3, not a number[]. */
export const ZERO_FREQ: Vec3 = [0, 0, 0];

export function checkShape(p: BlobPart): void {
  checkSweep(p);
  checkWarp(p);
  checkBox(p);
  checkStrand(p);
}

function checkSweep(p: BlobPart): void {
  // A groove that cuts nothing is almost certainly a forgotten argument, not
  // an intentional no-op: with width 0 the channel is nowhere and with depth
  // 0 it is infinitely shallow, so the primitive silently does nothing at all
  // while still costing a slot in the fold and a row in the texture.
  if (p.kind === 'groove' && (p.grooveDepth <= 0 || p.grooveWidth <= 0))
    throw new BlobError(
      'groove needs depth= and width= above zero, or it cuts nothing',
      p.src.line, p.src.indent + 1);
  // A chamfered CARVE would fold through smax, and a chamfered subtraction
  // is a different operator with its own sign conventions — the shader's
  // carve pass deliberately does not read the profile. Rejecting it here is
  // what keeps that from silently doing the wrong thing: without this the
  // author gets a normal fillet-carve and no diagnostic.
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
}

function checkWarp(p: BlobPart): void {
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
}

function checkBox(p: BlobPart): void {
  // A shell thins a CLOSED base field to a sheet; sdShellWrap takes that
  // base from the capsule path. Boxing the base is a shape nobody has asked
  // for and the spec puts out of scope, so it fails rather than silently
  // producing a boxed sheet nobody designed. This runs BEFORE the
  // argument-level box checks below (same ordering as chamfer-on-carve/shell
  // ahead of r2/bend-on-blob above): a `shell ... box bend=(...)` is a kind
  // mismatch, not an argument mismatch, and `box` is the thing to drop —
  // if the bend= check ran first it would tell the author to drop `bend`,
  // which does not fix anything.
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
}

function checkStrand(p: BlobPart): void {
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
}
