// src/lab/sdf-zombie/webgpu/saw-blood.ts
//
// BLOOD ON THE CHAINSAW (chainsaw milestone 2c): one level, 0 clean to 1 soaked, that the bar and the chain wear
// (game-chainsaw.ts draws it with the flail's recipe). It SOAKS by the second while the chain is in an open cut and
// DRIES as the flail's does (flail-blood.ts: the same level, the same 120 s). Pure: no three.
import { makeFlailBlood, setBloodLevel, stepBlood, type FlailBlood } from './flail-blood';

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

export { setBloodLevel, stepBlood };
