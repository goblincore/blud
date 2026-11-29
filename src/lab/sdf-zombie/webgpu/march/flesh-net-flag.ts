// src/lab/sdf-zombie/webgpu/march/flesh-net-flag.ts
//
// COMPILE-TIME switch for THE FLESH NET (2026-11-28, a prototype; docs/dev-notes/2026-11-28-flesh-reference-still/).
// A small per-pixel network shades the body's flesh in place of the hand-written compose: it is given the wound
// masks, a blood layer stuck to the body and a few lit terms for one light, and it answers with that light's colour
// on the pixel. It was taught offline from path-traced pictures of the game's own frames.
//
//   (no parameter), ?fleshnet=0   off: the shader text of before the switch, byte for byte
//   ?fleshnet, ?fleshnet=1        on: the network shades the flesh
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
export function fleshNetOn(search: string): boolean {
  const v = new URLSearchParams(search).get('fleshnet');
  return v !== null && v !== '0';
}

export const FLESH_NET: boolean = (() => {
  try {
    return fleshNetOn((globalThis as { location?: { search?: string } }).location?.search ?? '');
  } catch {
    return false;
  }
})();
