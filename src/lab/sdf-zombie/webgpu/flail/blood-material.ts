// src/lab/sdf-zombie/webgpu/flail/blood-material.ts
//
// Apply blood masks to the haft, ball and links while leaving the gripping hand clean.

import * as THREE from 'three/webgpu';
import {
  clamp, dot, float, instanceIndex, length, materialColor, materialEmissive, materialMetalness,
  materialRoughness, max, mix, mx_noise_float, normalView, normalize, positionGeometry, positionView,
  pow, smoothstep, uniform, varying, vec3,
} from 'three/tsl';
import type { GameContext } from '../game-context';
import type { ViewmodelLights } from '../viewmodel-lights';
import { FLAIL_BLOOD_LOOK } from './tuning';

export function createBloodMaterial(ctx: GameContext, vlights: ViewmodelLights) {
  // ---- BLOOD ON THE FLAIL (spec §14.1 item 7; flail-blood.ts holds the level) ----------------------
  // ONE uniform drives every part. Each part (ball, chain, haft) gets its OWN clone of its lit material,
  // because the GLB's Iron is shared by all three and each weights the blood differently (a mask per
  // part, from the geometry's own coordinates, so the blood sticks to the metal as it swings):
  //   ball  — the spikes: vertex distance from the ball's centre (core ~0.058 m, spike tips 0.105 m);
  //   chain — more toward the ball end (instance index: link 0 is at the eye bolt), plus a per-link hash;
  //   haft  — vertical streaks (noise stretched along the haft), heavier toward the lower haft, plus the
  //           iron cap where the chain drips onto it.
  // Coverage GROWS with the level rather than fading in: a texel is covered once its mask (+ noise)
  // clears a threshold that falls as the level rises, so blood pools on the spikes first and only
  // reaches the core and the upper haft near 1. Covered texels mix the albedo toward a wet dark red,
  // drop the roughness (a sharp specular) and the metalness (blood is a dielectric film over the iron).
  // Material nodes are set ONCE per material (the GLB settles before the blur warm starts), so the
  // shutter layer, which draws these same meshes with these same materials, shows the blood too;
  // only the uniform's value changes per frame (no pipeline rebuild).
  const bloodU = uniform(0);
  /** 1 while the torch (and so the fill) is on, glintDark while it is off (syncFill). */
  const sheenU = uniform(1);
  const bloodRgb = new THREE.Color(FLAIL_BLOOD_LOOK.color);   // linear, from the sRGB hex
  type BloodPart = 'ball' | 'chain' | 'haft';
  const bloodMask = (part: BloodPart) => {
    const p = positionGeometry;
    if (part === 'ball') {
      const spike = smoothstep(FLAIL_BLOOD_LOOK.spikeR0, FLAIL_BLOOD_LOOK.spikeR1, length(p));
      return mix(float(FLAIL_BLOOD_LOOK.ballCore), float(1), spike).add(mx_noise_float(p.mul(90)).mul(0.18));
    }
    if (part === 'chain') {
      const i = varying(float(instanceIndex));
      const toBall = clamp(i.div(FLAIL_BLOOD_LOOK.chainLinks), 0, 1);
      const hash = mx_noise_float(vec3(i.mul(1.618), 0.5, 0.25)).mul(0.5).add(0.5);
      return float(FLAIL_BLOOD_LOOK.chainBase).add(toBall.mul(0.45)).add(hash.mul(0.25)).add(mx_noise_float(p.mul(300)).mul(0.1));
    }
    // HAFT: glTF +Y runs along it — the pommel at −0.14, the grip at 0, the cap and eye bolt at 0.40–0.46.
    const streak = smoothstep(0.3, 0.75, mx_noise_float(vec3(p.x.mul(140), p.y.mul(7), p.z.mul(140))).mul(0.5).add(0.5));
    const lower = float(1).sub(smoothstep(FLAIL_BLOOD_LOOK.haftLowY, FLAIL_BLOOD_LOOK.haftHighY, p.y));
    const cap = smoothstep(0.37, 0.41, p.y).mul(0.35);
    return streak.mul(mix(float(FLAIL_BLOOD_LOOK.haftTop), float(1), lower)).add(cap);
  };
  const bloodParts = new Map<BloodPart, Map<THREE.Material, THREE.Material>>();
  /** Give every mesh under `root` this part's blood-aware clone of its (already lit) material. */
  function bloodify(root: THREE.Object3D, part: BloodPart, hand: THREE.Group | null): void {
    if (ctx.boot.deferredMode) return;
    let cache = bloodParts.get(part);
    if (!cache) bloodParts.set(part, cache = new Map());
    const conv = (m: THREE.Material): THREE.Material => {
      let nm = cache!.get(m);
      if (nm) return nm;
      if (!(m as THREE.NodeMaterial).isNodeMaterial) return m;
      const node = (m as THREE.NodeMaterial).clone() as THREE.MeshStandardNodeMaterial;
      node.lightsNode = vlights.list;
      const mask = bloodMask(part);
      const t = mix(float(FLAIL_BLOOD_LOOK.threshold0), float(FLAIL_BLOOD_LOOK.threshold1), bloodU.sqrt());
      const w = smoothstep(t, t.add(FLAIL_BLOOD_LOOK.edge), mask).mul(smoothstep(0, 0.02, bloodU));
      const tone = mx_noise_float(positionGeometry.mul(60)).mul(0.5).add(0.5);
      const red = vec3(bloodRgb.r, bloodRgb.g, bloodRgb.b).mul(FLAIL_BLOOD_LOOK.albedo);
      const wet = mix(red.mul(FLAIL_BLOOD_LOOK.darkMul), red, tone);
      node.colorNode = mix(materialColor.rgb, wet, w);
      node.roughnessNode = mix(materialRoughness, float(FLAIL_BLOOD_LOOK.roughness), w);
      node.metalnessNode = mix(materialMetalness, float(FLAIL_BLOOD_LOOK.metalness), w);
      const gd = FLAIL_BLOOD_LOOK.glintDir;
      const half = normalize(normalize(positionView.negate()).add(normalize(vec3(gd[0], gd[1], gd[2]))));
      const glint = pow(max(dot(normalView, half), 0), FLAIL_BLOOD_LOOK.glintPow).mul(FLAIL_BLOOD_LOOK.glintGain).mul(w).mul(sheenU);
      node.emissiveNode = materialEmissive.add(vec3(1, 0.85, 0.8).mul(glint));
      node.needsUpdate = true;
      cache!.set(m, node);
      cache!.set(node, node);
      vlights.track(node);
      return node;
    };
    // The goblin hand hangs under the haft: never bloodied (skip its subtree, whichever loaded first).
    const walk = (o: THREE.Object3D): void => {
      if (o === hand) return;
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) mesh.material = Array.isArray(mesh.material) ? mesh.material.map(conv) : conv(mesh.material);
      for (const c of o.children) walk(c);
    };
    walk(root);
  }
  return { bloodify, bloodU, sheenU };
}
