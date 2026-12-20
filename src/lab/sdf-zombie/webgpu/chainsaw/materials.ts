// src/lab/sdf-zombie/webgpu/chainsaw/materials.ts
//
// Build the chain texture and the wet blood masks for the bar, links and fallback model.

import * as THREE from 'three/webgpu';
import {
  clamp, dot, float, floor, materialColor, materialEmissive, materialMetalness, materialRoughness, max, mix, mod,
  mx_noise_float, normalView, normalize, positionGeometry, positionView, pow, smoothstep, uniform, uv, vec3,
} from 'three/tsl';
import { FLAIL_BLOOD_LOOK } from '../game-flail';
import type { ViewmodelLights } from '../viewmodel-lights';
import { chainBloodScroll } from './blood';

/** BLOOD ON THE SAW (blood.ts): the flail's recipe (game-flail.ts FLAIL_BLOOD_LOOK, same colour and glint) with
 *  the saw's masks. The bar wears it from the tip back; the chain link by link, riding the chain. */
export const SAW_BLOOD_LOOK = {
  /** Saw-local z (three space, -z forward) where the bar's blood starts and of its tip, in the GLB's `Guide`
   *  mesh. Measured from chainsaw.glb: the bar plate runs z -0.25 to -0.67, and the engine's body reaches -0.27 over
   *  it, so the blood starts just past the engine's front face (at -0.25 that face took the bar's mask whole). */
  barRootZ: -0.275, barTipZ: -0.67,
  /** The stand-in's bar box, in its own geometry's z. */
  boxRootZ: 0.21, boxTipZ: -0.21,
  /** The mask at the bar's root, what the tip adds, and the streaks' share. */
  barBase: 0.3, barTip: 0.45, barStreak: 0.6,
  /** The chain: every link's floor and what its own roll adds. */
  chainBase: 0.45, chainLink: 0.6,
  /** Spatter back on the engine's front (a mask ceiling: it shows only near a full soak), and the saw-local z it
   *  has faded out by going back (the handles and the rear of the body stay clean). */
  spatter: 0.5, spatterBackZ: -0.17,
  /** The film's roughness, and the share of the indirect light (the room's env map above all) a covered texel keeps.
   *  The saw's own, not the flail's 0.08 and 1: the bar is a flat plate seen at a grazing angle, and a film that
   *  smooth mirrored the env map's lamps over all of it (a white bar, no red). `envKeep` is an occlusion, so it dims
   *  the ambient light on the red as well as the reflection over it: at 0.1 the bar came out the engine paint's own
   *  dark maroon. The bar's face is edge-on to the torch, so nearly all its light IS the env map's: the grey over the
   *  red goes with `envKeep`, the red with `envKeep` x `albedo`, and the pair is tuned together (0.2 and 0.9 put
   *  about RGB 92,70,70 on screen, a maroon near the paint's; 0.12 and 3.0 about 107,55,55, 2026-12-07). Dimming the
   *  env map alone (an `envNode` in place of the `aoNode`) measured the same as the occlusion: not kept. */
  roughness: 0.3, envKeep: 0.12,
  /** The albedo scale on FLAIL_BLOOD_LOOK.color (the flail's is 0.5: under the saw's lights that read brown). Over 1
   *  on purpose: that colour is a dark linear 0.2 red, and 3.0 makes it 0.59, 0.012, 0.015, still an albedo. */
  albedo: 3.0,
} as const;

/** A dark shoe and rivet beneath the bright ground edge. Each tooth keeps its own UVs as it turns. */
export function makeChainTexture(): THREE.DataTexture {
  const W = 64, H = 64, data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = (x + 0.5) / W, h = 1 - (y + 0.5) / H;
    const pin = Math.hypot(u - 0.5, h - 0.14);
    const edge = u > 0.45 + 0.36 * h || h > 0.78;
    const steel = h > 0.31 ? (edge ? 218 : 145) : pin < 0.075 ? 177 : pin < 0.112 ? 40 : 86;
    const v = steel + Math.round(8 * Math.sin(y * 4 + x * 0.27) + 6 * Math.sin(x * 17 + y * 7));
    data.set([v - 6, v, v + 8, 255], (y * W + x) * 4);
  }
  const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

export function createSawMaterials(vlights: ViewmodelLights | null, deferred: boolean, hands: Set<THREE.Object3D>) {
  // ---- BLOOD ON THE SAW (blood.ts holds the level) ---------------------------------------------------------
  // A copy of the flail's recipe (game-flail.ts "BLOOD ON THE FLAIL": bloodMask, bloodify): one uniform, a mask per
  // part from the geometry's own coordinates, coverage that GROWS with the level. The masks are the saw's: the bar
  // from the tip back, streaked along its length; the chain one roll a LINK, the link being the chain texture's cell
  // under the point, so the blood rides round the bar with the links. Material nodes are set once per material.
  const bloodU = uniform(0);
  /** 1 while the torch (and so the fill) is on, FLAIL_BLOOD_LOOK.glintDark while it is off (syncFill). */
  const sheenU = uniform(1);
  /** The chain's scroll in texture repeats, wrapped to the loop, and the loop's length in repeats (set on load). */
  const chainScrollU = uniform(0);
  let chainLoop = 1;
  const chainLoopU = uniform(1);
  const bloodRgb = new THREE.Color(FLAIL_BLOOD_LOOK.color);   // linear, from the sRGB hex
  type SawBloodPart = 'saw' | 'chain' | 'box';
  const bloodMask = (part: SawBloodPart) => {
    const p = positionGeometry;
    if (part === 'chain') {
      // One roll per link, riding the chain: the texture's own cell under this point, wrapped to the loop.
      const cell = mod(floor(uv().x.add(chainScrollU)), chainLoopU);
      const roll = mx_noise_float(vec3(cell.mul(1.618), 0.5, 0.25)).mul(0.5).add(0.5);
      return float(SAW_BLOOD_LOOK.chainBase).add(roll.mul(SAW_BLOOD_LOOK.chainLink));
    }
    const z0 = part === 'saw' ? SAW_BLOOD_LOOK.barRootZ : SAW_BLOOD_LOOK.boxRootZ;
    const z1 = part === 'saw' ? SAW_BLOOD_LOOK.barTipZ : SAW_BLOOD_LOOK.boxTipZ;
    const along = clamp(p.z.sub(z0).div(z1 - z0), 0, 1);          // 0 at the root, 1 at the tip
    const onBar = smoothstep(0, 0.05, along);                     // nothing behind the bar's root
    const streak = mx_noise_float(vec3(p.x.mul(40), p.y.mul(120), p.z.mul(9))).mul(0.5).add(0.5);
    const bar = onBar.mul(float(SAW_BLOOD_LOOK.barBase).add(along.mul(SAW_BLOOD_LOOK.barTip)).add(streak.mul(SAW_BLOOD_LOOK.barStreak)));
    if (part === 'box') return bar;
    const dots = smoothstep(0.55, 0.8, mx_noise_float(p.mul(55)).mul(0.5).add(0.5));
    // Edges low to high (WGSL leaves smoothstep with low > high undefined): 1 at the bar's root, 0 by spatterBackZ.
    const front = float(1).sub(smoothstep(SAW_BLOOD_LOOK.barRootZ, SAW_BLOOD_LOOK.spatterBackZ, p.z));
    return bar.add(float(1).sub(onBar).mul(dots).mul(front).mul(SAW_BLOOD_LOOK.spatter));
  };
  const bloodParts = new Map<SawBloodPart, Map<THREE.Material, THREE.Material>>();
  /** Give every mesh under `root` this part's blood-aware clone of its (already lit) material. A mesh that has one
   *  is skipped (`userData.sawBlood`): the chain hangs under the saw's node and is given its own first. */
  function bloodify(root: THREE.Object3D, part: SawBloodPart): void {
    if (!vlights || deferred) return;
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
      const red = vec3(bloodRgb.r, bloodRgb.g, bloodRgb.b).mul(SAW_BLOOD_LOOK.albedo);
      const wet = mix(red.mul(FLAIL_BLOOD_LOOK.darkMul), red, tone);
      node.colorNode = mix(materialColor.rgb, wet, w);
      node.roughnessNode = mix(materialRoughness, float(SAW_BLOOD_LOOK.roughness), w);
      node.aoNode = mix(float(1), float(SAW_BLOOD_LOOK.envKeep), w);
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
    // The goblin hands hang under the saw's group: never bloodied (skip their subtrees, whichever loaded first).
    const walk = (o: THREE.Object3D): void => {
      if (hands.has(o)) return;
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && !mesh.userData.sawBlood) {
        // Marked only when a material was converted: one conv handed back as it came (not a node material) has no
        // blood, and the mark would say it had.
        const was = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        const now = was.map(conv);
        if (now.some((m, i) => m !== was[i])) {
          mesh.material = Array.isArray(mesh.material) ? now : now[0]!;
          mesh.userData.sawBlood = true;
        }
      }
      for (const c of o.children) walk(c);
    };
    walk(root);
  }
  return {
    bloodify,
    setLoop(repeats: number) { chainLoop = chainLoopU.value = repeats; },
    sync(level: number, scroll: number | null) {
      bloodU.value = level;
      chainScrollU.value = scroll === null ? 0 : chainBloodScroll(scroll, chainLoop);
    },
    syncFill() { sheenU.value = vlights?.syncFill() ? 1 : FLAIL_BLOOD_LOOK.glintDark; },
  };
}
