// src/lab/sdf-zombie/blob-parse/arguments.ts
//
// Read numeric, string and vector arguments with source locations for diagnostics.

import { type BlobLine, BlobError } from '../blob-ast';
import { wordCol } from './tokens';

/**
 * `key=value` → value, with a typed error naming the offending line.
 *
 * `BlobError.col` is always a 1-based CHARACTER offset into the source
 * line — never a word index. Keep it that way in both throw sites below;
 * an editor integration (or the author, reading the message) uses `col` to
 * jump to the exact spot, and a word index silently points at the wrong
 * character on any line with a key that isn't the first word.
 */
export function numArg(l: BlobLine, key: string, fallback: number | null = null): number {
  const idx = l.words.findIndex(w => w.startsWith(`${key}=`));
  if (idx === -1) {
    if (fallback !== null) return fallback;
    throw new BlobError(`missing required "${key}="`, l.line, l.indent + 1);
  }
  const hit = l.words[idx]!;
  const v = Number(hit.slice(key.length + 1));
  if (!Number.isFinite(v))
    throw new BlobError(`"${key}=" is not a number`, l.line, wordCol(l, idx));
  return v;
}

export function strArg(l: BlobLine, key: string): string | null {
  const hit = l.words.find(w => w.startsWith(`${key}=`));
  return hit ? hit.slice(key.length + 1) : null;
}

/**
 * Parses a `<key>=(x,y,z)` argument into a validated 3-tuple, or `null` if the
 * part does not carry it. Shared by `offset=` and `tip=`.
 *
 * Arity and finiteness both used to be unchecked: `off.split(',').map
 * (Number)` was cast straight to `[number, number, number]` via `as unknown
 * as`, so `offset=(1,2)` silently produced a 2-element array wearing a
 * 3-tuple's type (`offset[2]` reads `undefined` at runtime despite the type
 * saying `number`), and `offset=(1,x,3)` silently produced a `NaN`
 * component. Both are exactly the kind of silent data loss this file
 * already refuses to allow elsewhere — and here it's worse, because
 * `offset` is consumed positionally by Task 8's emitter, so a short or
 * `NaN`-laced tuple becomes garbage with no error to trace it back to this
 * line. Checking both up front removes the need for the `as unknown as`
 * cast entirely: once length and finiteness are confirmed, `[x, y, z]` is
 * honestly a `[number, number, number]`.
 */
export function parseVec3Arg(
  l: BlobLine, key: string, raw: string | null,
): readonly [number, number, number] | null {
  if (raw === null) return null;
  const idx = l.words.findIndex(w => w.startsWith(`${key}=`));
  const col = wordCol(l, idx);
  const parts = raw.replace(/[()]/g, '').split(',').map(Number);
  if (parts.length !== 3)
    throw new BlobError(`${key} needs exactly 3 components, got ${parts.length}`, l.line, col);
  // Safe to assert: the length check above guarantees indices 0-2 exist.
  const x = parts[0]!, y = parts[1]!, z = parts[2]!;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z))
    throw new BlobError(`${key} has a non-numeric component`, l.line, col);
  return [x, y, z];
}
