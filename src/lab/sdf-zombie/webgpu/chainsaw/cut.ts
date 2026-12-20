// src/lab/sdf-zombie/webgpu/chainsaw/cut.ts
//
// Grow a body-local wound segment and measure when a bite can sever a limb.
//
// THE CHAINSAW'S GROWING CUT (spec docs/superpowers/specs/2026-12-06-chainsaw-design.md section 4; milestone 2a).
// Pure. A bite owns ONE open cut on a body. Each tick in contact the bar's contact point (in the BODY's frame, so a
// body that turns under the bar does not smear it) extends the cut along the drag and deepens it; the blade plane
// holds the drag and the bar, and is level while the saw is held still. The drag's direction is LATCHED the first time
// the drag reaches SAW_CUT.minDrag, and the cut only ever grows along it (dragging out and back keeps the long cut).
// Past CUT.maxLen the cut closes and the next opens where it ended, at most SAW_CUT.cutsPerBite a bite; a bar that
// leaves the open cut has STRAYED, and the bite is over. bite.ts stamps and rewrites the wound.
// MILESTONE 3, GOING THROUGH (spec section 5; SAW_THROUGH below): the flesh under the bar is measured on the cut's own
// limb (limbThickness); a cut most of the way through it, on a bite that has lasted, is due (throughDue), and cutAlong
// says where along the limb's prim the blade plane crosses.
import { CUT, type CutCalibre } from '../../cut-wound';
import type { ClusterInfo, Primitive, Vec3 } from '../../types';
import { sdBody } from '../../validate';
import { levelChain, levelNormal } from './contact';

export const SAW_CALIBRE: Omit<CutCalibre, 'depth'> = { kerf: 0.035, lip: 1.1 };

/** `pullStop` (eye to the contact, m) was 0.45, which no bite on a chest reaches: the player's step stops at a body's
 *  box with the contact 0.50 m off, and crowd separation holds a staggered body 0.76 m off (root to root), the contact
 *  0.62 to 0.71 m off. Below those the pull never let go and walked the held body backwards at the pull's pace (the
 *  gate's scenario H: 0.92 m in 0.6 s). 0.75 stops the player short of both (scripts/chainsaw-gate.mjs, H and P). */
/** `startLen` was 0.10: cut-wound.ts stampCut clamps the kerf to CUT_SHADE.kerfPerHalfLen (0.3) x the half-length and
 *  the depth to maxDepthPerHalfLen (1.4) x the half-length, so a 0.10 m slot got a 0.015 m kerf (narrower than the
 *  axe's) and 0.07 m of depth. 0.24 gives the saw's full 0.035 kerf and CUT.maxDepth. `goutSec` was 0.2. */
export const SAW_CUT = {
  depthRate: 0.25, startDepth: 0.02, startLen: 0.24, minDrag: 0.02, cutsPerBite: 3,
  regrowSec: 1 / 30,
  beatSec: 0.1, judderM: 0.012, meterPerSec: 0.5, heavySec: 0.5, heavyGain: 0.5, goutSec: 0.5,
  pull: 0.35, pullStop: 0.75,
} as const;

/** FLESH OFF THE SAW (chainsaw milestone 2c): small torn chunks thrown from the cut while the chain is in it
 *  (game-bleed.ts throwSawFlesh, the meat meshes of game-meat-gib.ts in their own pool). */
export const SAW_FLESH = {
  /** One throw this often (s), the first this soon after the cut opens. */
  everySec: 0.22, firstSec: 0.12,
  /** Chunks per throw. */
  count: 1,
  /** flesh-bits.ts fleshBits `scale`: a radius of 1.2 to 2 cm, drawn 6 to 8 cm across (game-meat-gib meatSize). */
  scale: 0.4,
  /** The most throws one tick may owe (a hitch must not empty the pool in one frame). */
  maxPerTick: 2,
} as const;

/** The flesh clock: `since` seconds since the last throw, stepped by `dt`. `n` throws are due. */
export function fleshDue(since: number, dt: number): { n: number; since: number } {
  if (!(dt > 0) || !Number.isFinite(dt)) return { n: 0, since };
  const t = since + dt;
  const owed = Math.floor(t / SAW_FLESH.everySec);
  if (owed <= 0) return { n: 0, since: t };
  return { n: Math.min(owed, SAW_FLESH.maxPerTick), since: owed > SAW_FLESH.maxPerTick ? 0 : t - owed * SAW_FLESH.everySec };
}

/** One tick's contact, in the body's frame: where the bar meets the flesh and the way the bar points (unit). */
export interface SawSample { point: Vec3; bar: Vec3; normal?: Vec3; steer?: Vec3 }

export interface TorsoStroke {
  /** Unpulled world aim and body-local point at first torso contact. */
  aim: Vec3; point: Vec3; range: number;
  /** Furthest deliberate vertical excursion, never a sum of jitter. */
  travel: number;
}

/** Recoil moves the skin under a still reticle. Walking in changes the pitch
 * even when tracking one spot. A lengthwise stroke needs both hand motion
 * and travel over the torso in the same direction. */
export function torsoDrag(start: TorsoStroke, aim: Vec3, sample: SawSample) {
  const up = levelNormal(sample.bar), side = levelChain(sample.bar);
  const hand = mul(sub(aim, start.aim), start.range);
  const skin = sub(sample.steer ?? sample.point, start.point);
  const rise = dot(hand, levelNormal(start.aim));
  const along = Math.max(0, Math.min(Math.abs(rise), Math.sign(rise) * dot(skin, up)));
  const horizontal = dot(hand, levelChain(start.aim));
  // Preserve lateral strafing, but don't let the body swaying under the teeth
  // turn a deliberate up/down stroke sideways.
  const dx = along >= 0.035 ? horizontal : dot(skin, side);
  const dy = along >= 0.035 ? Math.sign(rise) * along : 0;
  const travel = Math.max(start.travel, Math.abs(horizontal) <= along * 0.6 ? along : 0);
  return { drag: add(mul(side, dx), mul(up, dy)), travel };
}

// The torso may spin underneath the tool during a flinch. Carry the roll
// across the change in bar direction, so the actor cannot turn a level
// swipe into a lengthwise one by turning to face the player.
function carryRoll(v: Vec3, from: Vec3, to: Vec3): Vec3 {
  const side = dot(v, levelChain(from)), up = dot(v, levelNormal(from));
  return add(mul(levelChain(to), side), mul(levelNormal(to), up));
}

export interface SawBite {
  actorId: number;
  /** The open cut's first and latest contact points (body frame). */
  first: Vec3; last: Vec3;
  /** Intended aim at contact depth, before the motor tugs on the shot. */
  steer?: Vec3;
  /** The bar's direction at the latest sample (body frame, unit). */
  bar: Vec3;
  /** Starting blade plane, held until a real drag establishes the cut's own direction. */
  initialNormal?: Vec3;
  /** The open cut's depth (m). */
  depth: number;
  /** Cuts this bite has closed. */
  closed: number;
  /** The drag direction across the bar (body frame, unit): latched the first time the drag across the bar reaches
   *  SAW_CUT.minDrag, and never changed afterwards within this cut. Null until then (the level slot). */
  along: Vec3 | null;
  /** The least and greatest of the contact's projections on `along`, from `first` (m; lo <= 0 <= hi). They never
   *  come back in: the cut's length is hi - lo + SAW_CUT.startLen. */
  lo: number; hi: number;
}

/** The open cut as cut-wound.ts takes it (body frame): the slot's ends, the way it is seen from (along the bar), the
 *  blade plane's normal, and the depth. */
export interface SawSeg { a: Vec3; b: Vec3; view: Vec3; normal: Vec3; depth: number }

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);

/** `v` with the part along the bar removed (pushing in is depth, not length). */
const acrossBar = (v: Vec3, bar: Vec3): Vec3 => sub(v, mul(bar, dot(v, bar)));
/** The drag one cut has room for: CUT.maxLen less the slot it starts as. */
const room = (): number => CUT.maxLen - SAW_CUT.startLen;
const NO_ZERO_SIGN = (v: Vec3): Vec3 => [v[0] + 0, v[1] + 0, v[2] + 0];

/** The blade plane's normal for a latched cut: holds the drag and the bar, on the level normal's side, so dragging
 *  one way and the other give the same normal (the chain's direction is taken from it). A plane that stands
 *  vertical has no such side: its largest component is made positive. */
function planeNormal(along: Vec3, bar: Vec3): Vec3 {
  const level = levelNormal(bar);
  const n = cross(along, bar), nl = norm(n);
  if (nl <= 1e-9) return level;
  const u = mul(n, 1 / nl), side = dot(u, level);
  let flip = side < 0;
  if (Math.abs(side) < 1e-6) {
    const k = Math.abs(u[0]) >= Math.abs(u[1]) && Math.abs(u[0]) >= Math.abs(u[2]) ? 0 : Math.abs(u[1]) >= Math.abs(u[2]) ? 1 : 2;
    flip = u[k]! < 0;
  }
  return NO_ZERO_SIGN(flip ? mul(u, -1) : u);
}

export function openBite(actorId: number, s: SawSample): SawBite {
  return { actorId, first: s.point, last: s.point, steer: s.steer, bar: s.bar, initialNormal: s.normal, depth: SAW_CUT.startDepth, closed: 0, along: null, lo: 0, hi: 0 };
}

/** One tick in contact.
 *  `closed`: the open cut reached CUT.maxLen and the returned bite holds a fresh one starting at this sample (the
 *  caller settles the old wound and stamps the new); it keeps the drag's direction, which is what closed the old one.
 *  The last cut a bite may open does not close: its extent stops growing and it keeps deepening.
 *  `strayed`: the bar has left the open cut: off its line by more than a start length (across both the drag and the
 *  bar), or, on the last cut, more than a start length past either end. The bite is returned unchanged (a strayed
 *  tick does not deepen); the caller ends it, and the next contact opens a new bite where the bar is. */
export function growBite(b: SawBite, s: SawSample, dt: number, rate: number = SAW_CUT.depthRate, sweep?: Vec3): { bite: SawBite; closed: boolean; strayed: boolean } {
  const depth = Math.min(CUT.maxDepth, b.depth + rate * Math.max(0, dt));
  const rel = sub(s.point, b.first);
  let along = b.along && sweep ? carryRoll(b.along, b.bar, s.bar) : b.along;
  if (!along) {
    // Grip load moves the contact point, but only the player's travel can latch
    // a new blade angle. Keep the actual teeth and wound length on the pulled ray.
    const intended = sweep ?? (b.steer && s.steer ? sub(s.steer, b.steer) : rel);
    const d = acrossBar(intended, s.bar), l = norm(d);
    if (l < SAW_CUT.minDrag) {
      const initialNormal = sweep && b.initialNormal ? carryRoll(b.initialNormal, b.bar, s.bar) : b.initialNormal;
      return { bite: { ...b, initialNormal, last: s.point, bar: s.bar, depth }, closed: false, strayed: false };
    }
    along = NO_ZERO_SIGN(mul(d, 1 / l));
  }
  const t = dot(rel, along);
  const off = cross(along, s.bar), offL = norm(off);
  if (offL > 1e-9 && Math.abs(dot(rel, off)) / offL > SAW_CUT.startLen) return { bite: b, closed: false, strayed: true };
  let lo = Math.min(b.lo, t), hi = Math.max(b.hi, t);
  if (hi - lo > room()) {
    if (b.closed < SAW_CUT.cutsPerBite - 1) {
      // A continuous sweep can outgrow the wound record. The new slot is
      // part of the same torso kerf. A newly contacted limb starts shallow.
      const next = openBite(b.actorId, s);
      if (sweep) next.depth = depth;
      return { bite: { ...next, closed: b.closed + 1, along }, closed: true, strayed: false };
    }
    // The bite's last cut: its extent is frozen at its room, grown toward the bar as far as that goes.
    if (t > b.hi) { lo = b.lo; hi = b.lo + room(); } else { hi = b.hi; lo = b.hi - room(); }
    if (t < lo - SAW_CUT.startLen || t > hi + SAW_CUT.startLen) return { bite: b, closed: false, strayed: true };
  }
  return { bite: { ...b, last: s.point, bar: s.bar, depth, along, lo, hi }, closed: false, strayed: false };
}

export function biteSeg(b: SawBite): SawSeg {
  if (!b.along) {
    // Held still: the level plane through the bar; the slot runs across the bar in it, centred on the latest contact.
    const candidate = b.initialNormal && acrossBar(b.initialNormal, b.bar);
    const normal = candidate && norm(candidate) > 1e-9 ? mul(candidate, 1 / norm(candidate)) : levelNormal(b.bar);
    const c = cross(normal, b.bar), cl = norm(c);
    const along: Vec3 = cl > 1e-9 ? mul(c, 1 / cl) : [1, 0, 0];
    const h = mul(along, SAW_CUT.startLen / 2);
    return { a: sub(b.last, h), b: add(b.last, h), view: b.bar, normal, depth: b.depth };
  }
  // From half a start length before the least contact to half past the greatest, on the first contact's line.
  return {
    a: add(b.first, mul(b.along, b.lo - SAW_CUT.startLen / 2)),
    b: add(b.first, mul(b.along, b.hi + SAW_CUT.startLen / 2)),
    view: b.bar, normal: planeNormal(b.along, b.bar), depth: b.depth,
  };
}

/** A limb needs three beats of purchase. Keep the spray build visible for the last ~160 ms. */
export const SAW_THROUGH = {
  frac: 0.85, minSec: 0.28, depthRate: 0.41, lastFrac: 0.55, step: 0.004, skin: 0.02, shell: 0.012, lead: 0.1, maxThick: 0.3,
  push: 2.2, lift: 1.4, sprayGain: 2, judderGain: 1.8,
} as const;

/** The flesh along `dir` (unit) from a point on the skin: marched in from where the field first turns negative until
 *  it turns positive again. The point may sit up to `skin` short of the flesh (a traced hit is on the trace's hit
 *  shell, and the body shakes on every beat), or the bar may skim the skin from there: past `skin` the march goes on
 *  while the field stays within `shell`, up to `lead`. 0 when no flesh starts so, or it ends inside two steps (a
 *  graze); `maxThick` when it never comes out. */
export function fleshThickness(field: (p: Vec3) => number, skin: Vec3, dir: Vec3): number {
  const at = (s: number): Vec3 => [skin[0] + dir[0] * s, skin[1] + dir[1] * s, skin[2] + dir[2] * s];
  const T = SAW_THROUGH;
  let s0 = -1;
  for (let s = 0; s <= T.lead + 1e-9; s += T.step) {
    const f = field(at(s));
    if (f <= 0) { s0 = s; break; }
    if (s >= T.skin && f > T.shell) break;
  }
  if (s0 < 0 || field(at(s0 + T.step * 2)) > 0) return 0;
  for (let s = s0 + T.step * 3; s < s0 + T.maxThick; s += T.step) if (field(at(s)) > 0) return s - s0;
  return T.maxThick;
}

/** fleshThickness on `body` with only the cluster of prim `primIdx` in it, so a forearm held across the chest reads
 *  as a forearm: the flesh under the bar on the limb the cut is on. 0 with no such cluster, or a dead one. A dead or
 *  carved prim of the cluster is not flesh (validate.ts sdBody skips it); the head split is left out. */
export function limbThickness(body: { prims: Primitive[]; clusters: ClusterInfo[] }, primIdx: number, skin: Vec3, dir: Vec3): number {
  const cluster = body.clusters.find(k => primIdx >= k.start && primIdx < k.start + k.count);
  if (!cluster?.alive) return 0;
  const only = { prims: body.prims, clusters: [cluster] };
  return fleshThickness(p => sdBody(p, only), skin, dir);
}

/** The depth a cut on `thick` m of flesh has to reach: most of the way through it, or as deep as a cut gets
 *  (CUT.maxDepth: a thigh met from standing height is 0.25 m along the bar, a neck behind its jaw 0.21 m, and neither
 *  could ever be `frac` cut). */
const throughDepth = (thick: number): number => Math.min(SAW_THROUGH.frac * thick, CUT.maxDepth);

/** The cut goes through: flesh was measured and is a limb's, the bite has lasted, the depth is most of the way. */
export function throughDue(depth: number, thick: number, biteSec: number): boolean {
  return thick > 0 && thick < SAW_THROUGH.maxThick && biteSec >= SAW_THROUGH.minSec && depth >= throughDepth(thick) - 1e-9;
}

/** 0 until the last stretch before through, 1 at through. The way there is the slower of the two things throughDue
 *  waits on: the cut's depth against the flesh, and the bite's age against `minSec`. */
export function nearThrough(depth: number, thick: number, biteSec: number): number {
  if (!(thick > 0) || thick >= SAW_THROUGH.maxThick) return 0;
  return throughBuild(Math.min(depth / throughDepth(thick), biteSec / SAW_THROUGH.minSec), SAW_THROUGH.lastFrac);
}

/** Scale the final portion of a limb or torso bite into the full range of spray and judder. */
export function throughBuild(progress: number, lastFrac = 0.4): number {
  return Math.min(1, Math.max(0, (progress - (1 - lastFrac)) / lastFrac));
}

/** Reserve the maximum reading for an uncuttable target. A bar pointing along a
 * thigh can run the entire length of the thickness probe without leaving flesh. */
export function throughThickness(body: { prims: Primitive[]; clusters: ClusterInfo[] }, primIdx: number, skin: Vec3, dir: Vec3): number {
  const thick = limbThickness(body, primIdx, skin, dir);
  if (!thick) return 0;
  const prim = body.prims[primIdx];
  if (!prim || prim.dead || prim.limb === 'torso') return SAW_THROUGH.maxThick;
  return Math.min(thick, SAW_THROUGH.maxThick - SAW_THROUGH.step);
}

/** The jaw often hides the neck. Cut the neck if the plane intersects its shaft,
 * split the skull for a higher bite. A steep cut uses the contact height. */
export function aboveNeck(prims: readonly Primitive[], skin: Vec3, n: Vec3): boolean {
  const neck = prims.find(p => p.limb === 'head' && p.bone === 'neck' && !p.dead && norm(sub(p.b, p.a)) > 1e-4);
  return !!neck && alongRaw(neck.a, neck.b, skin, n) > 1;
}

/** cutAlong before its clamp. */
function alongRaw(a: Vec3, b: Vec3, point: Vec3, n: Vec3): number {
  const ax = sub(b, a), L = norm(ax);
  const rel = sub(point, a);
  const dn = dot(ax, n) / L;
  return Math.abs(dn) >= 0.35 ? dot(rel, n) / (dn * L) : dot(rel, ax) / (L * L);
}

/** Where along a limb prim (0 at `a`, 1 at `b`) the blade plane through `point` with unit normal `n` crosses its
 *  axis; when the plane runs nearly along the limb, the point's own place along it. Clamped to [0, 1]. */
export function cutAlong(a: Vec3, b: Vec3, point: Vec3, n: Vec3): number {
  if (norm(sub(b, a)) < 1e-6) return 0;
  return Math.min(1, Math.max(0, alongRaw(a, b, point, n)));
}
