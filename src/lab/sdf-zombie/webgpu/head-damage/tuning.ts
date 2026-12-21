// src/lab/sdf-zombie/webgpu/head-damage/tuning.ts
//
// Set melee damage, debris, eye placement and crater depth limits.

import type { Vec3 } from '../../types';
import { FLAIL_HEAD } from '../flail-strike';

/** The leaf's numbers (spec §5, §6, §15). */
export const HEAD_LEAF = {
  /** A hit's lasting dent depth (spec §5). */
  dentDepth: 0.018,
  /** The flesh strip per swing. v1.5b BIGGER BITES (owner: "too gradual"): doubled, so the face comes off in big
   *  chunks — an orbit is bone on hit 2, both eyes pop on hit 3 (v1.4, flail spec §13.2, was R/L 0.20, H 0.28;
   *  head spec §15 had R and L 0.25, H 0.35). */
  strip: { R: 0.4, L: 0.4, H: 0.55 } as Record<'R' | 'L' | 'H', number>,
  /** A head hit's share of the swing's collapse credit (flail-strike.ts FLAIL_HEAD.meterScale, which the flail's own
   *  crater on a head this leaf declines reads too). */
  meterScale: FLAIL_HEAD.meterScale,
  /** The eye's spring-out speed along the reflected blow (spec §6). */
  popSpeed: 2.5,
  /** The eyeballs' iris: the face sheet's glow colour (faceGlowColor, march/body/face.wgsl.ts). */
  iris: [1.9, 0.012, 0.005] as Vec3,
  /** The in-orbit eyeball's centre sits this far inside the orbit's surface point, straight back along the head's
   *  −forward (plan Task 17). With the life-size ball (head-eye ORBIT_EYE_R 0.018) 0.02, not 0.01: the traced point
   *  is up to 1 cm outside the skin (rayEps), so the ball's front sits a few mm proud of the old skin, in the bowl. */
  eyeInset: 0.02,
  /** THE SOCKET PLUG: matte, near black, filling the popped orbit's crater. Its centre is `inset` inside the
   *  orbit's surface point, straight back along the head's −forward (toward the head centre it sat ~2 cm toward
   *  the nose from the painted eye). Centred ON the surface point (the plan's local end 0) it bulged a 2.4 cm
   *  grey-rimmed dome out of the face; at inset 0.024 its top touched the traced point — which is up to 1 cm OUTSIDE
   *  the skin (traceRaySurface's rayEps) — and it still read as a black ball with a lit rim; 0.034 sinks it into the
   *  bowl. blendK 0.0005, not 0.004: in the dangling piece it smooth-unions with the stalk's root, and the 4 mm fillet
   *  shaded as a light grey halo round the stalk, right where the hole should read dark (v2-eye-pop). */
  plug: { r: 0.024, color: [0.03, 0.01, 0.01] as Vec3, inset: 0.034 },
  /** THE CARVE DEEPENS WITH THE WEAR, AND THE SKULL WAITS FOR THE THRESHOLD (spec §15). A region crater's carve
   *  depth below its anchor plane (regionCarve):
   *    - while the region's flesh is at or above its bone threshold (orbits REGION_TUNING.orbitExposed, the rest
   *      skullExposed): shallow + (preBone − shallow)·t, t = (1 − flesh)/(1 − threshold), kept `skullGap` short of
   *      the skull (never under minDepth);
   *    - below it: worldHitToWound's own depth (min(radius, 0.45 × the flesh behind the hit)), raised to
   *      `skullBite` past the skull if that fell short. It never needed raising in the smoke (brow 0.05 ≥ skull
   *      + 0.004; crown 0.055 vs skull 0.02-0.03).
   *  The skull depth is measured per crater over the carve's footprint (hit(): skullDepth, on the head's bone
   *  prims — the field the mesh skeleton is extracted from). MEASURED on the zombie, along each region's ray from
   *  the skin: skull 5 mm under the brow, 6 mm under the orbit, 20 mm under the crown — the forehead is thin.
   *  Uncapped, the first brow crater (r 0.032, carve up to 0.032) turned ~half its 3 cm circle bone-tan on hit 1.
   *  skullGap 6 mm is EMPIRICAL: with 1.5 mm the tan share on brow hit 2 (flesh 0.48) was still 60%, with 6 mm
   *  it is 2% / 38% / 66% on hits 1 / 2 / 3 (skull exposed at 3). Caveat: the fat band (fatColor) is tan too,
   *  and the pixel measure cannot tell the two apart. */
  carve: { shallow: 0.005, preBone: 0.012, skullGap: 0.006, minDepth: 0.002, skullBite: 0.004 },
} as const;
