// src/lab/sdf-zombie/blob-parse/bones.ts
//
// Parse bone ratios and route authored bones and organs to their own part list.

import { type BlobLine, BlobError } from '../blob-ast';
import type { ParseState } from './state';
import { parsePart } from './parts';
import { wordCol } from './tokens';

/**
 * Handles one line inside a `bones` block (wound pass r2): `ratio <r>`, or an
 * authored bone part written in the BODY grammar — `parsePart` does the
 * parsing, this function only decides where the part lands and gates the two
 * kinds that could actually be a bone (`blob`/`bar`). A `carve`/`groove`/
 * `shell` line is rejected here, at the line, rather than at compile where
 * the same words would have to be re-interpreted as something they are not.
 *
 * `ratio` is the derivation fallback for bones the block does not name; it is
 * NOT the radius of anything. Negative or non-numeric throws — a ratio is a
 * fraction of flesh radius, and a nonsense one would either opt the character
 * out of bone silently (negative, after the `v < 0` check were dropped) or
 * NaN its way past every comparison.
 */
export function parseBonesLine(l: BlobLine, s: ParseState): void {
  s.doc.bonesBlock ??= { ratio: null, parts: [] };
  const head = l.words[0]!;
  if (head === 'ratio') {
    const v = Number(l.words[1]);
    if (!Number.isFinite(v) || v < 0)
      throw new BlobError('ratio needs a non-negative number', l.line, wordCol(l, 1));
    s.doc.bonesBlock.ratio = v;
    s.doc.bonesTrivia.push(l);
    return;
  }
  if (head !== 'blob' && head !== 'bar')
    throw new BlobError(
      `a bones line must be "blob", "bar" or "ratio", got "${head}"`,
      l.line, l.indent + 1);
  const added = parsePart(l, s.known);
  // strand= on a bone would DIVERGE: the GPU bone fold (applyBones) never
  // reads the strand row, so the bone would march solid while the CPU field
  // sees a bundle. Reject here rather than let the two fields disagree.
  if (added.strand !== null)
    throw new BlobError(
      'strand= is not supported in a bones block — the bone fold does not '
      + 'read strand rows (hair is flesh, not bone)', l.line, l.indent + 1);
  // morph= on a bone would do nothing: applyRig morphs flesh prims only (a face expression moves skin, not the skull).
  if (added.morphs.length > 0)
    throw new BlobError('morph= is not supported in a bones block (expressions move flesh, not bone)', l.line, l.indent + 1);
  s.doc.bonesBlock.parts.push(added);
}
