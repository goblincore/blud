// src/lab/sdf-zombie/blob-parse/tokens.ts
//
// Tokenize .blob lines while preserving source columns, comments, blank lines and trailing trivia.

import type { BlobLine } from '../blob-ast';

/**
 * A `BlobLine[]` with one extra property: the comment/blank trivia that
 * followed the LAST significant line, if any. `tokenize` hangs trivia off
 * the NEXT significant line as it scans (see below) — trivia after the
 * final significant line has no "next line" to hang off, so it has to be
 * surfaced separately instead of silently falling out of the loop's local
 * state. `parseBlob` copies this into `BlobDoc.trailingTrivia`.
 *
 * Shaped as an array-plus-property, rather than `{ lines, trailing }`,
 * so every existing `tokenize(...)` call site — 25+ tests included — that
 * treats the result as a plain `BlobLine[]` keeps working unchanged.
 */
export interface TokenizedLines extends Array<BlobLine> {
  trailing: string[];
}

/**
 * Splits source into significant lines, hanging comment/blank trivia off the
 * next significant line. Deliberately dumb: no grammar knowledge lives here,
 * so the grammar can change without risking the trivia contract.
 */
export function tokenize(src: string): TokenizedLines {
  const out: BlobLine[] = [];
  let leading: string[] = [];

  src.split('\n').forEach((raw, i) => {
    const line = i + 1;
    const trimmed = raw.trim();

    if (trimmed === '' || trimmed.startsWith('#')) {
      // A trailing blank at end of file is not trivia for anything; the
      // document collects those separately.
      //
      // Pushing `raw`, not `trimmed`, matters for comment lines: zombie.blob
      // indents comments inside `skeleton`/`body`/`face` blocks (e.g. line 9,
      // "  # The upper body hunches..."), and `trimmed` throws that indent
      // away. Blank lines are unaffected either way — a line only reaches
      // this branch as "blank" once it already trims to '', so `raw` and
      // `trimmed` agree for those.
      leading.push(raw);
      return;
    }

    // A trailing comment belongs to THIS line, not the next one.
    const hash = raw.indexOf('#');
    const code = (hash === -1 ? raw : raw.slice(0, hash)).trimEnd();
    const trailing = hash === -1 ? null : raw.slice(hash).trim();

    out.push({
      line,
      indent: raw.length - raw.trimStart().length,
      words: code.trim().split(/\s+/).filter(Boolean),
      leading,
      trailing,
      raw,
    });
    leading = [];
  });

  // Whatever is still sitting in `leading` once the scan ends belongs to no
  // line — it's comment/blank trivia after the last significant line. Before
  // this, that trivia was silently dropped: a `.blob` file ending in a
  // comment lost it on round trip with no error, because nothing downstream
  // ever looked at the loop's final `leading` value.
  return Object.assign(out, { trailing: leading });
}

/**
 * 1-based character column of `l.words[idx]`, reconstructed as
 * `indent + words joined by single spaces`.
 *
 * `BlobLine` doesn't retain the raw line text, so this is a reconstruction
 * rather than a measurement, and it is exact only for lines whose words really
 * were separated by ONE space each. `tokenize` splits on `\s+`, so a source
 * line padded for column alignment — which the shipped character files do, to
 * keep `len=` and `blend=` in tidy columns — reconstructs one character short
 * per extra space, and the drift grows across the line.
 *
 * That is accepted: the column exists to point a human at roughly the right
 * token, and being a few characters early on an aligned line still does that.
 * Retaining the raw text on every `BlobLine` to make it exact would cost more
 * than the precision is worth. Do NOT "fix" this by changing `BlobLine` — the
 * emitter's trivia contract depends on that shape.
 */
export function wordCol(l: BlobLine, idx: number): number {
  let col = l.indent;
  for (let i = 0; i < idx; i++) col += l.words[i]!.length + 1; // +1 for the separating space
  return col + 1; // 1-based
}
