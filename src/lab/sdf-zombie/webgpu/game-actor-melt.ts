// src/lab/sdf-zombie/webgpu/game-actor-melt.ts
//
// Per-body melt state, seeded variations, hit-driven melt front and posed geometry.

import type { BuildResult } from '../build-body';
import {
  applyMelt, applyMeltOrgans, progressAt, remeltClusters, MELT_TUNING_BODY, type MeltBodyTuning,
  type MeltFrame, type MeltState,
} from '../melt';
import { groupCentroid, meltGroupOf, type BoneGroup } from '../melt-bones';
import type { Wound } from '../damage';
import type { Primitive, Vec3 } from '../types';

/** Melt progress (0..1) up to which a melting body's motion still steps (step()). 0.45: the front has taken the
 *  shins and is into the thighs; from there the body is sinking, not standing. (0.3 at the 2 s melt: 0.6 s.) */
export const MELT_MOTION_UNTIL = 0.3;

/**
 * ONE MELT'S OWN NUMBERS (owner, 2026-11-15: "some random variance to make it more exciting repeated"). Rolled once
 * when it starts, from a seeded rng: how fast it goes, how unevenly it sags and how far it runs, which way the body
 * pours off, when (and now and then whether late) it slumps, and which of the early flesh gobs drop.
 */
export function rollMelt(rng: () => number): { rate: number; tuning: MeltBodyTuning; slumpAt: number; gobs: number[] } {
  const span = (lo: number, hi: number) => lo + (hi - lo) * rng();
  const dir = rng() * Math.PI * 2, lean = span(0, 0.22);
  return {
    rate: span(0.8, 1.25),
    tuning: {
      ...MELT_TUNING_BODY,
      seed: Math.floor(rng() * 1000),
      stagger: MELT_TUNING_BODY.stagger * span(0.6, 1.4),
      stretch: MELT_TUNING_BODY.stretch * span(0.6, 1.5),
      spread: MELT_TUNING_BODY.spread * span(0.8, 1.35),
      lean: [Math.cos(dir) * lean, Math.sin(dir) * lean],
    },
    // Usually part-way; one melt in five it holds on, standing as a skeleton in a column of goo, and drops late.
    slumpAt: rng() < 0.2 ? span(0.6, 0.7) : span(0.34, 0.5),
    gobs: MELT_GOB_AT.filter(() => rng() < 0.65),
  };
}
/** The set pool's afterlife: it creeps `spread` (a share of its spread) further over `sec` seconds, easing out. */
export const MELT_AFTER = { sec: 2.5, spread: 0.3 } as const;
/** Drips: one every `every` of progress, between `from` and `to`. */
export const MELT_DRIP = { from: 0.1, to: 0.85, every: 0.07 } as const;
/** false (the game): a melting body packs no SDF bone rows, and game-main shows its MESH skeleton behind the flesh
 *  as it runs off (the skull, its eyes, the ribs), each group leaving the mesh as it is let go. The reveal is
 *  gradual by construction, which the SDF path's bare fold never was. true keeps the old SDF path. */
export const MELT_SDF_BONES = false;
/** Melt progress from which the skeleton folds bare (shows through the thinning flesh). 0.3: the legs and
 *  forearms are running by then. */
export const MELT_BARE_AT = 0.3;
/** Melt progress at which each early flesh gob drops (opts.onMeltGob). */
export const MELT_GOB_AT: readonly number[] = [0.04, 0.09, 0.14, 0.2, 0.27, 0.35];

/**
 * THE MELT (beginMelt). Non-null from the moment it starts and for the rest of the body's life:
 * the finished puddle is this state at progress 1. `frame` is where the posed body melts (its own
 * axis and floor), `restFrame` the same for the rest body the noise anchor reads. `drawn` is the
 * melted posed body as last uploaded; `set` is true once the progress-1 pool has been uploaded,
 * after which stepMelt does no work at all.
 */
export interface ActorMelt {
  state: MeltState; frame: MeltFrame; restFrame: MeltFrame;
  parts: Map<BoneGroup, Primitive[]>; order: BoneGroup[]; released: Set<BoneGroup>;
  rng: () => number; drawn: BuildResult; set: boolean;
  /** The hit, as a point of the REST body, or null: the melt also spreads from here (hitHeight). */
  hitRest: Vec3 | null;
  /** hitHeight's weight of the hit (0 feet .. 1 head) and the farthest flesh from it (body heights). */
  hitW: number; hitMax: number;
  /** THIS melt's own numbers (rollMelt): the body tuning it melts with, when it slumps, which gobs drop. */
  tuning: MeltBodyTuning; slumpAt: number; gobs: readonly number[];
  /** The skeleton has been let go to slump (slumpAt). */
  slumped: boolean;
  /** Seconds the set pool has gone on creeping (MELT_AFTER). */
  after: number;
  /** The craters the body showed when it began to melt, drawn going down with it until each closes
   *  (melt-wounds.ts); `woundsUp` while any is uploaded. Render only: the ring itself is empty. */
  wounds: readonly Wound[]; woundsUp: boolean;
}

/** The melted posed body and the melted rest body (the noise anchor's), for this progress. Released
 *  bone groups leave the bone rows (they are chunks now); organs melt with the flesh at half rate. */
export function meltBodies(m: ActorMelt, posed: BuildResult, current: BuildResult): { drawn: BuildResult; rest: BuildResult } {
  const rows = (bps: readonly Primitive[], frame: MeltFrame): Primitive[] => bps.flatMap(p => {
    if (p.op === 'organ') return applyMeltOrgans([p], m.state, undefined, m.tuning, frame);
    if (p.op === 'bone') {
      const g = meltGroupOf(p.bone);
      if (m.released.has(g)) return [];
      // A BONE STAYS THIN UNTIL THE FLESH ROUND IT IS GOING. The skeleton folds bare for the whole melt, and at
      // full size the bones that lie close under the skin (the arm bones, the skull under the face) took the
      // surface at once: the body striped and lost its face on the first frame. Thin, they sit inside the flesh
      // and grow out through it as the melt front reaches their group.
      const k = boneShow(m, g);
      return k >= 1 ? [p] : [{ ...p, radius: p.radius * k, ...(p.radiusB !== undefined ? { radiusB: p.radiusB * k } : {}) }];
    }
    return [p];
  });
  // THE POOL CREEPS ON after it has set (MELT_AFTER): a little more spread, easing out.
  const creep = m.after > 0 ? 1 - Math.pow(1 - Math.min(1, m.after / MELT_AFTER.sec), 2) : 0;
  const tuning = creep > 0 ? { ...m.tuning, spread: m.tuning.spread * (1 + MELT_AFTER.spread * creep) } : m.tuning;
  const pp = applyMelt(posed.prims, m.state, tuning, m.frame);
  return {
    // No split: the head split describes the clean pose, and that head is running down the body.
    drawn: { ...posed, prims: pp, clusters: remeltClusters(posed.clusters, pp), bonePrims: rows(posed.bonePrims, m.frame), split: null },
    // THE REST ROWS STAY AS THEY WERE (2026-11-14). They are the surface pattern's anchor (restPoint), and melted
    // along with the body they carried the anchor down through the noise: the pattern swam. Unmelted, a point of
    // flesh keeps its place in the pattern all the way into the pool, and the shader reads each prim's melt off
    // the radius its rest row still has (melt.wgsl.ts). Only the released bone rows leave, to keep the two lists
    // row for row.
    // Each rest row carries its prim's POSED, unmelted radius, not the authored one: the shader divides the two
    // radii to read the melt, and the pose alone changes a radius (a stretched arm, the head's deform), which it
    // took for melt and reddened on the first frame. (The rest radius is otherwise only tested for > 0.)
    rest: {
      ...current,
      prims: current.prims.map((p, i) => (posed.prims[i] && posed.prims[i]!.radius !== p.radius ? { ...p, radius: posed.prims[i]!.radius } : p)),
      bonePrims: current.bonePrims.filter(p => !(p.op === 'bone' && m.released.has(meltGroupOf(p.bone)))),
    },
  };
}

/** The normalised height (0..1) the melt front has to reach for a REST-space point. Never above 1, so the whole
 *  body still finishes by progress 1. */
export function hitHeight(m: ActorMelt, rest: Vec3): number {
  const h = (rest[1] - m.state.floorY) / m.state.span;
  if (!m.hitRest) return h;
  const d = Math.hypot(rest[0] - m.hitRest[0], rest[1] - m.hitRest[1], rest[2] - m.hitRest[2]) / m.state.span;
  // THE MELT STARTS WHERE IT WAS SHOT (owner, 2026-11-15: a head shot still melted feet first, and "doesn't feel
  // as good"). The front's height for a point is a blend of its own height and its distance from the hit
  // (normalised so the farthest flesh is 1), weighted by how high the hit is: a shot at the feet is the plain
  // feet-up melt, a shot at the head runs from the head DOWN, a chest shot opens the chest and goes both ways.
  // (0.15 + 0.85 x: the shot flesh itself starts a beat in. From 0 it was a third gone on the first frames, and a
  // head shot showed a bare skull and ribs by 12%.)
  // The distance is eased (power 0.6) because most of the body's flesh is NEAR a head or chest hit: linear, the
  // whole trunk and both arms went in the first third and the rest of the melt was a bare skeleton.
  return h * (1 - m.hitW) + (0.15 + 0.85 * Math.pow(d / m.hitMax, 0.6)) * m.hitW;
}

/** 0.3..1: how much of its radius a bone of group `g` shows (meltBodies). */
function boneShow(m: ActorMelt, g: BoneGroup): number {
  const ps = m.parts.get(g);
  if (!ps) return 1;
  const u = progressAt(m.state, hitHeight(m, groupCentroid(ps)));
  const x = Math.min(1, u / 0.3);
  return 0.3 + 0.7 * x * x * (3 - 2 * x);
}
