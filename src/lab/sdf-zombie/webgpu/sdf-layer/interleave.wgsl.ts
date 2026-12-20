// src/lab/sdf-zombie/webgpu/sdf-layer/interleave.wgsl.ts
//
// Weave the current field with retained rows and their matching depths.

/**
 * WHOLE-FRAME INTERLEAVE. In field mode the ENTIRE layer — polygonal scene,
 * march, composite — renders into a half-height buffer, so the flesh and the
 * polygons on top of it (skeleton meshes, kit, prop, viewmodel) share one
 * sampling grid and one instant. This pass expands that to full height by
 * weaving it with the previous frame's half-height output.
 *
 * Fielding only the SDF layer left held rows showing one-frame-stale flesh
 * against current bone — the owner's "weird rendering artifact". Fielding
 * everything removes it by construction: there is no longer a full-rate layer
 * to disagree with.
 *
 * No discard: by this point the image is composited and opaque.
 */
export const FIELD_INTERLEAVE_WGSL = /* wgsl */ `fn sdfFieldInterleave(
  curTex: texture_2d<f32>,
  prevTex: texture_2d<f32>,
  curDepth: texture_depth_2d,
  prevDepth: texture_depth_2d,
  texCoord: vec2<f32>,
  flipY: f32,
  parity: f32,
  comb: f32,
  gateAlpha: f32,
  outHeight: f32,
  fieldCount: f32,
  prevTex1: texture_2d<f32>,
  prevTex2: texture_2d<f32>
) -> vec4<f32> {
  var st = texCoord;
  if (flipY > 0.5) { st.y = 1.0 - st.y; }
  let dims = vec2<f32>(textureDimensions(curTex, 0));
  let col = clamp(i32(floor(st.x * dims.x)), 0, i32(dims.x) - 1);
  let outRow = i32(floor(st.y * outHeight));
  // GENERALISED with the composite (deeper interlace fields, 2026-09-10), and it
  // has to be: this weave puts BONE on the flesh's grid, so if the two weaves
  // disagree about how many fields there are, the skeleton lands on rows the
  // flesh did not draw — it renders outside the body. Clamped for the same
  // reason as the composite: a missing binding must degrade, not divide by zero.
  let nf = clamp(i32(fieldCount + 0.5), 1, 8);
  let tRow0 = outRow / nf;
  let tRow = clamp(tRow0, 0, i32(dims.y) - 1);
  if ((outRow % nf) == i32(parity)) {
    let fresh = textureLoad(curTex, vec2<i32>(col, tRow), 0);
    // Coverage lives in the SOURCE alpha. The mesh field is cleared to alpha
    // 0 where no bone was drawn; without this the weave paints opaque black
    // over the scene wherever its depth happens to pass.
    if (gateAlpha > 0.5 && fresh.w < 0.5) { discard; }
    return vec4<f32>(fresh.xyz, textureLoad(curDepth, vec2<i32>(col, tRow), 0));
  }
  // A HELD ROW MUST CARRY ITS OWN FRAME'S DEPTH, not this one's.
  //
  // Taking depth from the current frame here looked harmless — a scanline of
  // error — but it desynced colour from depth: the flesh weave writes last
  // frame's depth on a held row (it rides the retained field's alpha), so a
  // mesh weave writing CURRENT depth let moving bone beat stale flesh and the
  // skeleton showed through the body. Only while moving, because standing
  // still the two depths agree (owner-caught).
  let dHeld = textureLoad(prevDepth, vec2<i32>(col, tRow), 0);
  // NOTE: depth follows slot 0 unconditionally. The retained ring stores COLOUR
  // only; adding depth to it is a further step, and until then a deep field's
  // held rows take their depth from the most recent field (the pre-ring
  // behaviour). Colour and depth desyncing is the bug this file already records
  // being owner-caught, so this is called out rather than left implicit.
  if (gateAlpha > 0.5 && textureLoad(prevTex, vec2<i32>(col, tRow), 0).w < 0.5) { discard; }
  // The row this frame did not draw. comb 1 = hold last frame's field
  // verbatim, which IS the interlace artifact; 0 = interpolate vertically
  // from THIS frame's field, trading vertical detail for no comb.
  // THE SAME RING LOOKUP AS THE COMPOSITE, and it must be the same: this weave
  // puts BONE on the flesh's grid, so if one of them reconstructs a held row from
  // a different field than the other, the skeleton lands on rows the flesh did not
  // draw. That is not hypothetical — it is precisely the "skeleton outside the
  // armour" defect, and the test that compares these two shaders line for line
  // failed when only the composite learned about the ring.
  let slot = (i32(parity) - (outRow % nf) + nf) % nf - 1;
  var held: vec4<f32>;
  if (slot <= 0) {
    held = textureLoad(prevTex, vec2<i32>(col, tRow), 0);
  } else if (slot == 1) {
    held = textureLoad(prevTex1, vec2<i32>(col, tRow), 0);
  } else {
    held = textureLoad(prevTex2, vec2<i32>(col, tRow), 0);
  }
  // The two FRESH rows bracketing this held row — fieldHeldNeighboursInteger,
  // the same integer derivation the composite uses. At nf = 2 it reduces exactly
  // to the shipped "tRow - i32(parity)", including the -1 edge, which is why the
  // two-field look is unchanged. The original note still applies: using r, r+1
  // for both parities bobbed the interpolated share one row at field rate.
  let own = tRow0 * nf + i32(parity);
  let base = select(tRow0 - 1, tRow0, own <= outRow);
  let a = textureLoad(curTex, vec2<i32>(col, clamp(base, 0, i32(dims.y) - 1)), 0);
  let b = textureLoad(curTex, vec2<i32>(col, clamp(base + 1, 0, i32(dims.y) - 1)), 0);
  let woven = mix((a + b) * 0.5, held, comb);
  // DEPTH IS NEVER INTERPOLATED. mix()ing two depths yields a value that
  // describes no actual surface, and at comb 0.6 those invented depths fought
  // the scene — see-through bodies and black scanlines (owner-caught). A held
  // row takes the HELD depth verbatim, which is what the flesh weave does
  // (it rides the retained field's alpha), so the two agree.
  return vec4<f32>(woven.xyz, dHeld);
}`;
