// src/lab/sdf-zombie/blob-parse/paint.ts
//
// Convert paint to linear RGB and read gloss, glow, shroud and metal options.

import { type BlobLine, BlobError } from '../blob-ast';
import { numArg, strArg } from './arguments';

/**
 * `color=rrggbb` -> linear RGB. BARE hex — `#` opens a comment in .blob, so
 * `color=#ff8000` reaches the parser as `color=` with nothing after it, and
 * that case gets its own message. Six digits only: a three-digit shorthand or
 * a bare name is a typo here, because every colour in a .blob is measured off
 * a reference and pasted, never typed from memory.
 */
function parseColorArg(l: BlobLine, raw: string | null): readonly [number, number, number] | null {
  if (raw === null) return null;
  if (raw === '' && l.raw.includes('color=#'))
    throw new BlobError('color=: # starts a comment in .blob — write the six hex digits bare, color=rrggbb', l.line, l.indent + 1);
  const m = /^([0-9a-fA-F]{6})$/.exec(raw);
  if (!m) throw new BlobError(`color= needs six hex digits, got "${raw}"`, l.line, l.indent + 1);
  const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const hex = m[1]!;
  return [0, 2, 4].map((i) => toLinear(parseInt(hex.slice(i, i + 2), 16) / 255)) as [number, number, number];
}

/** `gloss=0..1`, and only beside a `color=` — on flesh it would do nothing
 *  and silently doing nothing is how an author loses an hour. */
function parseGlossArg(l: BlobLine, painted: boolean): number | null {
  if (strArg(l, 'gloss') === null) return null;
  const g = numArg(l, 'gloss');
  if (g < 0 || g > 1) throw new BlobError(`gloss= is 0..1, got ${g}`, l.line, l.indent + 1);
  if (!painted) throw new BlobError('gloss= only means something on a coloured primitive; add color=rrggbb', l.line, l.indent + 1);
  return g;
}

/** The bare word `metal`, and only beside a `color=` — same gate and same
 *  reasoning as gloss: the shader keys both off the painted-prim row, so on
 *  flesh the word would shade nothing. */
function parseMetalArg(l: BlobLine, painted: boolean): boolean {
  if (!l.words.includes('metal')) return false;
  if (!painted) throw new BlobError('metal only means something on a coloured primitive; add color=rrggbb', l.line, l.indent + 1);
  return true;
}

/** `glow=0..1`, and only beside a `color=` — the glow COLOUR is the prim's
 *  own albedo (hard-surface design C: no new colour field, the authored
 *  intent stays on one line), so on flesh it would have nothing to emit.
 *  Same gate and same error voice as gloss: silently doing nothing is how an
 *  author loses an hour. */
function parseGlowArg(l: BlobLine, painted: boolean): number | null {
  if (strArg(l, 'glow') === null) return null;
  const g = numArg(l, 'glow');
  if (g < 0 || g > 1) throw new BlobError(`glow= is 0..1, got ${g}`, l.line, l.indent + 1);
  if (!painted) throw new BlobError('glow= only means something on a coloured primitive; add color=rrggbb', l.line, l.indent + 1);
  return g;
}

export function parsePaint(l: BlobLine) {
  const color = strArg(l, 'color');
  return {
    color: parseColorArg(l, color),
    gloss: parseGlossArg(l, color !== null),
    // Emissive strength uses the painted colour and occupies primClip.w.
    glow: parseGlowArg(l, color !== null),
    shroud: strArg(l, 'shroud') === null ? null : numArg(l, 'shroud'),
    // Metal uses the painted albedo for specular and suppresses pore noise even without gloss.
    metal: parseMetalArg(l, color !== null),
  };
}
