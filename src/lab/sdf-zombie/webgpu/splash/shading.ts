// src/lab/sdf-zombie/webgpu/splash/shading.ts
//
// Build the wet blood lighting and dissolve mask used by the crown and droplets.

import * as THREE from 'three/webgpu';
import {
  cameraPosition, clamp, cos, dot, faceDirection, float, max, mix, mx_noise_float,
  normalize, normalWorld, positionWorld, pow, sin, smoothstep, uniform, vec3,
} from 'three/tsl';
import { TAU } from './sampling';

/**
 * Wet blood shading for the strands, sheets, core and droplets.
 *
 * ALPHA. `alpha` is returned separately from `rgb` and is wired to the
 * material's EXPLICIT `opacityNode` (see meshes.ts). Holes come from a
 * 3-octave Perlin field in material (along, around) space, embedded on a
 * circle (`cos/sin` of the wrapped around-coordinate) so it has no seam. The
 * threshold is the per-event dissolve ramp, so holes grow continuously while
 * the per-cell staggers stagger the tearing.
 *
 * SHADING. The diffuse red dominates; specular is small, tinted and broken up
 * by a material-space gloss noise; the fresnel rim is weak. Ambient is kept
 * HIGH and the key is warm-neutral so shadowed blood still reads RED, never
 * black/brown (a standing owner requirement). All noise terms are functions
 * of the surface's own UV, so they move with the surface and never swim in
 * world space.
 */
export interface ImpactSplashLightRig {
  lightDir: ReturnType<typeof uniform>;
  keyColor: ReturnType<typeof uniform>;
  lightCfg: ReturnType<typeof uniform>;
}

/**
 * The shade graph is built with three's TSL nodes. The explicit `any` inputs
 * are deliberate: the public rig type uses `ReturnType<typeof uniform>`, which
 * ERASES the node value type, so a hand-written node annotation here would
 * either fail to expose `.x`/`.y` or collapse an intersection to `never`. The
 * runtime objects are real TSL nodes; the emitter consumes them by value.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
export function buildWetShade(
  rig: ImpactSplashLightRig,
  inputs: {
    uv: any;
    mask: any;
    seed: any;
    tangent: any;
    dissolve: any;
    microAmount: number;
    specScale: number;
  },
) {
  const rigNodes = rig as unknown as {
    lightDir: any; keyColor: any; lightCfg: any;
  };
  const uv = inputs.uv;
  const mask = inputs.mask;
  const seed = inputs.seed.abs();
  const dissolve = inputs.dissolve;

  const u = uv.x;
  const v = uv.y;
  const tau = float(TAU);
  const angC = cos(v.mul(tau));
  const angS = sin(v.mul(tau));
  const seedPhase = seed.mul(53.0);
  // Periodic sample point: (cos 2pi v, sin 2pi v, along) scaled per octave.
  const q = (k: number, o: number) => vec3(
    angC.mul(k).add(o).add(seedPhase),
    angS.mul(k).add(o * 1.7),
    u.mul(k * 0.75).add(o * 0.31),
  );
  const n1 = mx_noise_float(q(2.6, 0.0));
  const n2 = mx_noise_float(q(6.1, 11.0));
  const n3 = mx_noise_float(q(13.5, 23.0));
  const field = clamp(
    float(0.5).add(n1.mul(0.50)).add(n2.mul(0.28)).add(n3.mul(0.14)),
    0.0, 1.0,
  );
  const wet = clamp(mask, 0.0, 1.0);
  const material = field.mul(0.85).add(wet.mul(0.15));
  // Ragged edge + a thinning root, both in material space. The root uses the
  // SAFE smoothstep orientation (edge0 < edge1 is required by WGSL; an
  // inverted form is undefined, not merely reversed).
  const rimNoise = mx_noise_float(q(9.0, 31.0)).mul(0.5).add(0.5);
  const rimBias = smoothstep(0.80, 1.02, u).mul(rimNoise.mul(0.34).add(0.05));
  const rootBias = float(1.0).sub(smoothstep(0.0, 0.12, u)).mul(0.22);
  const cut = dissolve.mul(0.80).add(0.14);
  const alpha = smoothstep(cut.sub(0.07), cut.add(0.07), material.sub(rimBias).sub(rootBias));

  const n = normalWorld.mul(faceDirection);
  const microN = mx_noise_float(q(24.0, 47.0));
  const tan = normalize(inputs.tangent);
  const nP = normalize(n.add(tan.mul(microN.mul(inputs.microAmount * 0.20))));
  const L = normalize(rigNodes.lightDir);
  const V = normalize(cameraPosition.sub(positionWorld));
  const Hv = normalize(L.add(V));
  const glossNoise = mx_noise_float(q(16.0, 59.0)).mul(0.5).add(0.5);
  const gloss = mix(float(34.0), float(96.0), wet).mul(glossNoise.mul(0.35).add(0.85));
  const shine = pow(max(dot(nP, Hv), 0.0), gloss)
    .mul(0.20 * inputs.specScale)
    .mul(wet.mul(0.55).add(0.45))
    .mul(glossNoise.mul(0.5).add(0.75));
  const fres = pow(float(1.0).sub(max(dot(nP, V), 0.0)), float(4.0)).mul(0.04 * inputs.specScale);
  // Saturated wet red. The old 0.34/0.013/0.020 with 0.20 ambient went dull
  // brown on grazing surfaces; brighter base + higher ambient keeps shadowed
  // blood RED (owner requirement), and the tube normals round the shading.
  const baseCol = vec3(0.46, 0.010, 0.016);
  const deepCol = vec3(0.085, 0.002, 0.005);
  const tissue = mix(deepCol, baseCol, wet.mul(0.65).add(0.35));
  const amb = float(0.32);
  const ndl = max(dot(nP, L), 0.0);
  const diffuse = tissue.mul(amb.add(rigNodes.lightCfg.x.mul(ndl))).mul(rigNodes.keyColor);
  const rgb = diffuse.add(rigNodes.keyColor.mul(shine.add(fres)));
  return { rgb, alpha };
}

export function defaultRig(): ImpactSplashLightRig {
  return {
    lightDir: uniform(new THREE.Vector3(4, 10, 6).normalize()),
    keyColor: uniform(new THREE.Color(0xffe8d8)),
    lightCfg: uniform(new THREE.Vector2(1.05, 0.45)),
  };
}
