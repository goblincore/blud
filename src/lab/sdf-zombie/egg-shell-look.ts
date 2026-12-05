// src/lab/sdf-zombie/egg-shell-look.ts
//
// A TRANSLUCENT EGG SHELL worn by a character: a milky membrane drawn over the character's own SDF flesh, so what is
// inside reads as a dark shape you can half make out. The first wearer is the egg walker (characters/eggwalker.blob):
// the owner's brief, "the egg pod as kinda translucent, like you can kind of make out what's in it but not really ...
// a dark shadow thing inside the sac" (2026-12-04).
//
// WHY NOT A KIT MESH OR SDF PRIMS. An SDF prim is opaque, and a kit mesh cannot be see-through over flesh: the kit
// draws BEFORE the SDF composite, so a transparent kit part either vanishes under the flesh or shows the background
// (kit-overlay.ts, the LOOK table's note on the sunglass lens). So the shell draws in the character effects pass AFTER
// the composite (character-effects.ts), depth-tested against the finished flesh, on an ellipsoid mesh that rides one
// bone. Its shader (webgpu/egg-shell.wgsl.ts) is kin to the Night Train egg's (webgpu/egg.wgsl.ts, which it borrows the
// ray and vein functions from) but is its own look, as the owner asked ("not the same egg per se"): one membrane
// rather than nested shells, no spots, veins running along the long axis, a wet highlight, a warm milk.
//
// Pure: the spec table and the placement maths. The GPU half is webgpu/egg-shell.ts.

import type { Vec3 } from './types';
import { add, qRotate, type Quat } from './vec';

export interface EggShellSpec {
  /** The bone the shell rides (rig-frames.ts BoneFrame3: its head and its bind-to-posed rotation). */
  bone: string;
  /** The egg's centre, from the bone's HEAD in the rest pose, in body axes (x the body's left-right, y up, z forward). */
  centre: Vec3;
  /** Semi-axes in body axes (m): x across, y up, z along. */
  semi: Vec3;
  /** Front membrane opacity face-on, 0..1; grazing it rises towards 1 (fresnel). */
  film: number;
  /** Milk extinction per metre through the egg: how much of what is inside you can make out. */
  milk: number;
  /** Vein strength on the membrane, 0..1. */
  veins: number;
  /** Strength of the wet specular highlight. */
  gloss: number;
  /** Linear RGB: the membrane face-on, at the rim, the veins, and the warm milk lit from within. */
  tint: Vec3;
  rim: Vec3;
  vein: Vec3;
  glow: Vec3;
  /** The light inside the egg: a soft Gaussian (centre and scale in the shell's frame, m) and its strength. */
  core: { pos: Vec3; sc: Vec3; gain: number };
  /**
   * The SHADOW of what is inside: Gaussians (shell frame, m) that block the core light, so the thing inside reads
   * as a dark shape against the glow. WHY A COPY of the flesh inside rather than the flesh itself: the shell draws
   * over the finished image, so the glow it adds lands on the dark flesh and the dark background alike, and the
   * shape inside got no contrast at all (the first look, 2026-12-05). The train egg's figure solved the same
   * problem the same way (egg-look.ts FIGURE). Keep it matched to the flesh it shadows (the wearer's .blob);
   * the flesh is still what shots hit and wound.
   */
  figure: readonly { pos: Vec3; sc: Vec3 }[];
  /** Optical depth per unit of the figure's Gaussian integral: how dark the shape is. */
  figureStrength: number;
}

/**
 * The egg walker's shell. Sized to the stand-in prims it replaced (eggwalker.blob history): about 1.44 m long, 0.70 m
 * tall and 0.72 m wide, its centre half a metre over the pelvis head, sitting down in the flesh cradle.
 */
export const EGGWALKER_SHELL: EggShellSpec = {
  bone: 'pelvis',
  centre: [0, 0.51, 0.01],
  semi: [0.36, 0.35, 0.72],
  film: 0.22,
  milk: 1.2,
  veins: 0.6,
  gloss: 0.9,
  tint: [0.78, 0.58, 0.50],
  rim: [0.62, 0.20, 0.18],
  vein: [0.55, 0.04, 0.05],
  glow: [0.95, 0.52, 0.32],
  // Low and to the rear of the middle, so the curled body hangs between it and most views.
  core: { pos: [0, -0.04, -0.10], sc: [0.30, 0.26, 0.52], gain: 3.0 },
  // The curled mass in eggwalker.blob, taken into the shell's frame (its prims ride the pelvis TAIL, (0, 0.04, 0)
  // from the head, and the shell's centre is (0, 0.51, 0.01) from the head, so a prim at tail offset o sits at
  // o - (0, 0.47, 0.01) here). Scales about 0.8 of each prim's semi-axes, softened.
  figure: [
    { pos: [0, 0.01, -0.03], sc: [0.16, 0.15, 0.20] },   // the hunched body
    { pos: [0, 0.09, -0.13], sc: [0.12, 0.12, 0.12] },   // its back, folded over
    { pos: [0, -0.04, 0.19], sc: [0.09, 0.10, 0.10] },   // the lolling head
    { pos: [0.09, -0.10, 0], sc: [0.05, 0.05, 0.11] },   // the knot of limbs, left
    { pos: [-0.09, -0.10, 0], sc: [0.05, 0.05, 0.11] },  // and right
  ],
  figureStrength: 12,
};

/** Where the shell is this frame: the bone's posed head plus the rest offset turned by the bone's rotation. */
export function shellPlacement(spec: EggShellSpec, frame: { pos: Vec3; quat: Quat }): { centre: Vec3; quat: Quat } {
  return { centre: add(frame.pos, qRotate(frame.quat, spec.centre)), quat: frame.quat };
}
