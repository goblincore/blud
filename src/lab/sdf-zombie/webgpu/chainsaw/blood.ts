// src/lab/sdf-zombie/webgpu/chainsaw/blood.ts
//
// Track how quickly the saw soaks and dries and align the blood texture with the chain.
//
// BLOOD ON THE CHAINSAW (chainsaw milestone 2c): one level, 0 clean to 1 soaked, that the bar and the chain wear
// (materials.ts draws it with the flail's recipe). It SOAKS by the second while the chain is in an open cut and
// DRIES as the flail's does (flail-blood.ts: the same level, the same 120 s). Pure: no three.
import { makeFlailBlood, setBloodLevel, stepBlood, type FlailBlood } from '../flail-blood';

export const SAW_BLOOD = {
  /** Level gained per second in a cut: soaked after about three seconds of grinding. */
  perSec: 0.3,
} as const;

export type SawBlood = FlailBlood;
export const makeSawBlood = makeFlailBlood;

/** `dt` seconds with the chain in an open cut. */
export function soakBlood(b: SawBlood, dt: number): void {
  if (!(dt > 0) || !Number.isFinite(dt)) return;
  b.level = Math.min(1, b.level + SAW_BLOOD.perSec * dt);
}

/** The chain's scroll as its blood mask wants it (game-chainsaw.ts bloodMask): the chain has run `chainU` texture
 *  repeats (links) round a loop `loop` repeats long, and the texture's offset is -chainU, so the link drawn at mesh
 *  u is link floor(u - chainU) of the loop. Returned as the offset to ADD to the cell, wrapped to the loop and kept
 *  positive, in (0, loop]: the mask takes floor and mod, and a negative sum would floor the wrong way. */
export function chainBloodScroll(chainU: number, loop: number): number {
  return loop - (chainU % loop);
}

export { setBloodLevel, stepBlood };
