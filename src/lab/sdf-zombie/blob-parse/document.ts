// src/lab/sdf-zombie/blob-parse/document.ts
//
// Dispatch model sections, maintain shared parser state and check document completion.

import { type BlobDoc, type BlobStance, BlobError } from '../blob-ast';
import { parseNamedNumberLine, parsePaletteLine } from './appearance';
import { parseBonesLine } from './bones';
import { parsePart } from './parts';
import { parseSkeletonLine } from './skeleton';
import { createParseState } from './state';
import { tokenize } from './tokens';

/**
 * Parses a whole document. Throws BlobError on the first problem.
 */
export function parseBlob(src: string): BlobDoc {
  const lines = tokenize(src);
  const s = createParseState();
  let section = '';

  for (const l of lines) {
    const [head, ...rest] = l.words;

    if (head === 'model') { s.doc.name = rest[0] ?? ''; section = 'model'; s.doc.structure.push(l); continue; }
    if (head === 'height' && section === 'model') { s.doc.height = Number(rest[0]); s.doc.structure.push(l); continue; }
    if (head === 'scale' && section === 'model') {
      const k = Number(rest[0]);
      if (!(k > 0) || !Number.isFinite(k))
        throw new BlobError(`scale must be a positive number, got "${rest[0] ?? ''}"`, l.line, l.indent + 1);
      s.doc.scale = k;
      s.doc.structure.push(l);
      continue;
    }
    if (head === 'stance' && section === 'model') {
      const v = rest[0];
      if (v !== 'humanoid' && v !== 'digitigrade')
        throw new BlobError(
          `stance must be humanoid or digitigrade, got "${v ?? ''}"`, l.line, l.indent + 1);
      s.doc.stance = v as BlobStance;
      s.doc.structure.push(l);
      continue;
    }
    if (head === 'skeleton' || head === 'body' || head === 'bones' || head === 'face' || head === 'sheet' || head === 'palette') { section = head; s.doc.structure.push(l); continue; }

    if (section === 'skeleton') { parseSkeletonLine(l, s); continue; }
    if (section === 'body') { s.doc.parts.push(parsePart(l, s.known)); continue; }
    if (section === 'bones') { parseBonesLine(l, s); continue; }
    if (section === 'face') { parseNamedNumberLine(l, s, 'face'); continue; }
    if (section === 'sheet') { parseNamedNumberLine(l, s, 'sheet'); continue; }
    if (section === 'palette') { parsePaletteLine(l, s); continue; }
  }

  if (s.inMirror) throw new BlobError('mirror block is never closed', s.mirrorOpenedAt, 1);
  if (!s.doc.rootBone) throw new BlobError('no "root" bone declared', 1, 1);
  s.doc.trailingTrivia = lines.trailing;
  return s.doc;
}
