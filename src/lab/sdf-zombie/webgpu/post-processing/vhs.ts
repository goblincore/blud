// src/lab/sdf-zombie/webgpu/post-processing/vhs.ts
//
// Keep previous tape inputs separate from smear history and apply the active VHS preset.

import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { wgslFn, texture, uv, vec4, uniform } from 'three/tsl';
import type { Fullscreen, Swizzled } from './fullscreen';
import type { PostTargets } from './targets';
import { POST_AA_COPY_WGSL } from './antialias.wgsl';
import { VHS_TERM_RANGES } from './tuning';
import { POST_VHS_WGSL, VHS_PRESETS, type VhsPreset, type VhsTerms } from '../post-vhs';

export function createVhs(screen: Fullscreen, targets: PostTargets) {
  const { quadScene, draw } = screen;
  const { sceneTarget, vhsInA, vhsInB, vhsTarget } = targets;

  // --- VHS state. Every field below is inert while `vhsPreset` is null, and
  // null is the default: the all-off path must not even bind the material. --
  let vhsPreset: VhsPreset | null = null;
  /** The input-history half the next VHS pass READS (the other is written). */
  let vhsRead = vhsInA;
  let vhsWrite = vhsInB;
  /** False while the input history holds a stale/garbage frame -> hasPrev 0. */
  let vhsInputValid = false;
  const uVhsTime = uniform(0);
  /** Demo-recording hold: while set, `uVhsTime` comes from the freeze instant
   *  instead of the wall clock. Default OFF, so ordinary play is untouched. */
  let vhsTimeFrozen = false;
  let vhsFrozenAt = 0;
  const uVhsHasPrev = uniform(0);
  const uVhsIsDisplay = uniform(0);
  // One uniform per VhsTerms key, written by setVhs/setVhsTerm. Initialised to
  // 0 because they are never bound while the preset is null.
  const vhsTermUniforms = {
    intensity: uniform(0),
    blurAmount: uniform(0),
    noiseAmount: uniform(0),
    gradeAmount: uniform(0),
    warpAmount: uniform(0),
    warpFrequency: uniform(0),
    warpSpeed: uniform(0),
    chromaAmount: uniform(0),
    chromaJitter: uniform(0),
    motionThreshold: uniform(0),
    chromaBurstChance: uniform(0),
    chromaBurstStrength: uniform(0),
    chromaBurstRate: uniform(0),
  };
  // The VHS input-history copy. Built from POST_AA_COPY_WGSL (textureLoad, no
  // sampler) and only ever rendered while a preset is active.
  const vhsCopySrcTex = texture(sceneTarget.texture);
  const vhsCopyOut = wgslFn(POST_AA_COPY_WGSL)({
    srcTex: vhsCopySrcTex,
    texCoord: uv(),
  }) as unknown as Swizzled;
  const vhsCopyMat = new MeshBasicNodeMaterial();
  vhsCopyMat.name = 'post:vhs-input';
  vhsCopyMat.colorNode = vec4(vhsCopyOut.xyz as never, 1.0);
  vhsCopyMat.depthWrite = false;
  vhsCopyMat.depthTest = false;
  vhsCopyMat.fog = false;
  const vhsCopyScene = quadScene(vhsCopyMat);

  // The VHS pass itself. `tex` is the CURRENT input (the pair write half just
  // filled by the copy) and `prevTex` the PREVIOUS input — never this pass's
  // own output. The texture node doubles as the `samp` argument: three builds
  // a sampler-typed input from it as `<tex>_sampler`, which exists because the
  // pair is LinearFilter (see targets.ts).
  const vhsCurTex = texture(vhsInA.texture);
  const vhsPrevTex = texture(vhsInA.texture);
  const vhsOut = wgslFn(POST_VHS_WGSL)({
    tex: vhsCurTex,
    samp: vhsCurTex,
    prevTex: vhsPrevTex,
    uv: uv(),
    time: uVhsTime,
    hasPrev: uVhsHasPrev,
    isDisplay: uVhsIsDisplay,
    intensity: vhsTermUniforms.intensity,
    blurAmount: vhsTermUniforms.blurAmount,
    noiseAmount: vhsTermUniforms.noiseAmount,
    gradeAmount: vhsTermUniforms.gradeAmount,
    warpAmount: vhsTermUniforms.warpAmount,
    warpFrequency: vhsTermUniforms.warpFrequency,
    warpSpeed: vhsTermUniforms.warpSpeed,
    chromaAmount: vhsTermUniforms.chromaAmount,
    chromaJitter: vhsTermUniforms.chromaJitter,
    motionThreshold: vhsTermUniforms.motionThreshold,
    chromaBurstChance: vhsTermUniforms.chromaBurstChance,
    chromaBurstStrength: vhsTermUniforms.chromaBurstStrength,
    chromaBurstRate: vhsTermUniforms.chromaBurstRate,
  }) as unknown as Swizzled;
  const vhsMat = new MeshBasicNodeMaterial();
  vhsMat.name = 'post:vhs';
  vhsMat.colorNode = vec4(vhsOut.xyz as never, 1.0);
  vhsMat.depthWrite = false;
  vhsMat.depthTest = false;
  vhsMat.fog = false;
  const vhsScene = quadScene(vhsMat);

  return {
    resetHistory() { vhsInputValid = false; },
    render(src: THREE.RenderTarget, srcIsDisplay: boolean) {
      // Copy the current input into the VHS input history — RAW, so the pair
      // holds exactly the space `src` did. The VHS pass then reads this
      // frame's input as `tex` and the PREVIOUS input as `prevTex`: the
      // motion gate must never see the pass's own output (its previous
      // chroma split would exceed the threshold at every edge and latch on).
      vhsCopySrcTex.value = src.texture;
      draw('post:vhs-input', vhsCopyScene, vhsWrite);
      vhsCurTex.value = vhsWrite.texture;
      vhsPrevTex.value = vhsRead.texture;
      uVhsTime.value = vhsTimeFrozen ? vhsFrozenAt : performance.now() / 1000;
      uVhsHasPrev.value = vhsInputValid ? 1 : 0;
      uVhsIsDisplay.value = srcIsDisplay ? 1 : 0;
      draw('post:vhs', vhsScene, vhsTarget);
      const t = vhsRead;
      vhsRead = vhsWrite;
      vhsWrite = t;
      vhsInputValid = true;
      return vhsTarget;
    },
    setTimeFrozen(on: boolean, atSeconds?: number) {
      vhsTimeFrozen = on;
      if (on) vhsFrozenAt = atSeconds ?? performance.now() / 1000;
    },
    setVhs(preset: VhsPreset | null) {
      vhsPreset = preset;
      // The pair's contents are stale after an off stretch (and after a preset
      // change the look jumps), so the next VHS frame seeds at hasPrev 0.
      vhsInputValid = false;
      if (preset !== null) {
        const terms = VHS_PRESETS[preset];
        for (const k of Object.keys(terms) as (keyof VhsTerms)[]) {
          vhsTermUniforms[k].value = terms[k];
        }
      }
    },
    setVhsTerm(name: keyof VhsTerms, value: number) {
      const [lo, hi] = VHS_TERM_RANGES[name];
      vhsTermUniforms[name].value = Math.max(lo, Math.min(hi, value));
    },
    get vhs() { return vhsPreset; },
    get vhsTerms() {
      const out = {} as VhsTerms;
      for (const k of Object.keys(vhsTermUniforms) as (keyof VhsTerms)[]) {
        out[k] = vhsTermUniforms[k].value;
      }
      return out;
    },
  };
}
