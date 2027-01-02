// src/lab/sdf-zombie/webgpu/live-mesh-plan.ts
//
// How a living enemy's mesh follows its body: one turn and shift per primitive, and which primitives may share a point.
import type { Vec3 } from '../types';
import { len, normalize, qFromTo, qMul, qRotate, scale, sub, type Quat } from '../vec';
import { ROW_PRIM_A, ROW_PRIM_B, ROW_PRIM_QUAT, ROW_PRIM_SCALE, ROW_REST_A, ROW_REST_B } from './march/layout';

/** Primitives a body may have and still bend: the size of its table on the GPU. */
export const LIVE_PRIMS = 128;

export interface PrimPose { q: Quat; mid: Vec3 }

const texel = (t: ArrayLike<number>, stride: number, row: number, i: number): Quat => {
  const o = (row * stride + i) * 4;
  return [t[o]!, t[o + 1]!, t[o + 2]!, t[o + 3]!];
};
const xyz = (v: ArrayLike<number>): Vec3 => [v[0]!, v[1]!, v[2]!];

/** Rest-to-posed turn of primitive i, as packed in the atlas band starting at `row0`. A limb carries no turn of its own:
 *  it takes the body's yaw and then swings onto its axis (from the axis alone the roll would be lost). */
export function primPose(texels: ArrayLike<number>, stride: number, row0: number, i: number, yaw: number): PrimPose {
  const at = (row: number) => texel(texels, stride, row0 + row, i);
  const a = xyz(at(ROW_PRIM_A)), b = xyz(at(ROW_PRIM_B)), o = at(ROW_PRIM_QUAT), restA = at(ROW_REST_A), restB = at(ROW_REST_B);
  let q: Quat = Math.abs(1 - o[3]) > 1e-6 && len(xyz(o)) > 1e-6 ? o : [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)];
  const now = sub(b, a), rest = sub(xyz(restB), xyz(restA));
  if (restA[3] > 0 && len(now) > 1e-6 && len(rest) > 1e-6) q = qMul(qFromTo(normalize(qRotate(q, normalize(rest))), normalize(now)), q);
  return { q, mid: scale([a[0] + b[0], a[1] + b[1], a[2] + b[2]], 0.5) };
}

/** Writes [turn, shift] per primitive into `out` at `o`: a point of the bind pose goes to turn * point + shift. */
export function writeMoves(out: Float32Array, o: number, bind: readonly PrimPose[], pose: (i: number) => PrimPose): void {
  bind.forEach((from, i) => {
    const to = pose(i), q = qMul(to.q, [-from.q[0], -from.q[1], -from.q[2], from.q[3]]), m = qRotate(q, from.mid);
    out.set(q, o + i * 8);
    out.set([to.mid[0] - m[0], to.mid[1] - m[1], to.mid[2] - m[2], 0], o + i * 8 + 4);
  });
}

/** Metres from the camera within which a living body is marched, not meshed: a mesh's cells are too coarse for these. */
export const MARCH_WITHIN = { wounded: 2.4, sawn: 4, sawOut: 3.2 };
/** Metres farther a marched body must go before it is a mesh again, so one at the limit does not flicker. */
export const MARCH_SLACK = 0.6;

/** Whether a living body needs its true shape. `cutting`: a saw is in it. `sawOut`: the player holds one, so the next
 *  touch cuts, and the change of shape should come before it. */
export function wantsMarch(b: { distance: number; wounds: number; sawn: boolean; cutting: boolean; sawOut: boolean; marched: boolean;
  /** On a wall or a ceiling (RigState.tilt): a mesh is posed by its yaw alone. */
  tilted?: boolean }): boolean {
  if (b.tilted) return true;
  if (b.cutting) return true;
  const within = Math.max(b.wounds > 0 ? MARCH_WITHIN.wounded : 0, b.sawn ? MARCH_WITHIN.sawn : 0, b.sawOut ? MARCH_WITHIN.sawOut : 0);
  return within > 0 && b.distance < within + (b.marched ? MARCH_SLACK : 0);
}

/** How far from straight down a limb is held at least, radians. */
const ARM_OUT = 1.05, LEG_OUT = 0.35;
/** The authored joints with every arm and leg held out sideways, clear of the body and of each other: a mesh made in any
 *  other pose keeps two parts joined that happened to touch. The body faces +z and
 *  may stand anywhere; joint 0 is its middle. */
export function openPose(names: readonly string[], rest: readonly Vec3[]): Vec3[] {
  const out = rest.map(p => [...p] as Vec3);
  names.forEach((name, i) => {
    const arm = /^(elbow|hand|wrist)/i.test(name), leg = /^(knee|foot|ankle|toe)/i.test(name), side = /[LR]$/.exec(name)?.[0];
    if ((!arm && !leg) || !side) return;
    const find = (what: string) => rest[names.indexOf(what + side)];
    const top = find(arm ? 'shoulder' : 'hip'), end = find(arm ? 'hand' : 'foot') ?? find(arm ? 'elbow' : 'knee');
    if (!top || !end) return;
    const out1 = Math.sign(top[0] - rest[0]![0]) || 1, now = Math.atan2((end[0] - top[0]) * out1, top[1] - end[1]);
    const turn = Math.max(0, (arm ? ARM_OUT : LEG_OUT) - now) * out1, c = Math.cos(turn), s = Math.sin(turn);
    const x = rest[i]![0] - top[0], y = rest[i]![1] - top[1];
    out[i] = [top[0] + c * x - s * y, top[1] + s * x + c * y, rest[i]![2]];
  });
  return out;
}

/** A number that changes when the body's own shape does (a head that bulges and settles after a shot, a wound that grows)
 *  and not when it only moves: sizes of the primitives to 2%, sizes and kinds of the wounds. */
export function shapeOf(texels: ArrayLike<number>, stride: number, row0: number, prims: number, wounds: { maxWounds: number; woundRow: number; metaRow: number; capRow: number }): number {
  let h = 2166136261;
  const add = (v: number) => { h = Math.imul(h ^ Math.round(v), 16777619); };
  const at = (row: number, i: number) => (row * stride + i) * 4;
  for (let i = 0; i < prims; i++) {
    add(texels[at(row0 + ROW_PRIM_A, i) + 3]! * 500);
    for (let k = 0; k < 3; k++) add(texels[at(row0 + ROW_PRIM_SCALE, i) + k]! * 50);
  }
  for (let i = 0; i < wounds.maxWounds; i++) {
    const m = at(wounds.metaRow, i), radius = texels[at(wounds.woundRow, i) + 3]!;
    if (!radius) break; // past the wounds this body has ever had
    add(radius * 500);
    add(texels[at(wounds.capRow, i) + 3]! * 500);
    for (const k of [0, 2, 3]) add(texels[m + k]! * 50);
  }
  return h >>> 0;
}

interface Part { bone: string; cluster: string | number }
const TORSO = /spine|pelvis|chest|neck|clav|torso|hip/i, LIMB_TOP = /upperArm|clavicle|thigh/i, HEAD = /skull|head/i;
/** May one point follow both? Two legs side by side must not pull on each other. */
export function mayShare(a: Part, b: Part): boolean {
  if (a.cluster === b.cluster) return true;
  const ta = TORSO.test(a.bone), tb = TORSO.test(b.bone);
  return (ta && tb) || (ta && (LIMB_TOP.test(b.bone) || HEAD.test(b.bone))) || (tb && (LIMB_TOP.test(a.bone) || HEAD.test(a.bone)));
}

/** Vec4s of each primitive in the binding table. */
export const BIND_ROWS = 5;
/** What the binding needs of each primitive: ends and radii, scale (w = 0 not flesh, else 1 + its body part), turn, and the 128-bit mask of
 *  primitives it may share a point with. `radiusB` negative = no taper, as packed. */
export function writeBindTable(out: Float32Array, texels: ArrayLike<number>, stride: number, row0: number, shapeRow: number, parts: readonly Part[]): void {
  const bits = new Uint32Array(out.buffer, out.byteOffset, out.length);
  const clusters = [...new Set(parts.map(p => p.cluster))];
  parts.forEach((p, i) => {
    const at = (row: number) => texel(texels, stride, row0 + row, i), o = i * BIND_ROWS * 4;
    const a = at(ROW_PRIM_A), b = at(ROW_PRIM_B), s = at(ROW_PRIM_SCALE), taper = at(shapeRow)[0];
    out.set(a, o);
    out.set([b[0], b[1], b[2], taper < 0 ? a[3] : taper], o + 4);
    out.set([s[0], s[1], s[2], s[3] < 0.5 ? 1 + clusters.indexOf(p.cluster) : 0], o + 8);
    out.set(at(ROW_PRIM_QUAT), o + 12);
    bits.fill(0, o + 16, o + 20);
    parts.forEach((other, j) => { if (mayShare(p, other)) bits[o + 16 + (j >> 5)]! |= 1 << (j & 31); });
  });
}
