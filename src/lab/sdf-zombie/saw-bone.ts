// src/lab/sdf-zombie/saw-bone.ts
//
// Tests the leading teeth of the chainsaw against the struck limb's posed bones.
import type { BuildResult } from './build-body';
import { splitField } from './head-split';
import type { Primitive, Vec3 } from './types';
import { sdPrimitive } from './validate';
import { add, scale, sub } from './vec';

// Sample an 84 mm strip centred at the contact. A tooth overlaps a few mm into
// the kerf so a 30 Hz probe doesn't step over thin ribs or the sternum.
const TOOTH = 0.004;
const PITCH = 0.014;
const PAIRS = 3;

/** World space, unit bar and chain. Only the advancing edge loads the motor.
 * Once it passes through a bone the rest of the slot can run free again.
 * The mesh skeleton shares these posed bone primitives with the SDF path. */
export function sawHitsBone(
  body: BuildResult, targetPrim: number, point: Vec3, bar: Vec3, chain: Vec3, depth: number,
): boolean {
  const target = body.prims[targetPrim];
  if (!target || target.dead || !body.bonePrims?.length || !(depth > 0)) return false;
  if (!body.clusters.some(c => c.id === target.cluster && c.alive)) return false;

  const tip = add(point, scale(bar, depth));
  const distance = (p: Vec3, bone: Primitive) => body.split
    ? splitField(body.split, q => sdPrimitive(q, bone), p)
    : sdPrimitive(p, bone);
  for (const bone of body.bonePrims) {
    if (bone.op !== 'bone' || bone.dead || bone.cluster !== target.cluster) continue;
    const d = distance(tip, bone);
    if (d <= TOOTH) return true;
    // The centre distance bounds how far along the chain we must travel to
    // reach this bone. Most bones therefore take just the one field sample.
    for (let i = PAIRS; i > 0 && d <= i * PITCH + TOOTH; i--) {
      const offset = scale(chain, i * PITCH);
      if (distance(add(tip, offset), bone) <= TOOTH || distance(sub(tip, offset), bone) <= TOOTH) return true;
    }
  }
  return false;
}
