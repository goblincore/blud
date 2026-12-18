// src/lab/sdf-zombie/webgpu/march/compute-flag.ts
//
// COMPILE-TIME switch for the COMPUTE MARCH (2026-11-10; docs/dev-notes/2026-11-10-compute-march-spike/NOTES.md).
//
// ON BY DEFAULT since 2026-11-10 (owner's call, after a playtest on doom-map28: a close mob at about 70 ms a frame
// read 50 to 60). `?marchcompute=0` is off: the fragment march, its shader text byte for byte. Any other value, or
// no parameter, is on.
//
// On, a quad-dispatch crowd type marches its bodies in a compute pass, 8 x 8 invocations a
// workgroup, into a storage texture, and its quad then only copies that texture into the march target (colour, and
// the hit depth through the depth test). The field code is the fragment march's own text: the one difference is
// that a `discard` becomes a flag the kernel reads. Replayed captures measured the pass 24 to 55 % faster this way
// (the note above); nothing was measured in the game before this flag existed.
//
// Off, no node of the compute path is created: every wgslFn consumes a global three node id, and
// those ids name the buffers of every program built later, so the shipped shader text stays byte-identical.
import { NORMAL_LOOSE } from './normal-loose-flag';
import { NG_WOUND_COMPLETE, NG_WOUND_DIFF, NG_WOUND_RIM } from './normal-wound-flag';
import { LIVE_WOUNDED_LEAN, WOUNDED_LEAN } from './wound-work.wgsl';
import { TILE_REF } from './tile-ref-flag';
import { SHADE_BOUND } from './shade-bound-flag';
import { instrumentSampling, SAMPLING_PROBE } from './sampling-probe.wgsl';

export const MARCH_COMPUTE: boolean = (() => {
  try {
    const search = (globalThis as { location?: { search?: string } }).location?.search ?? '';
    return new URLSearchParams(search).get('marchcompute') !== '0';
  } catch {
    return true;
  }
})();

/** Invocations a side of a workgroup. 8 x 8 was the fastest block measured; 4 x 4 was slower than the fragment pass. */
export const MARCH_COMPUTE_BLOCK = 8;

/** The fragment march's entry text with every discard turned into a flag: a compute stage has no discard. Each one
 *  is written `discard; return <zero>;`, so the return stays and the caller reads the flag (readMarchDiscard). */
export function marchBodyForCompute(entry: string): string {
  const from = 'discard; return vec4<f32>(0.0, 0.0, 0.0, 0.0);';
  const n = entry.split(from).length - 1;
  if (n < 1) throw new Error('march compute: the march entry holds no discard-and-return');
  const out = entry.split(from).join('gCmpDiscard = 1.0; return vec4<f32>(0.0, 0.0, 0.0, 0.0);');
  if (/\bdiscard\s*;/.test(out.replace(/\/\/[^\n]*/g, ''))) throw new Error('march compute: a discard without its return is left in the march entry');
  return SAMPLING_PROBE ? instrumentSampling(out) : out;
}

/** The flag's declaration and its read. `dep` is the march result: taking it orders the read after the march. */
export const MARCH_DISCARD_READ = /* wgsl */ `
fn readMarchDiscard(dep: vec4<f32>) -> f32 {
  return gCmpDiscard;
}
var<private> gCmpDiscard: f32 = 0.0;
`;

// Split only the ordinary forward compute entry. The sampling probe and
// optional post-hit bound each carry additional private state across hits.
const splitMode = new URLSearchParams(globalThis.location?.search).get('splitmarch');
const gameDefault = LIVE_WOUNDED_LEAN && splitMode === null;
export const SPLIT_MARCH = MARCH_COMPUTE && TILE_REF && WOUNDED_LEAN && !SAMPLING_PROBE && !SHADE_BOUND &&
  (gameDefault || splitMode === 'scan') && NORMAL_LOOSE && NG_WOUND_COMPLETE && !NG_WOUND_RIM && !NG_WOUND_DIFF;
