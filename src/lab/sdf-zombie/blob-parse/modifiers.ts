// src/lab/sdf-zombie/blob-parse/modifiers.ts
//
// Read limb selection, side, life state and warp frequency for a body or bone part.

import { type BlobLine, BlobError } from '../blob-ast';
import { numArg, strArg, parseVec3Arg } from './arguments';
import { wordCol } from './tokens';

const LIMBS = ['head', 'torso', 'arm', 'leg'] as const;
type LimbName = (typeof LIMBS)[number];

/**
 * Validates the limb word at `rest[0]` (i.e. `l.words[1]`) for a `blob`/
 * `bar` part line — `blob torso on spine ...` / `bar leg on thigh ...`.
 * `carve` has no limb word (see `parsePart`) and never calls this.
 *
 * This used to be a bare `rest[0] as BlobPart['limb']` cast in the caller —
 * a lie, since nothing checked the value was actually one of the four limb
 * names. That let a typo (`torzo`) or an outright missing limb word (which
 * shifts `rest[0]` to whatever comes next, typically `"on"`) through
 * silently, producing a `BlobPart` whose `limb` field doesn't match its own
 * type. See also `dirArg` in skeleton.ts.
 *
 * `word` is typed `string`, not `string | undefined`: unlike `dir=`, the
 * limb word's position is pinned (it's always `l.words[1]`), and by the
 * time the caller reaches this, it has already confirmed `on <bone>` is
 * present later in the line — which means `l.words` has at least 3
 * entries, so index 1 always exists. A parameter typed `string |
 * undefined` here would document a case that cannot happen at the one call
 * site there is; see the `!` at that call site for where the guarantee is
 * actually established.
 */
export function limbArg(l: BlobLine, word: string): LimbName {
  if (!LIMBS.includes(word as LimbName))
    throw new BlobError(`limb must be one of ${LIMBS.join('|')}, got "${word}"`, l.line, wordCol(l, 1));
  return word as LimbName;
}

/**
 * `side=l|r` — optional single-sided marker on `blob`/`bar`/`groove`/`shell`
 * body lines. Null when absent. Throws when present but not exactly `l` or
 * `r`, or when combined with `mirror`/`both`: those already place both sides,
 * and a line asking for both a pair AND one side is a contradiction, not a
 * default to guess.
 */
export function parseSideArg(l: BlobLine): 'l' | 'r' | null {
  const raw = strArg(l, 'side');
  if (raw === null) return null;
  if (raw !== 'l' && raw !== 'r')
    throw new BlobError(`side= must be l or r, got "${raw}"`, l.line, l.indent + 1);
  if (l.words.includes('mirror') || l.words.includes('both'))
    throw new BlobError(`side=${raw} and mirror/both both decide sides — pick one`, l.line, l.indent + 1);
  return raw;
}

/** `when=alive|dead` -> the value; absent -> null; anything else is an error. */
export function parseWhenArg(l: BlobLine): 'alive' | 'dead' | null {
  const v = strArg(l, 'when');
  if (v === null) return null;
  if (v === 'alive' || v === 'dead') return v;
  throw new BlobError(`when= takes alive or dead, got "${v}"`, l.line, l.indent + 1);
}

/**
 * `warpFreq=` accepts a scalar or a `(fx,fy,fz)` triple, and a scalar means
 * the isotropic triple. Both spellings exist because the two cases are
 * genuinely different jobs: a scalar is "roughen this evenly", which is what
 * an author reaches for first, and the triple is how a PLEAT is specified —
 * zero the axis the folds should run along. Forcing the triple on the easy
 * case would make every rough surface read as a deliberate anisotropy
 * decision; offering only the scalar would make pleats impossible, which is
 * what the first draft of this did.
 */
export function parseWarpFreq(l: BlobLine): readonly [number, number, number] | null {
  const raw = strArg(l, 'warpFreq');
  if (raw === null) return null;
  if (!raw.includes(',')) {
    const n = numArg(l, 'warpFreq', 0);
    return [n, n, n];
  }
  return parseVec3Arg(l, 'warpFreq', raw);
}
