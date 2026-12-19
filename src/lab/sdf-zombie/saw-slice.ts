// src/lab/sdf-zombie/saw-slice.ts
//
// A sustained torso bite releases two complementary half-spaces of the posed body.
// Positions are world-space at release. The cut and support shapes travel in each half's local frame.
import type { Primitive, Vec3 } from './types';
import { add, cross, dot, len, normalize, qRotate, scale, sub } from './vec';
import { chunkExtent, chunkSupportSpheres } from './extent';
import { chunkPoint, squashFactors, type Chunk, type SupportSphere } from './gib-chunks';
import { MAX_CLUSTER_PRIMS, sdPrimitive } from './validate';

export interface SlicePlane { center: Vec3; normal: Vec3; up?: Vec3 }

/** Lengthwise cuts leave a broad, stretched surface from the neck to the pelvis. */
export const isSteepSlice = (unit: Vec3) => Math.abs(unit[1]) < 0.55;
export interface SliceHalf {
  prims: Primitive[];
  origin: Vec3;
  support: SupportSphere[];
  plane: SlicePlane;
  velocity: Vec3;
  spin: Vec3;
}

/** Level is the absolute cosine of the roll about the bar. Looking down at
 * the waist does not turn a crosscut into a lengthwise cut. A steep cut
 * also needs a deliberate stroke through flesh, regardless of hold time. */
export function torsoSliceProgress(depth: number, seconds: number, level: number, travel: number): number {
  const steep = Math.max(0, Math.min(1, (0.94 - level) / 0.62));
  const stroke = level < 0.5 ? travel / 0.14 : 1;
  return Math.max(0, Math.min(1, depth / (0.11 + 0.035 * steep), seconds / (0.6 + steep), stroke));
}

/** Inverse transpose of the chunk's S · R for the normal, including the landing squash. */
export function worldSlice(c: Chunk, plane: SlicePlane): SlicePlane {
  const { sx, sy, sz } = squashFactors(c);
  const n = qRotate(c.quat, plane.normal);
  const result: SlicePlane = { center: chunkPoint(c, plane.center, sx, sy, sz), normal: normalize([n[0] / sx, n[1] / sy, n[2] / sz]) };
  if (plane.up) {
    const u = qRotate(c.quat, plane.up);
    result.up = normalize([u[0] * sx, u[1] * sy, u[2] * sz]);
  }
  return result;
}

export function signedSide(p: Vec3, plane: SlicePlane): number {
  return dot(sub(p, plane.center), plane.normal);
}

// For support, sample the two capsule ends and the cross section where a long bar crosses the plane.
// Clip the end balls to the retained side, so e.g. a severed leg can't prop up the chest.
function supportFor(prims: Primitive[], plane: SlicePlane): SupportSphere[] {
  const support: SupportSphere[] = [];
  for (const p of prims) {
    if (p.op === 'sub') continue;
    const ends = chunkSupportSpheres([p], [0, 0, 0]);
    const a = signedSide(p.a, plane), b = signedSide(p.b, plane);
    if (a * b < 0) ends.push({ c: add(p.a, scale(sub(p.b, p.a), a / (a - b))), r: ends[0]!.r });
    for (const { c, r } of ends) {
      const d = signedSide(c, plane);
      if (d >= r) continue;
      const shift = Math.max(0, (d + r) / 2);
      support.push({ c: sub(c, scale(plane.normal, shift)), r: r - shift });
    }
  }
  return support;
}

const LIMBS = ['armL', 'armR', 'legL', 'legR'] as const;
type LoosePiece = SliceHalf & { limb: typeof LIMBS[number]; side: 1 | -1 };
interface SlicePlan { halves: [SliceHalf, SliceHalf]; loose: LoosePiece[] }

/** Recompute centre of mass and contacts for just the flesh assigned to this piece. */
function piece(prims: Primitive[], plane: SlicePlane, velocity: Vec3, spin: Vec3): SliceHalf | null {
  if (prims.length > MAX_CLUSTER_PRIMS) return null;
  const support = supportFor(prims, plane);
  if (!support.some(s => signedSide(s.c, plane) - s.r < -0.04)) return null;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const { c, r } of support) for (let i = 0; i < 3; i++) {
    lo[i] = Math.min(lo[i]!, c[i]! - r);
    hi[i] = Math.max(hi[i]!, c[i]! + r);
  }
  const origin: Vec3 = [(lo[0]! + hi[0]!) / 2, (lo[1]! + hi[1]!) / 2, (lo[2]! + hi[2]!) / 2];
  return {
    prims, origin, support: support.map(s => ({ c: sub(s.c, origin), r: s.r })),
    plane: { ...plane, center: sub(plane.center, origin) }, velocity, spin,
  };
}

/** A deep drag can reach a second slot as the actor recoils. Only allow
 * re-seating the plane where the teeth are still touching torso flesh. */
export function touchesTorso(prims: readonly Primitive[], point: Vec3): boolean {
  return prims.some(p => p.limb === 'torso' && !p.dead && (!p.op || p.op === 'add') && sdPrimitive(point, p) <= 0.02);
}

export function planSlice(
  prims: readonly Primitive[], point: Vec3, n: Vec3, bar: Vec3, chain: Vec3,
): SlicePlan | null {
  if (![...point, ...n, ...bar, ...chain].every(Number.isFinite) || len(n) < 0.9) return null;
  const normal = normalize(n);
  const live = prims.filter(p => !p.dead && (!p.op || p.op === 'add' || p.op === 'sub'));
  // Project the nearby torso centre onto the blade, so the harness follows the cross-section through its tumble.
  const torso = live.filter(p => p.limb === 'torso' && p.op !== 'sub');
  if (!torso.length) return null;
  const mid = scale(torso.reduce<Vec3>((s, p) => add(s, add(p.a, p.b)), [0, 0, 0]), 0.5 / torso.length);
  const center = sub(mid, scale(normal, dot(sub(mid, point), normal)));
  const loose: LoosePiece[] = [];
  const half = (side: 1 | -1): SliceHalf | null => {
    // The blade takes 12 mm of flesh. The bone and organ cross-sections stay slightly proud.
    const inward = scale(normal, side);
    const plane: SlicePlane = { center: add(center, scale(inward, 0.006)), normal: scale(inward, -1) };
    // A drag can travel beyond the torso before the player releases. Do not bisect
    // a whole actor if the blade now only clips a hand or the top of the skull.
    if (!supportFor(torso, plane).some(s => signedSide(s.c, plane) - s.r < -0.04)) return null;
    let kept = live.filter(p => {
      const r = chunkExtent([{ ...p, b: p.a, bend: undefined }], p.a);
      const pad = 2 * p.blendK + (p.bend ? len(p.bend) : 0);
      return Math.min(signedSide(p.a, plane), signedSide(p.b, plane)) <= r + pad;
    });
    // The limb root (clavicle / upper end of the thigh) must touch this side for its
    // cut end to travel with it. An arm dangling across the waist loses its own forearm.
    for (const limb of LIMBS) {
      const root = live.find(p => p.limb === limb && p.op !== 'sub');
      if (!root || signedSide(root.a, plane) <= root.radius) continue;
      const parts = kept.filter(p => p.limb === limb);
      if (!parts.length) continue;
      const away = normalize(sub(root.a, mid));
      const fragment = piece(parts, plane,
        add(add(scale(away, 1.2), scale(inward, 0.75)), add(scale(bar, 0.5), [0, 0.65, 0])),
        add(scale(bar, limb.endsWith('L') ? 4 : -4), scale(chain, 2.1)));
      if (fragment) {
        loose.push({ ...fragment, limb, side });
        kept = kept.filter(p => p.limb !== limb);
      }
    }
    if (isSteepSlice(normal)) {
      // Let one shoulder give way first. Start the halves slowly enough to pull the
      // muscle taut, then let gravity carry them. Twist both exposed faces into view.
      const up: Vec3 = [0, 1, 0];
      plane.up = normalize(sub(up, scale(normal, normal[1])));
      const leading = dot(cross(bar, inward), up) < 0;
      const velocity = add(add(scale(inward, leading ? 0.74 : 0.51), scale(bar, leading ? 0.64 : 0.29)),
        [0, leading ? -0.23 : 0.18, 0]);
      // A downward-pointed bar must not add its pitch to the outward tilt.
      // Turn around vertical, then let each shoulder slump back at a different rate.
      const tilt = scale(cross(up, inward), leading ? 0.68 : 0.37);
      const twist = scale(up, leading ? 2.08 : -1.32);
      const slump = scale(cross(up, bar), leading ? 1.36 : -0.52);
      return piece(kept, plane, velocity, add(tilt, add(slump, twist)));
    }
    const upper = inward[1] >= 0;
    // Across the belly the bar itself gives us a stable grain axis, even on a perfectly level cut.
    const tangent = sub(bar, scale(normal, dot(normal, bar)));
    plane.up = normalize(len(tangent) > 1e-5 ? tangent : cross(normal, [1, 0, 0]));
    const velocity = add(add(scale(inward, 0.95), scale(bar, upper ? 1.14 : 0.5)),
      add(scale(chain, upper ? 0.64 : -0.38), [0, 0.70, 0]));
    // Roll the cross sections outwards as they separate, clear of the player.
    return piece(kept, plane, velocity, add(scale(chain, side * (upper ? -3.1 : -2.2)), scale(bar, side * 1.35)));
  };
  const a = half(1), b = half(-1);
  return a && b ? { halves: [a, b], loose } : null;
}
