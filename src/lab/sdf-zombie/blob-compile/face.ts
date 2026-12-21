// src/lab/sdf-zombie/blob-compile/face.ts
//
// Validate generated face and sheet parameters and attach face morphs by tag.

import { type BlobDoc, BlobError } from '../blob-ast';
import type { PrimDef } from '../types';
import { DEFAULT_FACE, facePrims, type FaceParams, type FacePrim } from '../face';
import { DEFAULT_SHEET, type FaceSheetParams } from '../blob-face-sheet';

/**
 * The only valid `.blob` face parameter names — every key of `FaceParams`,
 * read off `DEFAULT_FACE` rather than duplicated by hand so the two can never
 * drift apart.
 */
const FACE_KEYS = Object.keys(DEFAULT_FACE) as (keyof FaceParams)[];
const FACE_KEY_SET = new Set<string>(FACE_KEYS);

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
      // Every entry in `doc.face` was written by `parseNamedNumberLine`, which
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

/** The face block's `morph <tag> ...` lines (Task 15) attached to the generated face prims by tag. A tag the face does not
 *  generate (an unknown name, or `brow`/`nose` turned off by its numbers) is an error at the morph line. */
function withFaceMorphs(prims: FacePrim[], doc: BlobDoc): FacePrim[] {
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

// Tags identify morph targets during compilation. The scaled body accepts only
// fields with known units, so remove the tags after resolving the targets.
export function compileFacePrims(doc: BlobDoc, face: FaceParams): PrimDef[] {
  return withFaceMorphs(facePrims(face), doc).map(p => {
    const { tag: _tag, ...rest } = p;
    return rest;
  });
}
