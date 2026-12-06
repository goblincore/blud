// src/lab/sdf-zombie/webgpu/saw-cut.ts
//
// THE CHAINSAW'S GROWING CUT (spec docs/superpowers/specs/2026-12-06-chainsaw-design.md section 4; milestone 2a).
// Pure. A bite owns ONE open cut on a body. Each tick in contact the bar's contact point (in the BODY's frame, so a
// body that turns under the bar does not smear it) extends the cut along the drag and deepens it; the blade plane
// holds the drag and the bar, and is level while the saw is held still. Past CUT.maxLen the cut closes and the next
// opens where it ended, at most SAW_CUT.cutsPerBite a bite. game-chainsaw.ts stamps and rewrites the wound.
import { CUT, type CutCalibre } from '../cut-wound';
import type { Vec3 } from '../types';
import { levelNormal } from './saw-contact';

export const SAW_CALIBRE: Omit<CutCalibre, 'depth'> = { kerf: 0.035, lip: 1.1 };

/** `pullStop` (eye to the contact, m) was 0.45, which no bite on a chest reaches: the player's step stops at a body's
 *  box with the contact 0.50 m off, and crowd separation holds a staggered body 0.76 m off (root to root), the contact
 *  0.62 to 0.71 m off. Below those the pull never let go and walked the held body backwards at the pull's pace (the
 *  gate's scenario H: 0.92 m in 0.6 s). 0.75 stops the player short of both (scripts/chainsaw-gate.mjs, H and P). */
export const SAW_CUT = {
  depthRate: 0.25, startDepth: 0.02, startLen: 0.10, minDrag: 0.02, cutsPerBite: 3,
  regrowSec: 1 / 30,
  beatSec: 0.1, judderM: 0.012, meterPerSec: 0.5, heavySec: 0.5, heavyGain: 0.5, goutSec: 0.2,
  pull: 0.35, pullStop: 0.75,
} as const;

/** One tick's contact, in the body's frame: where the bar meets the flesh and the way the bar points (unit). */
export interface SawSample { point: Vec3; bar: Vec3 }

export interface SawBite {
  actorId: number;
  /** The open cut's first and latest contact points (body frame). */
  first: Vec3; last: Vec3;
  /** The bar's direction at the latest sample (body frame, unit). */
  bar: Vec3;
  /** The open cut's depth (m). */
  depth: number;
  /** Cuts this bite has closed. */
  closed: number;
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

/** The drag across the bar: first → last with the part along the bar removed (pushing in is depth, not length). */
function drag(b: SawBite): Vec3 {
  const d = sub(b.last, b.first);
  return sub(d, mul(b.bar, dot(d, b.bar)));
}

export function openBite(actorId: number, s: SawSample): SawBite {
  return { actorId, first: s.point, last: s.point, bar: s.bar, depth: SAW_CUT.startDepth, closed: 0 };
}

/** One tick in contact. `closed`: the open cut reached CUT.maxLen and the returned bite holds a fresh one starting
 *  at this sample (the caller settles the old wound and stamps the new). The last cut a bite may open does not close:
 *  it stops lengthening and keeps deepening. */
export function growBite(b: SawBite, s: SawSample, dt: number): { bite: SawBite; closed: boolean } {
  const next: SawBite = { ...b, last: s.point, bar: s.bar, depth: Math.min(CUT.maxDepth, b.depth + SAW_CUT.depthRate * Math.max(0, dt)) };
  const d = drag(next), l = norm(d), room = CUT.maxLen - SAW_CUT.startLen;
  if (l <= room) return { bite: next, closed: false };
  if (b.closed >= SAW_CUT.cutsPerBite - 1) {
    // The bite's last cut: held at full length along the drag, on the first contact's line.
    return { bite: { ...next, last: add(b.first, mul(d, room / l)) }, closed: false };
  }
  return { bite: { ...openBite(b.actorId, s), closed: b.closed + 1 }, closed: true };
}

export function biteSeg(b: SawBite): SawSeg {
  const d = drag(b), l = norm(d);
  if (l < SAW_CUT.minDrag) {
    // Held still: the level plane through the bar; the slot runs across the bar in it, centred on the latest contact.
    const normal = levelNormal(b.bar);
    const c = cross(normal, b.bar), cl = norm(c);
    const along: Vec3 = cl > 1e-9 ? mul(c, 1 / cl) : [1, 0, 0];
    const h = mul(along, SAW_CUT.startLen / 2);
    return { a: sub(b.last, h), b: add(b.last, h), view: b.bar, normal, depth: b.depth };
  }
  const along = mul(d, 1 / l);
  const n = cross(along, b.bar), nl = norm(n);
  const normal: Vec3 = nl > 1e-9 ? mul(n, 1 / nl) : levelNormal(b.bar);
  // From half a start length before the first contact to half past the drag's end, on the first contact's line.
  const total = Math.min(CUT.maxLen, l + SAW_CUT.startLen);
  const a = sub(b.first, mul(along, SAW_CUT.startLen / 2));
  return { a, b: add(a, mul(along, total)), view: b.bar, normal, depth: b.depth };
}
