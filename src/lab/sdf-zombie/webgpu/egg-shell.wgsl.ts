// src/lab/sdf-zombie/webgpu/egg-shell.wgsl.ts
//
// A character's translucent egg shell (egg-shell-look.ts), hand-written WGSL. Drawn on an ellipsoid mesh in the
// character effects pass, after the SDF composite, so what it lays over is the character's own finished flesh: the
// curled mass inside the egg walker's egg shows through it as a dark half-made-out shape.
//
// Per pixel the view ray is taken into the shell's own frame (the bone's rotation undone). The fragment is the front of
// the membrane (the mesh carries the egg's imperfect shape); the back is found on a bounding ellipsoid. Then, front
// to back:
//   the front membrane (a warm film, thicker and redder at grazing angles, veins running along the long axis)
//   -> inside: the milk over the chord, a core light, and the FIGURE (Gaussians copying the flesh inside) that
//      shadows it, so the shape inside is dark against the glow (egg-shell-look.ts EggShellSpec.figure says why)
//   -> a faint back membrane.
// A wet highlight is added on top. Output is premultiplied colour with alpha = 1 - transmittance (the train egg's
// convention, egg.wgsl.ts), so NormalBlending with premultipliedAlpha lays it over the flesh.
//
// Every mesh fragment is ON the front of the egg, so the depth test against the flesh is the membrane's own depth: the flesh cradle's lip in front of the egg's base hides the shell
// there, while the mass inside the egg, being behind the membrane, is covered by it. Includes: eggRay and eggVeins
// from egg.wgsl.ts, and shellRot here. One fn per string (wgslFn takes one).

import type { EggShellSpec } from '../egg-shell-look';

/** Rotate v by the unit quaternion q (x, y, z, w): v + 2w(u x v) + 2(u x (u x v)), vec.ts qRotate's twin. */
export const SHELL_ROT = /* wgsl */ `fn shellRot(q: vec4<f32>, v: vec3<f32>) -> vec3<f32> {
  let t = 2.0 * cross(q.xyz, v);
  return v + q.w * t + cross(q.xyz, t);
}`;

const f = (n: number) => (Number.isInteger(n) ? n.toFixed(1) : String(n));
const v3 = (v: readonly number[]) => `vec3<f32>(${f(v[0]!)}, ${f(v[1]!)}, ${f(v[2]!)})`;

/**
 * The shell's WGSL for one spec: the figure (what is inside) and the core light are baked in as constants, as the
 * train egg bakes its FIGURE (egg.wgsl.ts). Its fn, for a mesh fragment: wpos and nw its world position and normal;
 * c the centre (world); q the shell's rotation (bind to posed, world); semi an ellipsoid bounding the shell (its back); look x film, y milk per metre, z vein strength,
 * w gloss. Includes: eggRay, eggGauss, eggVeins, shellRot.
 */
export function shellShade(spec: Pick<EggShellSpec, 'core' | 'figure' | 'figureStrength'>): string {
  const n = spec.figure.length;
  return /* wgsl */ `fn eggShellShade(wpos: vec3<f32>, nw: vec3<f32>, eye: vec3<f32>, c: vec3<f32>, q: vec4<f32>, semi: vec3<f32>, look: vec4<f32>, tint: vec3<f32>, rim: vec3<f32>, vein: vec3<f32>, glow: vec3<f32>) -> vec4<f32> {
  let qi = vec4<f32>(-q.xyz, q.w);
  let o = shellRot(qi, eye - c);
  let d = normalize(shellRot(qi, wpos - eye));
  // The fragment IS the front membrane: the mesh carries the egg's real, imperfect shape (egg-shell-look.ts
  // shellSurfacePoint). The back of the egg, for the depth of milk, is taken from an ellipsoid that bounds that shape
  // (semi here is already the bound): close enough for how much milk a ray crosses.
  let t0 = length(wpos - eye);
  let r = eggRay(o, d, vec3<f32>(0.0), semi);
  let t1 = select(t0, max(r.y, t0), r.x <= r.y);
  // A fixed key light from above, in WORLD space so it does not turn with the body.
  let keyW = normalize(vec3<f32>(0.35, 0.85, 0.25));
  let dW = normalize(wpos - eye);
  var col = vec3<f32>(0.0);
  var T = 1.0;

  // The front membrane: a warm film, thicker and redder at grazing angles.
  let pf = o + d * t0;
  let nfW = normalize(nw);
  let nf = shellRot(qi, nfW);
  let fresF = pow(1.0 - abs(dot(nf, d)), 2.5);
  let lit = 0.35 + 0.65 * max(dot(nfW, keyW), 0.0);
  let aF = clamp(look.x * (0.45 + 1.6 * fresF), 0.0, 0.92);
  let filmCol = mix(tint, rim, fresF) * lit;
  // Veins run along the egg's length: the train egg's meridians (poles on y) with the long axis z as the pole.
  let uf = pf / semi;
  let aV = look.z * eggVeins(normalize(vec3<f32>(uf.x, uf.z, -uf.y)));
  col = col + T * (filmCol * aF + vein * lit * aV * (1.0 - aF));
  T = T * (1.0 - aF) * (1.0 - aV);

  // Inside: the milk over the chord, the core light, and the figure. The figure parts nearer the eye than the
  // core's closest approach shadow its light; all of it thins the milk's scatter and what shows behind.
  let chord = max(t1 - t0, 0.0);
  let tm = exp(-look.y * chord);
  let gc = eggGauss(o, d, ${v3(spec.core.pos)}, ${v3(spec.core.sc)});
  var bp = array<vec3<f32>, ${n}>(${spec.figure.map(b => v3(b.pos)).join(', ')});
  var bs = array<vec3<f32>, ${n}>(${spec.figure.map(b => v3(b.sc)).join(', ')});
  var tauFront = 0.0;
  var tauAll = 0.0;
  for (var j = 0; j < ${n}; j = j + 1) {
    let g = eggGauss(o, d, bp[j], bs[j]);
    let tj = ${f(spec.figureStrength)} * g.x;
    tauAll = tauAll + tj;
    // How much of this part is between the eye and the core light, blended over 30 cm: a hard switch (the train
    // egg's) cut a straight edge through the shadow wherever a part crossed the core's depth (three-quarter views).
    tauFront = tauFront + tj * clamp(0.5 + (gc.y - g.y) / 0.3, 0.0, 1.0);
  }
  let emit = glow * ${f(spec.core.gain)} * gc.x * exp(-tauFront) * sqrt(tm);
  let scatter = glow * (1.0 - tm) * 0.35 * exp(-tauAll * 0.8);
  col = col + T * (emit + scatter);
  T = T * tm * exp(-tauAll * 0.7);

  // The back membrane, faint.
  let pb = o + d * t1;
  let nb = normalize(pb / (semi * semi));
  let fresB = pow(1.0 - abs(dot(nb, d)), 2.5);
  let aB = clamp(look.x * 0.35 * (0.4 + fresB), 0.0, 0.6);
  col = col + T * mix(tint, rim, fresB) * 0.5 * aB;
  T = T * (1.0 - aB);

  // The wet highlight, added light (it adds no coverage).
  let h = normalize(keyW - dW);
  let nh = max(dot(nfW, h), 0.0);
  col = col + vec3<f32>(1.0, 0.92, 0.86) * look.w * (pow(nh, 70.0) + 0.25 * pow(nh, 12.0));
  return vec4<f32>(col, 1.0 - T);
}`;
}
