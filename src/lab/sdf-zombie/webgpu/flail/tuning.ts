// src/lab/sdf-zombie/webgpu/flail/tuning.ts
//
// Tune the flail strike, view model and blood material.

import * as THREE from 'three/webgpu';

/** Feel numbers (spec §6, §11, §12.2). The hit-stop, slow tail, camera kick and the rest of the impact
 *  feel moved to flail-impact.ts FLAIL_IMPACT_FEEL (spec §14.1, v1.5a). */
export const FLAIL_FEEL = {
  craterR: 0.09,
  severMul: 1.3,
  /** Per swing: collapse credit (threshold 0.8 → ~12 body hits, spec §13.2; a head hit credits 0.3 of it,
   *  game-head-damage.ts HEAD_LEAF.meterScale — the head model kills), shove (blast() unit-normalises it:
   *  its SIZE reaches the zombie as FLAIL_IMPACT_FEEL.zombie.reactionGain, spec §14.1 item 5). */
  swing: {
    R: { meterCredit: 0.065, shove: 6 },
    L: { meterCredit: 0.065, shove: 6 },
    H: { meterCredit: 0.09, shove: 9 },
  },
} as const;

/** The look: link spacing, rest sway, the hand. (The chain's own numbers —
 *  length, ring offset, the sim — live in flail-swing.ts FLAIL_CHAIN and
 *  flail-chain.ts FLAIL_CHAIN_SIM.) */
export const FLAIL_LOOK = {
  /** Drawn link spacing along the simulated chain, metres. */
  linkPitch: 0.013,
  /** The idle ball target's sway (the sim's light rest hold follows it). */
  swayAmp: 0.012,
  swayHz: 0.9,
  handScale: 1.3,
  /** The arm's IK shoulder, view metres (the gun arms' SHOULDER_R_VIEW is 0.26, −0.30, 0.06). */
  handShoulder: new THREE.Vector3(0.35, -0.47, 0.08),
  /** Primitive haft tip (the GLB's ChainAnchor replaces it), haft-local. */
  primAnchorY: 0.3,
  /** The flail's share of the FLASHLIGHT (the censer's look-pass fix, ported).
   *  The torch hangs ~1 m above the eye with a 1.6 decay: the flail, ~0.5–0.9 m
   *  from it, took several times the light of a zombie two metres out and the
   *  brown haft rendered white (Task 6 look pass, NOTES.md). The flail's own
   *  light list (OWN LIGHT LIST) swaps the torch for a FILL — the same pose, cone
   *  and colour, no distance falloff — at this fraction of the torch's live
   *  intensity, so it still dims and flickers with it. */
  flashFill: 0.018,
} as const;

/** BLOOD ON THE FLAIL, the look (spec §14.1 item 7; the level is flail-blood.ts). Masks are 0..~1.2
 *  (noise included); a texel is covered once its mask clears mix(threshold0, threshold1, √level). */
export const FLAIL_BLOOD_LOOK = {
  /** Wet dark red (sRGB hex; three converts to linear). */
  color: 0x7a0d10,
  /** The albedo scale on `color` (the flail's lights and env map read a plain #7a0d10 as red plastic),
   *  and the darker clotted tone it varies toward (× color × albedo). */
  albedo: 0.5,
  darkMul: 0.3,
  /** Covered: the roughness and metalness it mixes toward (a glossy dielectric film). */
  roughness: 0.08,
  metalness: 0.05,
  /** THE WET GLINT: the flail's lights are a dim fill and the env map gives a dielectric film only 4%, so
   *  the blood read matte. A sharp Blinn-Phong glint from a view-space light where the head torch sits
   *  (above and just left of the eye), added as emission on covered texels: exponent, strength (linear
   *  RGB, warm white) and the share left when the torch is off. */
  glintDir: [-0.35, 0.85, 0.4] as const,
  glintPow: 90,
  glintGain: 0.3,
  glintDark: 0.25,
  /** Coverage threshold at level 0 (above every mask, so level 0 is spotless), at level 1 (so even a full
   *  flail keeps bare patches on the core and upper haft), and the soft edge width. The threshold falls
   *  with √level: the first hits already show on the spikes. */
  threshold0: 1.25,
  threshold1: 0.45,
  edge: 0.3,
  /** BALL: vertex radius from the centre where the spike mask ramps 0 → 1 (core ~0.058 m, tips 0.105). */
  spikeR0: 0.06,
  spikeR1: 0.08,
  /** The core's mask (the spikes' is 1). */
  ballCore: 0.5,
  /** CHAIN: the eye-bolt end's mask; +0.45 toward the ball over this many links; +0.25 per-link hash. */
  chainBase: 0.3,
  chainLinks: 30,
  /** HAFT: the mask falls from the lower haft (full below haftLowY) to haftTop above haftHighY (haft-local y). */
  haftLowY: 0.05,
  haftHighY: 0.4,
  haftTop: 0.35,
} as const;

export const MAX_LINKS = 40;
