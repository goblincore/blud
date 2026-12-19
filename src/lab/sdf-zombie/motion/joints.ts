// src/lab/sdf-zombie/motion/joints.ts
//
// Index rig joints and derive foot, grip and body dimensions from the authored pose.

import { type GaitJointName, jointNamesForBody } from '../gait';
import type { Vec3 } from '../types';
import { type JawRest, jawRestOf } from '../jaw';
import {
  type RopeLimit, type BraceLimit, type HipCone, type FootPlant, type CorpseBody, collapseRopes,
  collapseBraces, collapseHipCones, collapseFootPlants, collapseBody,
} from '../collapse';
import type { BuildResult } from '../build-body';
import { len, sub, dot, add, scale } from '../vec';

// ---------------------------------------------------------------------------
// The wiring contract: joint names ↔ rig point indices ↔ chain lengths.
// ---------------------------------------------------------------------------

/** Everything the orchestrator needs to know about one body's rig layout,
 *  computed once at bind time. Chain lengths come from the authored rest
 *  pose, so severed/posed bodies never change them. */
export interface MotionJoints {
  /** jointNamesForBody(body) — index i lines up with rig point i. */
  names: readonly GaitJointName[];
  /** The bind-time rest pose — the anchor every target is built from. */
  base: readonly Vec3[];
  /** Joint name → rig point index. */
  index: Record<GaitJointName, number>;
  /** Hip→knee, knee→foot lengths per side. */
  leg: { L: readonly [number, number]; R: readonly [number, number] };
  /** Shoulder→elbow, elbow→hand lengths per side. */
  arm: { L: readonly [number, number]; R: readonly [number, number] };
  /** Chest→neck, neck→head lengths (the aim chain). */
  neck: readonly [number, number];
  /** The jaw's rest geometry (jaw.ts), when the body has a `jaw` bone. */
  jaw?: JawRest;
  /** Authored foot height — the floor-contact plane for plants. */
  groundY: number;
  /** The pelvis base position — rootShift is measured from it. */
  pelvis: Vec3;
  /** One-sided collapse joint limits, constant for the body. */
  ropes: readonly RopeLimit[];
  /** Two-sided corpse-integrity braces (collapse.ts), constant for the body. */
  braces: readonly BraceLimit[];
  /** Corpse hip limits (collapse.ts relaxHipCones), constant for the body. */
  hipCones: readonly HipCone[];
  /** Corpse foot plants (collapse.ts plantFeet), constant for the body. */
  footPlants: readonly FootPlant[];
  /** Corpse self-collision capsules (collapse.ts relaxBodyCollisions), constant for the body; null without limbs. */
  corpseBody: CorpseBody | null;
  /** Per rig point: how much higher than the foot joint it rests on the
   *  floor (m) — its flesh depth over the foot's. A corpse lies ON its torso,
   *  not with every joint at ankle height. */
  floorLift: readonly number[];
}

/**
 * Builds the joint map from a built body and its bind-time rest pose.
 * Returns null when the name/point counts disagree (a wiring bug guard —
 * gait.ts's jointNamesForBody and rig-bind.ts's bindRig dedup the same bones
 * in the same order, so this never fires in practice, but a silent mismatch
 * would scramble the pose rather than crash).
 */
export function makeMotionJoints(
  body: BuildResult, baseRest: readonly Vec3[],
): MotionJoints | null {
  const names = jointNamesForBody(body);
  if (names.length === 0 || names.length !== baseRest.length) return null;
  const index = {} as Record<GaitJointName, number>;
  names.forEach((n, i) => { index[n] = i; });
  // A chain the body does not have measures 0: a LEGLESS floater (teratoma.blob, bloatmaw.blob) has no hip, knee or
  // foot, and used to throw here, so it could not be shown in the lab or spawned at all.
  const d = (a: GaitJointName, b: GaitJointName): number =>
    index[a] === undefined || index[b] === undefined ? 0 : len(sub(baseRest[index[a]]!, baseRest[index[b]]!));
  return {
    names,
    base: baseRest.map(v => [v[0], v[1], v[2]] as Vec3),
    index,
    leg: {
      L: [d('hipL', 'kneeL'), d('kneeL', 'footL')],
      R: [d('hipR', 'kneeR'), d('kneeR', 'footR')],
    },
    arm: {
      L: [d('shoulderL', 'elbowL'), d('elbowL', 'handL')],
      R: [d('shoulderR', 'elbowR'), d('elbowR', 'handR')],
    },
    neck: [d('chest', 'neck'), d('neck', 'head')],
    ...(index.jaw === undefined ? {} : {
      jaw: jawRestOf(baseRest[index.neck!]!, baseRest[index.head!]!, baseRest[index.jaw]!, body.bones.get('jaw')?.jawHinge) }),
    // No feet (a floater): the floor itself, so a dead one falls all the way down.
    groundY: index.footL === undefined || index.footR === undefined ? 0 : Math.min(baseRest[index.footL]![1], baseRest[index.footR]![1]),
    pelvis: [baseRest[index.pelvis!]![0], 0, baseRest[index.pelvis!]![2]],
    ropes: collapseRopes(names, baseRest),
    braces: collapseBraces(names, baseRest),
    hipCones: collapseHipCones(names, baseRest),
    footPlants: collapseFootPlants(names, baseRest),
    corpseBody: collapseBody(names, baseRest, (q, dir) => fleshGirth(body, q, BODY_GIRTH_CAP, dir)),
    floorLift: floorLiftFor(body, baseRest, index.footL ?? index.footR),
  };
}

/** The tallest a joint's flesh may lift it off the floor (m): one big
 *  ellipsoid (a bloated belly) must not prop the corpse up on a point. */
const FLOOR_LIFT_CAP = 0.14;

/**
 * The flesh a joint lies on: the THINNEST-axis half-thickness of the thickest
 * live add prim whose bulk reaches the joint (a torso ellipsoid is flattest
 * front to back, which is how a corpse lies), less the foot joint's own, so
 * the foot keeps resting exactly where it did. Clamped to [0, FLOOR_LIFT_CAP].
 * (Depth of the joint INSIDE the flesh does not work: joints sit at bone ends,
 * at the surface — the zombie's chest joint is 1 cm deep in a 12 cm chest.)
 */
function fleshGirth(body: BuildResult, q: Vec3, cap: number, dir?: Vec3): number {
  let best = 0;
  for (const p of body.prims) {
    if (p.op === 'sub' || p.dead) continue;
    const ab = sub(p.b, p.a), L2 = dot(ab, ab);
    const t = L2 < 1e-12 ? 0 : Math.max(0, Math.min(1, dot(sub(q, p.a), ab) / L2));
    if (len(sub(q, add(p.a, scale(ab, t)))) > p.radius * Math.max(p.scale[0], p.scale[1], p.scale[2])) continue;
    // Along `dir` (bind-space axes): the prim's half-extent that way; without one, its thinnest.
    const r = dir ? p.radius * Math.hypot(dir[0] * p.scale[0], dir[1] * p.scale[1], dir[2] * p.scale[2])
      : p.radius * Math.min(p.scale[0], p.scale[1], p.scale[2]);
    best = Math.max(best, r);
  }
  return Math.min(best, cap);
}

/** A corpse bone's collision radius cap (m): a bloated belly prim must not wedge the arms a foot off the body. */
const BODY_GIRTH_CAP = 0.2;

function floorLiftFor(body: BuildResult, rest: readonly Vec3[], foot: number | undefined): number[] {
  const girth = (q: Vec3): number => fleshGirth(body, q, FLOOR_LIFT_CAP);
  const footGirth = foot === undefined ? 0 : girth(rest[foot]!);
  return rest.map(q => Math.max(0, girth(q) - footGirth));
}
