// src/lab/sdf-zombie/blob-parse/skeleton.ts
//
// Parse root and bone declarations and track mirror blocks and known parent names.

import { type BlobBone, type BlobLine, BlobError } from '../blob-ast';
import { numArg, strArg } from './arguments';
import type { ParseState } from './state';
import { wordCol } from './tokens';

const DIRS = ['up', 'down', 'side', 'fwd'] as const;
type DirName = (typeof DIRS)[number];

/**
 * Finds `dir=` by search rather than a fixed word index — unlike `on` in
 * `parsePart` or the limb word in `limbArg`, `dir=` isn't pinned to a
 * particular position in the line, so a bad value's column has to be
 * located the same way `numArg` locates `key=` before reporting a column:
 * `findIndex` first, then `wordCol` on that index. This used to report a
 * bad `dir=` value at `l.indent + 1` (the start of the line) instead —
 * the same "points at the wrong end of the line" bug the `root ... at`
 * column fix addressed for a different keyword; `col` is supposed to
 * always land on the offending token.
 */
function dirArg(l: BlobLine): DirName {
  const idx = l.words.findIndex(w => w.startsWith('dir='));
  if (idx === -1) throw new BlobError('missing required "dir="', l.line, l.indent + 1);
  const v = l.words[idx]!.slice(4) as DirName;
  if (!DIRS.includes(v))
    throw new BlobError(`dir must be one of ${DIRS.join('|')}, got "${v}"`, l.line, wordCol(l, idx));
  return v;
}

/**
 * Handles one line already known to be inside a `skeleton` block:
 * `mirror`/`end`, `root`, or `bone`. Any other keyword is a mistake in the
 * document — most likely a typo — and must be loud about it. Silently
 * skipping it would both drop a bone the author thought they declared AND
 * (since the line isn't pushed to `doc.structure` either) delete the line
 * outright the next time Task 8's emitter round-trips the document.
 */
export function parseSkeletonLine(l: BlobLine, s: ParseState): void {
  const [head, ...rest] = l.words;

  if (head === 'mirror') { s.inMirror = true; s.mirrorOpenedAt = l.line; s.doc.structure.push(l); return; }
  if (head === 'end') { s.inMirror = false; s.doc.structure.push(l); return; }

  if (head === 'root') {
    s.doc.structure.push(l);
    s.doc.rootBone = rest[0]!;
    // Surface syntax is `root pelvis at 0.92` — space-separated, not
    // `at=` — so this can't reuse `numArg` directly. It used to anyway, by
    // wrapping word 3 in a fake single-word `BlobLine` and calling
    // `numArg` on that. That broke `wordCol`'s column math (which sums the
    // lengths of the PRECEDING words to find where word 3 starts): with a
    // one-element `words` array there are no preceding words to sum, so
    // every error landed on col = indent + 1 — the "r" of "root" — no
    // matter where "at"'s value actually was. Reading the word directly
    // and using the real `wordCol(l, 3)` fixes that.
    const atWord = l.words[3];
    if (atWord === undefined)
      throw new BlobError('root needs "at <height>"', l.line, wordCol(l, 3));
    const height = Number(atWord);
    if (!Number.isFinite(height))
      throw new BlobError('"at" value is not a number', l.line, wordCol(l, 3));
    s.doc.rootHeight = height;
    // Optional `len=`. The root bone's LENGTH was hardcoded at 0.14 in
    // compileBlob — the zombie's pelvis — so every character inherited it
    // whatever its own height. On a 1.15 m goblin that is proportionally
    // almost twice what it should be. Defaults to 0.14, so zombie.blob and
    // its anchor test are unaffected.
    s.doc.rootLen = numArg(l, 'len', 0.14);
    s.known.add(s.doc.rootBone);
    return;
  }

  if (head === 'bone') {
    const name = rest[0]!;
    const parent = strArg(l, 'parent');
    if (parent === null) throw new BlobError('bone needs "parent="', l.line, l.indent + 1);
    if (!s.known.has(parent))
      throw new BlobError(`unknown parent "${parent}"`, l.line, l.indent + 1);
    // `lenR=` lengthens (or shortens) only the `.r` copy of a MIRRORED bone.
    // Outside a mirror block there is no right copy, so it is a mistake.
    const lenR = strArg(l, 'lenR') === null ? undefined : numArg(l, 'lenR');
    if (lenR !== undefined && !s.inMirror)
      throw new BlobError('lenR= only applies to a bone inside a mirror block', l.line, l.indent + 1);
    // `hinge=` moves the JAW's hinge along the skull (jaw.ts). Only the jaw bone hinges, so anywhere else it is a mistake.
    const hinge = strArg(l, 'hinge') === null ? undefined : numArg(l, 'hinge');
    if (hinge !== undefined && name !== 'jaw')
      throw new BlobError('hinge= only applies to the jaw bone', l.line, l.indent + 1);
    if (hinge !== undefined && !(hinge >= 0 && hinge <= 1))
      throw new BlobError('hinge= is a fraction along the skull bone, 0..1', l.line, l.indent + 1);
    s.doc.bones.push({
      name, parent, dir: dirArg(l),
      pitchDeg: numArg(l, 'pitch', 0), tiltDeg: numArg(l, 'tilt', 0),
      len: numArg(l, 'len'), ...(lenR === undefined ? {} : { lenR }), ...(hinge === undefined ? {} : { hinge }),
      side: numArg(l, 'side', 0),
      at: strArg(l, 'at') === null ? null : numArg(l, 'at'),
      mirror: s.inMirror, src: l,
    } satisfies BlobBone);
    s.known.add(name);
    return;
  }

  throw new BlobError(`unrecognized "${head}" in skeleton block`, l.line, l.indent + 1);
}
