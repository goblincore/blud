// src/lab/sdf-zombie/blob-parse/morphs.ts
//
// Read part morphs and distinguish signed channels shared by parts and generated faces.

import { type BlobLine, BlobError } from '../blob-ast';
import { parseMorph, type PrimMorph } from '../morph';
import { wordCol } from './tokens';

/** One word per channel AND side: `browDown+:` and `browDown-:` (one-sided, Task 16) are two words for one channel, legal together. */
export const sameMorphChannel = (a: PrimMorph, b: PrimMorph) => a.channel === b.channel && (a.sign ?? 0) === (b.sign ?? 0);
export const signWord = (m: PrimMorph) => (m.sign === 1 ? '+' : m.sign === -1 ? '-' : '');

/** Every `morph=<channel>:<terms>` word on the line (goblin expressions Task 12; morph.ts has the grammar), one per channel.
 *  Each error names the word's column. */
export function parseMorphArgs(l: BlobLine): PrimMorph[] {
  const out: PrimMorph[] = [];
  l.words.forEach((w, idx) => {
    if (!w.startsWith('morph=')) return;
    let m: PrimMorph;
    try {
      m = parseMorph(w.slice('morph='.length));
    } catch (e) {
      throw new BlobError((e as Error).message, l.line, wordCol(l, idx));
    }
    if (out.some(o => sameMorphChannel(o, m)))
      throw new BlobError(`morph=${m.channel}${signWord(m)}: appears twice on one line; put all its terms in one word`, l.line, wordCol(l, idx));
    out.push(m);
  });
  return out;
}
