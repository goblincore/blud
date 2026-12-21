// src/lab/sdf-zombie/blob-parse/appearance.ts
//
// Collect face parameters, tagged morphs, sheet settings and palette values with source lines.

import { type BlobLine, BlobError } from '../blob-ast';
import { parseMorph, type PrimMorph } from '../morph';
import type { ParseState } from './state';
import { sameMorphChannel, signWord } from './morphs';
import { wordCol } from './tokens';

// Face and sheet blocks share a numeric grammar with special handling
// for morphs and sheet images. Keep the original lines for emitBlob.
export function parseNamedNumberLine(
  l: BlobLine, s: ParseState, what: 'face' | 'sheet',
): void {
  const [head, ...rest] = l.words;
  // Guard the tokenizer invariant before recording the original line.
  if (head === undefined)
    throw new BlobError(`${what} line has no parameter name`, l.line, l.indent + 1);
  // The one string-valued sheet parameter: `image <file>`. A decal sheet is a
  // baked PNG, not a set of numbers, and a filename is not worth a block of
  // its own.
  if (what === 'sheet' && head === 'image') {
    const file = rest[0];
    if (file === undefined || rest.length !== 1)
      throw new BlobError('sheet image expects exactly one filename', l.line, wordCol(l, 1));
    s.doc.sheet ??= {};
    s.doc.sheetImage = file;
    s.doc.sheetTrivia.push(l);
    return;
  }
  // `morph <tag> <channel>:<terms>...` (Task 15): morphs on a generated face prim. The tag is checked against the generated prims
  // in compileBlob (whether `brow`/`nose` exist depends on the numbers); the terms are morph.ts's, one word per channel.
  if (what === 'face' && head === 'morph') {
    const tag = rest[0];
    if (tag === undefined || rest.length < 2)
      throw new BlobError('face morph expects a prim tag and at least one <channel>:<terms>, e.g. morph brow squint:(0,-0.003,0)',
        l.line, wordCol(l, 0));
    const morphs: PrimMorph[] = [];
    rest.slice(1).forEach((w, i) => {
      let m: PrimMorph;
      try { m = parseMorph(w); } catch (e) { throw new BlobError((e as Error).message, l.line, wordCol(l, i + 2)); }
      if (morphs.some(o => sameMorphChannel(o, m)))
        throw new BlobError(`face morph ${tag}: channel ${m.channel}${signWord(m)} appears twice on one line`, l.line, wordCol(l, i + 2));
      morphs.push(m);
    });
    if (s.doc.faceMorphs.some(f => f.tag === tag))
      throw new BlobError(`face morph ${tag}: one line per prim; put every channel on it`, l.line, wordCol(l, 1));
    s.doc.faceMorphs.push({ tag, morphs, line: l.line, col: wordCol(l, 1) });
    s.doc.faceTrivia.push(l);
    return;
  }
  const v = Number(rest[0]);
  if (!Number.isFinite(v))
    throw new BlobError(`${what} parameter "${head}" is not a number`, l.line, wordCol(l, 1));
  if (what === 'sheet') {
    s.doc.sheet ??= {};
    s.doc.sheet[head] = v;
  } else {
    s.doc.face ??= {};
    s.doc.face[head] = v;
  }
  (what === 'sheet' ? s.doc.sheetTrivia : s.doc.faceTrivia).push(l);
}

/**
 * Handles one line inside a `palette` block: `name` followed by ONE or THREE
 * numbers (`roughness 0.55`, `base 0.34 0.42 0.22`).
 *
 * Deliberately not folded into `parseNamedNumberLine`, which the `face` and
 * `sheet` blocks share. Those are flat `Record<string, number>` maps and the
 * shared parser exists because the two are the same shape and would otherwise
 * drift. A palette is NOT the same shape — it mixes scalars and RGB triples —
 * so joining them would mean widening `doc.face` and `doc.sheet` to number
 * arrays too, and every face consumer would then have to unwrap a
 * one-element array for no gain.
 *
 * Arity is recorded here but judged by `compilePalette`, which knows which
 * keys are colours. Rejecting anything other than 1 or 3 numbers at this
 * level is still worth doing: it turns a truncated colour into a parse error
 * pointing at the line, rather than a silently accepted two-channel value.
 */
export function parsePaletteLine(l: BlobLine, s: ParseState): void {
  const [head, ...rest] = l.words;
  if (head === undefined)
    throw new BlobError('palette line has no parameter name', l.line, l.indent + 1);
  if (rest.length !== 1 && rest.length !== 3)
    throw new BlobError(
      `palette parameter "${head}" takes 1 number or 3 (linear r g b), got ${rest.length}`,
      l.line, wordCol(l, 1));
  const nums = rest.map((w, i) => {
    const v = Number(w);
    if (!Number.isFinite(v))
      throw new BlobError(
        `palette parameter "${head}" is not a number`, l.line, wordCol(l, i + 1));
    return v;
  });
  s.doc.palette ??= {};
  s.doc.palette[head] = nums;
  s.doc.paletteTrivia.push(l);
}
