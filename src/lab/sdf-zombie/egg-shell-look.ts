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
  /** How the egg departs from a perfect ellipsoid (shellSurfacePoint). Absent: the plain ellipsoid. */
  shape?: EggShape;
}

/**
 * An egg that is not a perfect elongated orb. Owner (2026-12-05), on the first shell: "the egg shape is a bit too
 * perfect ... I like in the mockup how it is slightly squished a bit". Each term is a fraction of the semi-axes, so
 * 0 is the plain ellipsoid. The kit's frame follows the same surface (assets-source/eggwalker-kit/common.py egg_at
 * is this function's twin: change both).
 */
export interface EggShape {
  /** The rear fatter and the nose thinner: the cross-section scales by 1 - taper * (z / semi z). */
  taper: number;
  /** The underside flattened, as if settled by its weight into the cradle: y below the centre scales by 1 - sag. */
  sag: number;
  /** The top flattened a little: y above the centre scales by 1 - flatTop. */
  flatTop: number;
  /** The nose drooping: y drops by droop * semi y * (z / semi z)^2 over the front half. */
  droop: number;
  /** Lopsided: x shifts by bend * semi x * (z / semi z)^2, so the long axis bows to one side. */
  bend: number;
  /** Slow lumps over the whole membrane: a radial swell of +- lumps. */
  lumps: number;
  /**
   * A blunt nose. Owner (2026-12-05, second look): "the front end should be a little less pointy". The front half's
   * profile becomes a superellipse: the unit direction's radial and axial parts are raised to 1 - blunt, so the
   * cross-section stays wide further forward and rounds off late. 0 is the ellipsoid's nose; 0.3 is clearly blunt.
   */
  blunt: number;
  /** The same for the rear half: the concept's rear is a fat round end, not the ellipsoid's taper to a point. */
  bluntRear: number;
  /**
   * A hump on top. Owner (same look): "the concept has a distinct hump". y rises by hump * semi y, peaking at
   * z / semi z = humpAt with a Gaussian width humpWidth along the long axis, and fading round the sides as the square
   * of the direction's upward part, so the underside and the flanks are untouched.
   */
  hump: number;
  humpAt: number;
  humpWidth: number;
}

/** The lumps' field on the unit sphere: smooth, about -1..1. */
export function shellLumps(u: Vec3): number {
  return 0.6 * Math.sin(3.1 * u[0] + 2.6 * u[2] + 0.7) * Math.sin(2.3 * u[1] + 2.7 * u[2] + 1.9)
    + 0.4 * Math.sin(5.3 * u[2] + 1.7 * u[0] + 2.2 * u[1] + 4.1);
}

/**
 * The unit direction pushed toward a superellipse at each end (EggShape.blunt for the nose, bluntRear for the rear):
 * its radial part r and axial part |z| become r^e and |z|^e, e = 1 - blunt. Both stay in 0..1, and at the equator
 * (z 0, r 1) nothing moves, so the two halves meet with the same tangent.
 */
function bluntDirection(u: Vec3, shape: EggShape): Vec3 {
  const blunt = u[2] > 0 ? shape.blunt : shape.bluntRear;
  if (u[2] === 0 || blunt <= 0) return u;
  const e = 1 - blunt;
  const r = Math.hypot(u[0], u[1]);
  const f = r > 1e-9 ? r ** e / r : 0;
  return [u[0] * f, u[1] * f, Math.sign(u[2]) * Math.abs(u[2]) ** e];
}

/** The shell's surface (shell frame, m) in the unit direction `u` from its centre. The mesh is built from this. */
export function shellSurfacePoint(semi: Vec3, shape: EggShape | undefined, u: Vec3): Vec3 {
  let x = u[0] * semi[0], y = u[1] * semi[1];
  const z = u[2] * semi[2];
  if (!shape) return [x, y, z];
  const b = bluntDirection(u, shape);
  const zn = b[2];
  x = b[0] * semi[0]; y = b[1] * semi[1];
  const k = 1 - shape.taper * zn;
  x *= k; y *= k;
  y *= y < 0 ? 1 - shape.sag : 1 - shape.flatTop;
  y += shape.hump * semi[1] * Math.exp(-(((zn - shape.humpAt) / shape.humpWidth) ** 2)) * Math.max(b[1], 0) ** 2;
  y -= shape.droop * semi[1] * Math.max(zn, 0) ** 2;
  x += shape.bend * semi[0] * zn * zn;
  const s = 1 + shape.lumps * shellLumps(u);
  return [x * s, y * s, zn * semi[2] * s];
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
  // The concept's egg (milky55-s7): heavier at the rear, settled flat underneath, its nose dipping, a little lopsided.
  shape: {
    taper: 0.04, sag: 0.14, flatTop: 0, droop: 0.05, bend: 0.07, lumps: 0.035,
    blunt: 0.22, bluntRear: 0.15, hump: 0.32, humpAt: -0.12, humpWidth: 0.5,
  },
};

/** Where the shell is this frame: the bone's posed head plus the rest offset turned by the bone's rotation. */
export function shellPlacement(spec: EggShellSpec, frame: { pos: Vec3; quat: Quat }): { centre: Vec3; quat: Quat } {
  return { centre: add(frame.pos, qRotate(frame.quat, spec.centre)), quat: frame.quat };
}
