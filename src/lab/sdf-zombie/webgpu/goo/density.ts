// src/lab/sdf-zombie/webgpu/goo/density.ts
//
// Build the instanced density quads and their weighted depth, gut and stream attributes.

import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { attribute, dot, float, max, positionView, uv, vec4 } from 'three/tsl';
import { GOO_TUNING } from './tuning';

/**
 * Gate + documentation flag for the gut-mask channel assignment (organs r3):
 * the density target's BLUE channel carries gut-weighted density.
 *
 * NOT alpha, which is what this first tried. The density pass writes through
 * a node material's `colorNode`, and three FORCES that alpha to `opacity`
 * (see the density-pass comment below, which said so before this was
 * written). A custom alpha term is silently discarded, so `.a` accumulated a
 * constant 1 per overlapping quad — and `gutFrac = a/r` then came out >= 1
 * almost everywhere, painting every blood pixel with the organ colour. That
 * is what "the blood looks wrong" was.
 *
 * `.b` is genuinely free, and freeing it cost nothing: the pass wrote `fall`
 * into BOTH `.r` and `.b`, and view depth was reconstructed as `.g/.b`.
 * Dividing by `.r` instead is the same number — same value, same precision —
 * so `.b` was redundant, not spare-by-accident.
 *
 * If a future change needs `.b`, move this flag with the assignment and fix
 * the surface pass in the same commit; never let two meanings share a
 * channel silently.
 */
export const GOO_DENSITY_BLUE_IS_GUT_MASK = true;

export function createDensityMesh() {
  // ---------------------------------------------------------------
  // Density pass: one InstancedMesh of unit quads, additively blending a
  // radial falloff. premultipliedAlpha + AdditiveBlending is the One/One
  // blend pair on the WebGPU backend, so the accumulated sum is never
  // modulated by an alpha the node pipeline never lets us set anyway
  // (DiffuseColor.a is forced to opacity, and opacity is 1).
  // ---------------------------------------------------------------
  const fallQ = uv().sub(0.5).mul(2);              // [-1,1]^2 across the quad
  const fall = max(float(0), dot(fallQ, fallQ).oneMinus());  // max(0, 1 - r*r)
  // View depth of the billboarded quad centre, per fragment: the quads face
  // the camera, so this is constant across each instance.
  const viewDepth = positionView.z.negate();
  // Per-instance gut flag (organs r3): 1 on a gut rope's droplets, 0 on
  // blood. Read as a vertex attribute; the fragment stage gets it through a
  // varying, the standard path for geometry attributes in a colorNode.
  const gutMask = attribute<'float'>('gutMask', 'float');
  const densMat = new MeshBasicNodeMaterial();
  // ALPHA IS THE GUT MASK (organs r3). It was a constant 1 and never read —
  // .r is density and .g/.b reconstruct view depth, all consumed — so this is
  // the one free channel. Writing fall * gutMask makes .a accumulate
  // gut-weighted density, and a/r is then the per-pixel gut fraction the
  // surface pass lerps by (gutFrac in GOO_SURFACE_WGSL).
  //
  // Additive blending with premultipliedAlpha blends RGB as ONE,ONE, and the
  // alpha term the same, so carrying a mask in .a cannot perturb the colour
  // channels. The gate for that: the density target must CLEAR its alpha to
  // 0 (three's setClearColor defaults to 1 — pinned in render()).
  // Per-instance density weight (close-up task 4 item 3): 1.0 on every
  // droplet, splatDensityWeight() on floor splats. Multiplies ALL THREE
  // accumulated channels equally, so the g/r depth ratio and the b/r gut
  // ratio are untouched — the same invariant the blur's uniform weights
  // preserve. The attribute rides ALWAYS: ×1.0 is IEEE-exact, so the seam-off
  // state (every entry 1.0) is bit-identical to the pre-attribute shader.
  const fallMask = attribute<'float'>('fallMask', 'float');
  const weightedFall = fall.mul(fallMask);
  densMat.colorNode = vec4(weightedFall, weightedFall.mul(viewDepth), weightedFall.mul(gutMask), 1);
  densMat.blending = THREE.AdditiveBlending;
  densMat.premultipliedAlpha = true;
  densMat.transparent = true;
  densMat.depthWrite = false;
  densMat.depthTest = false;
  densMat.fog = false;

  // PER-STREAM DENSITY MATERIAL (blood-per-stream spike). Same geometry, same
  // falloff, different destination: each instance routes `weightedFall` into
  // the RGB channel of its stream (packed vec4, .w unused — the density pass
  // alpha is forced to opacity). Additive blending then SUMS each stream's
  // droplets into its channel and NOT into its neighbours', which is the whole
  // mechanism: one stream fuses with itself, two streams never share a peak.
  // Never rendered unless setPerStream(true); the shipped frame uses densMat.
  const streamMask = attribute<'vec4'>('streamMask', 'vec4');
  const densStreamMat = new MeshBasicNodeMaterial();
  densStreamMat.colorNode = vec4(
    weightedFall.mul(streamMask.x),
    weightedFall.mul(streamMask.y),
    weightedFall.mul(streamMask.z),
    1,
  );
  densStreamMat.blending = THREE.AdditiveBlending;
  densStreamMat.premultipliedAlpha = true;
  densStreamMat.transparent = true;
  densStreamMat.depthWrite = false;
  densStreamMat.depthTest = false;
  densStreamMat.fog = false;

  const quads = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1, 1), densMat, GOO_TUNING.maxParticles,
  );
  quads.frustumCulled = false;
  // The gut flag's storage (organs r3): one float per instance, written in
  // sync() alongside the instance matrices. InstancedBufferAttribute so the
  // vertex buffer steps per instance, not per vertex.
  const gutAttr = new THREE.InstancedBufferAttribute(
    new Float32Array(GOO_TUNING.maxParticles), 1,
  );
  quads.geometry.setAttribute('gutMask', gutAttr);
  const gutArr = gutAttr.array as Float32Array;
  // The density weight's storage — same shape as the gut flag's.
  const fallAttr = new THREE.InstancedBufferAttribute(
    new Float32Array(GOO_TUNING.maxParticles), 1,
  );
  quads.geometry.setAttribute('fallMask', fallAttr);
  const fallArr = fallAttr.array as Float32Array;
  // The per-stream channel mask (blood-per-stream spike): one packed vec4 per
  // instance, exactly one component 1 (its channel) and the rest 0. Only
  // written while setPerStream is on, so the shipped upload path is untouched.
  const streamAttr = new THREE.InstancedBufferAttribute(
    new Float32Array(GOO_TUNING.maxParticles * 4), 4,
  );
  quads.geometry.setAttribute('streamMask', streamAttr);
  const streamArr = streamAttr.array as Float32Array;
  const gooScene = new THREE.Scene();
  gooScene.add(quads);

  // Mark only the live prefix dirty unless the full-upload comparison is enabled.
  function commit(n: number, perStreamOn: boolean, uploadOptimization: boolean, m: THREE.Matrix4) {
    if (!uploadOptimization) {
      for (let i = n; i < GOO_TUNING.maxParticles; i++) {
        m.makeScale(0, 0, 0);
        quads.setMatrixAt(i, m);
        gutArr[i] = 0;
        fallArr[i] = 1;
      }
      quads.instanceMatrix.clearUpdateRanges();
      gutAttr.clearUpdateRanges();
      fallAttr.clearUpdateRanges();
      quads.instanceMatrix.needsUpdate = true;
      gutAttr.needsUpdate = true;
      fallAttr.needsUpdate = true;
    } else if (n > 0) {
      // sync writes every live slot before increasing count. Slots >= n
      // cannot be drawn, so they need neither clearing nor uploading. The
      // sharp and selected shutter partitions share this mesh; replace the
      // range on EVERY sync, including when several syncs precede a draw.
      quads.instanceMatrix.clearUpdateRanges();
      quads.instanceMatrix.addUpdateRange(0, n * 16);
      gutAttr.clearUpdateRanges();
      gutAttr.addUpdateRange(0, n);
      fallAttr.clearUpdateRanges();
      fallAttr.addUpdateRange(0, n);
      quads.instanceMatrix.needsUpdate = true;
      gutAttr.needsUpdate = true;
      fallAttr.needsUpdate = true;
    }
    // PER-STREAM mask upload (blood-per-stream spike): only while on, and
    // only the live range. Skipped entirely on the shipped path.
    if (perStreamOn && n > 0) {
      streamAttr.clearUpdateRanges();
      streamAttr.addUpdateRange(0, n * 4);
      streamAttr.needsUpdate = true;
    }
    // Draw only the live instances. At 0 the pass still runs (and clears),
    // which the first-clear discipline depends on.
    quads.count = n;
  }

  return { quads, gooScene, densMat, densStreamMat, gutArr, fallArr, streamArr, commit };
}

export type DensityMesh = ReturnType<typeof createDensityMesh>;
