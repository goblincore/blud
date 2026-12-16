// src/lab/sdf-zombie/webgpu/march/flesh-net-flag.ts
//
// COMPILE-TIME switch for THE FLESH NET (2026-11-28, a prototype; docs/dev-notes/2026-11-28-flesh-reference-still/).
// A small per-pixel network shades the body's flesh in place of the hand-written compose: it is given the wound
// masks, a blood layer stuck to the body and a few lit terms for one light, and it answers with that light's colour
// on the pixel. It was taught offline from path-traced pictures of the game's own frames.
//
//   (no parameter), ?fleshnet=0   off by default (available in the forward game menu)
//   ?fleshnet, ?fleshnet=1        on: the network shades the flesh
//   ?fleshnet=lite                on: smaller network distilled from the original FleshNet
//   ?fleshnet=wax | porcelain | carapace   on, with a network taught by a NIGHTMARE TEACHER (2026-11-30): the same
//                                 inputs, the same shader text around it, other weights (FLESH_NET_LOOKS below)
//
// With the switch on the march also carries these debug modes (__sdfGame.setMarchDebugMode):
//
//   40  (wm, wmRim, wmCav)                 44  the base normal the network is lit with (world)
//   41  (cm, depth under the skin, blood)  45  the coat normal, the liquid's own surface (world)
//   42  (stain, grain, lobules)            46  the whole frame with the OLD shading, for an A/B in one boot
//   43  (mottle, fine, flesh gate)         0   the whole frame, flesh shaded by the network
//
//   47  the network's answer for the dominant light   48  its answer for the ambient   49  that light's direction
//
// Modes 40 to 45 are what the offline teacher is built from, so the network is trained on exactly the numbers the
// shader hands it.
//
// THE PLAIN FLESH SHADER (2026-11-29; body/blocks/light/flesh-shader.wgsl.ts) is the same wound look written by hand,
// with no network: the blood layer, a bruise ring, a dark cavity and a wet highlight, laid on the old shading. It is
// here to answer whether the network earns its cost.
//
//   ?fleshshader, ?fleshshader=1          the plain shader shades the flesh; mode 46 is the old shading
//   ?fleshnet=1&fleshshader=1             the network is the frame, mode 50 is the plain shader, mode 46 the old
//                                         shading: all three from one boot, for a comparison
//   ?fleshshader=corpse                   the plain shader with THE CORPSE SKIN (paler, greyer, matte skin on every
//                                         body); mode 55 is the plain shader without it
import { GAME_GRAPHICS } from '../game-graphics';

/** 'flesh' is the original network and 'lite' its distilled version. The remaining looks use the
 *  nightmare teachers in docs/dev-notes/2026-11-28-flesh-reference-still/net_looks.py. */
export const FLESH_NET_LOOKS = ['flesh', 'lite', 'wax', 'porcelain', 'carapace'] as const;
export type FleshNetLook = (typeof FLESH_NET_LOOKS)[number];

/** Which network ?fleshnet asks for: null when off, 'flesh' for a bare ?fleshnet, ?fleshnet=1 or a name it does not
 *  know, else the named one (?fleshnet=wax). */
export function fleshNetLook(search: string): FleshNetLook | null {
  const v = new URLSearchParams(search).get('fleshnet');
  if (v === null || v === '0') return null;
  return (FLESH_NET_LOOKS as readonly string[]).includes(v) ? (v as FleshNetLook) : 'flesh';
}

export function fleshNetOn(search: string): boolean {
  return fleshNetLook(search) !== null;
}

export const FLESH_NET_LOOK: FleshNetLook | null = (() => {
  try {
    return fleshNetLook((globalThis as { location?: { search?: string } }).location?.search ?? '');
  } catch {
    return null;
  }
})();

// Compile both networks in the forward game. Labs, special teachers and explicit
// two-parameter debug comparisons retain the requested static shader.
const search = globalThis.location?.search ?? '';
export const LIVE_FLESH = GAME_GRAPHICS && new URLSearchParams(search).get('renderer') !== 'deferred'
  && (!FLESH_NET_LOOK || ((FLESH_NET_LOOK === 'lite' || FLESH_NET_LOOK === 'flesh') && !fleshShaderOn(search)));
export const FLESH_NET: boolean = LIVE_FLESH || FLESH_NET_LOOK !== null;
export const FLESH_MODE_PARAM = LIVE_FLESH ? '\n  fleshMode: f32,' : '';

export function fleshShaderOn(search: string): boolean {
  const value = new URLSearchParams(search).get('fleshshader');
  return value !== null && value !== '0';
}

export const FLESH_SHADER: boolean = LIVE_FLESH || (() => {
  try {
    return fleshShaderOn((globalThis as { location?: { search?: string } }).location?.search ?? '');
  } catch {
    return false;
  }
})();

/** ?fleshshader=corpse: the plain shader, and THE CORPSE SKIN with it (2026-11-30, owner: the network "gives them a
 *  more corpse like appearance"): the skin it shades is made paler, greyer and matte, the way the network's skin is,
 *  working from each body's own colour (flesh-shader.wgsl.ts). March debug mode 55 is then the plain shader without
 *  it, for an A/B in one boot. */
export function fleshShaderCorpseOn(search: string): boolean {
  return new URLSearchParams(search).get('fleshshader') === 'corpse';
}

export const FLESH_SHADER_CORPSE: boolean = LIVE_FLESH || (() => {
  try {
    return fleshShaderCorpseOn((globalThis as { location?: { search?: string } }).location?.search ?? '');
  } catch {
    return false;
  }
})();

/** Either switch: the blood layer and the wound features both of them read (flesh-net.wgsl.ts). */
export const FLESH_LAYER: boolean = FLESH_NET || FLESH_SHADER;
