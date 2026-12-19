// src/lab/sdf-zombie/webgpu/sdf-layer/composite.wgsl.ts
//
// Composite SDF colour and depth over the polygonal scene, including held and interlaced samples.

/**
 * Samples the SDF layer at the current pixel. rgb is colour, a is depth.
 *
 * `textureLoad` with explicit integer coordinates, not `textureSample`: the
 * upscale must be NEAREST so the flesh layer reads as chunky pixels rather
 * than a blur, which is the point of doing this on a game that already
 * upscales with `image-rendering: pixelated`. Filtering depth would be wrong
 * outright — an averaged depth is a surface that exists nowhere.
 *
 * `flipY` is a uniform rather than a constant because whether a render target
 * comes back the same way up as the canvas is a property of the backend, not
 * something to assume. It is verified on screen and pinned in lab-main.
 *
 * ⚠ NO COMMENTS INSIDE THE PARAMETER LIST. three's wgslFn parser reads every
 * `word: word` between the parens as an input, comments included; a phantom
 * input gets float(0) bound, the call gains an argument and the composite never
 * compiles — no flesh on any page (2026-09-10). Pinned by sdf-layer.test.ts.
 * Inputs bind BY NAME from the object below, so a new one goes anywhere in the
 * list, but must be bound in the same commit (the meltCfg rule).
 */
export const COMPOSITE_WGSL = /* wgsl */ `fn sdfComposite(
  layerTex: texture_2d<f32>,
  prevFieldTex: texture_2d<f32>,
  texCoord: vec2<f32>,
  flipY: f32,
  holdMode: f32,
  heldInv: mat4x4<f32>,
  curVp: mat4x4<f32>,
  fieldMode: f32,
  fieldParityF: f32,
  fieldComb: f32,
  outHeight: f32,
  fieldCount: f32,
  prevFieldTex1: texture_2d<f32>,
  prevFieldTex2: texture_2d<f32>,
  heldInv1: mat4x4<f32>,
  heldInv2: mat4x4<f32>,
  heldReproject: f32,
  accumTex: texture_2d<f32>,
  accumOn: f32
) -> vec4<f32> {
  let dims = vec2<f32>(textureDimensions(layerTex, 0));
  var st = texCoord;
  if (flipY > 0.5) { st.y = 1.0 - st.y; }
  // ---- INTERLACED FIELDS -------------------------------------------------
  // The layer rendered at HALF HEIGHT this frame, covering the scanlines of
  // one field; prevFieldTex holds the other from last frame. Interleave them
  // back to full height here. This branch is entered only when fieldMode is
  // on, so every other path below stays bit-identical (the all-off parity
  // gate depends on sameness, not equivalence).
  if (fieldMode > 0.5) {
    let col = clamp(i32(floor(st.x * dims.x)), 0, i32(dims.x) - 1);
    let outRow = i32(floor(st.y * outHeight));
    // FIELD COUNT IS CLAMPED, NOT TRUSTED. These inputs bind POSITIONALLY, so a
    // missing or zero binding would otherwise be a DIVISION BY ZERO inside the
    // composite — broken rendering that no unit test here can catch without a
    // GPU. Clamped, a bad binding degrades to "no interlace" rather than to NaN,
    // and the frame hash reports a mismatch instead of an empty screen.
    let nf = clamp(i32(fieldCount + 0.5), 1, 8);
    // Integer division: outRow >= 0, so this is a true floor for every nf.
    let tRow0 = outRow / nf;
    let tRow = clamp(tRow0, 0, i32(dims.y) - 1);
    var fieldTexel: vec4<f32>;
    if ((outRow % nf) == i32(fieldParityF)) {
      fieldTexel = textureLoad(layerTex, vec2<i32>(col, tRow), 0);
    } else {
      // The row this frame did not march. fieldComb 1 = hold last frame's
      // field verbatim, which IS the comb artifact and the point of the
      // feature; 0 = interpolate vertically from THIS frame's field instead,
      // trading vertical detail for no comb.
      // THE HISTORY RING, consulted before interpolating anything.
      //
      // With ONLY the immediate previous field, every held row has to be
      // interpolated from the two bracketing marched rows — which is VERTICAL
      // BLUR rather than interlacing, and at h/3 that is two rows in three (h/4:
      // three in four). The ring retains "nf - 1" fields so a held row's OWN
      // sample is usually still there to read. Owner-visible reason this exists:
      // h/3 and h/4 read as "significantly more distracting in terms of the low
      // resolution", which is the reconstruction, not the field count.
      //
      // AT nf = 2 THIS MUST BE EXACTLY THE OLD PATH, and it is: the shader above
      // has already established outRow % nf != fieldParityF, and with nf = 2 that
      // forces (outRow % nf) == 1 - fieldParityF, so slot == 0 and the first
      // branch fires. The ring is therefore unreachable for the shipped two-field
      // case and h/2 is bit-identical by construction.
      let slot = (i32(fieldParityF) - (outRow % nf) + nf) % nf - 1;
      var held: vec4<f32>;
      // THE HELD SAMPLE'S OWN CAMERA. Slot 0 is the field marched one frame ago,
      // slot 1 two, slot 2 three — three DIFFERENT cameras — so the reprojection
      // below needs the inverse view-projection of the frame that wrote THIS
      // slot, rotated in lockstep with the textures (sdf-layer.ts, RING ROTATION).
      // heldInv (no suffix) is the half-rate C2 path's single held camera and is
      // NOT used here: fields and half-rate are mutually exclusive.
      var heldInvSlot = heldInv1;
      if (slot <= 0) {
        held = textureLoad(prevFieldTex, vec2<i32>(col, tRow), 0);
        heldInvSlot = heldInv;
      } else if (slot == 1) {
        held = textureLoad(prevFieldTex1, vec2<i32>(col, tRow), 0);
        heldInvSlot = heldInv1;
      } else {
        held = textureLoad(prevFieldTex2, vec2<i32>(col, tRow), 0);
        heldInvSlot = heldInv2;
      }
      // The two FRESH rows bracketing this held row — fieldHeldNeighboursInteger
      // from field-render.ts, which PROVES this integer form equals the intended
      // float one on every held row at fields 2, 3 and 4. THE INTEGER FORM IS
      // THE CONTRACT: WGSL's / and % truncate toward zero, so the float
      // derivation ceil((y - field)/fields) is wrong wherever y < field — a
      // silently shifted scanline rather than a visible error.
      //
      // At nf = 2 this reduces EXACTLY to the shipped "tRow - i32(fieldParityF)":
      // "own <= outRow" is then always true, so base = tRow, and the clamps below
      // reproduce the original edges including the -1 case at tRow = 0.
      let own = tRow0 * nf + i32(fieldParityF);
      let base = select(tRow0 - 1, tRow0, own <= outRow);
      let a = textureLoad(layerTex, vec2<i32>(col, clamp(base, 0, i32(dims.y) - 1)), 0);
      let b = textureLoad(layerTex, vec2<i32>(col, clamp(base + 1, 0, i32(dims.y) - 1)), 0);
      // DEPTH IS NEVER INTERPOLATED (same rule as sdfFieldInterleave): the
      // alpha channel IS the depth this quad republishes, and a mix of two
      // depths describes no surface. A held row carries the held depth and
      // the sentinel test runs on the held field, not on a blend that can
      // pass while both inputs disagree about whether anything is there.
      if (held.w >= 1.0) { discard; }
      var heldCol = held.xyz;
      var heldDepth = held.w;
      // HELD-ROW REPROJECTION (2026-09-10). A held row is a snapshot of an
      // OLDER CAMERA: at nf = 3 two rows in three carry a sample taken 1-3
      // frames ago at the camera of that frame, composited at THIS frame's
      // screen position. The pre-test measured what that costs — with the
      // subject frozen, h/3 differs from h/2 by 0.80 mean 8-bit levels at a
      // still camera and 12.06 the moment the camera strafes, 15x — i.e. the
      // staleness is the artifact, not the reconstruction.
      //
      // The maths is the C2 path's, reused verbatim (it is MEASURED there: a
      // raw hold's flesh best-aligns at dx = +21 px on a 6 m/s sweep, the
      // reprojection at dx = 0). Unproject the held sample through the CAMERA
      // THAT WROTE ITS SLOT, project with the current camera, and resample.
      //
      // ⚠ HORIZONTAL ONLY, DELIBERATELY. A held row's content must stay in the
      // row it belongs to — the field's whole structure is "this output row's
      // sample lives at this texture row" — so the reprojected coordinate's ROW
      // is discarded (tRow is kept) and only the COLUMN moves. That is exact for
      // a lateral translate, which is the motion the owner reported and the case
      // the pre-test measured; a pitch or forward component also displaces the
      // content VERTICALLY, and that part stays stale. Do not "fix" it by
      // resampling the reprojected row: it would tear one row's sample across
      // several and defeat the weave.
      if (heldReproject > 0.5) {
        let ndcHeld = vec2<f32>(st.x * 2.0 - 1.0, 1.0 - st.y * 2.0);
        let world = heldInvSlot * vec4<f32>(ndcHeld, held.w, 1.0);
        let clipCur = curVp * (world / world.w);
        if (clipCur.w > 0.0) {
          let ndcCur = clipCur.xy / clipCur.w;
          let stRep = vec2<f32>((ndcCur.x + 1.0) * 0.5, (1.0 - ndcCur.y) * 0.5);
          let cRep = clamp(i32(floor(stRep.x * dims.x)), 0, i32(dims.x) - 1);
          var rep: vec4<f32>;
          if (slot <= 0) {
            rep = textureLoad(prevFieldTex, vec2<i32>(cRep, tRow), 0);
          } else if (slot == 1) {
            rep = textureLoad(prevFieldTex1, vec2<i32>(cRep, tRow), 0);
          } else {
            rep = textureLoad(prevFieldTex2, vec2<i32>(cRep, tRow), 0);
          }
          // Only take it if the reprojected texel is a SURFACE in that older
          // field: landing on the far sentinel means the reprojection points at
          // background that field has no data for (the disocclusion case C2
          // documented as pale edge streaking), and the un-reprojected sample is
          // the lesser artifact there.
          if (rep.w < 1.0) { heldCol = rep.xyz; }
          // The depth DOES follow the reprojection: the held row's depth has to
          // describe the current camera or it tests against the polygonal pass a
          // frame behind (the desync that retired C2).
          heldDepth = clamp(clipCur.z / clipCur.w, 0.0, 0.9999);
        }
      }
      fieldTexel = vec4<f32>(mix((a.xyz + b.xyz) * 0.5, heldCol, fieldComb), heldDepth);
    }
    if (fieldTexel.w >= 1.0) { discard; }
    return fieldTexel;
  }

  // holdMode: 0 = fresh/classic, 1 = raw hold, 2 = per-pixel reprojection.
  // The classic path below is deliberately UNCHANGED when holdMode < 1.5 —
  // the toggle-OFF frame must stay bit-identical.
  var outDepth = -1.0;
  if (holdMode > 1.5) {
    // Reproject: this screen pixel's held depth -> world (held camera) ->
    // current camera -> a different texel of the SAME held texture.
    let probe = clamp(vec2<i32>(floor(st * dims)), vec2<i32>(0, 0), vec2<i32>(dims) - vec2<i32>(1, 1));
    let here = textureLoad(layerTex, probe, 0);
    if (here.w >= 1.0) { discard; }
    let ndcHeld = vec2<f32>(st.x * 2.0 - 1.0, 1.0 - st.y * 2.0);
    let world = heldInv * vec4<f32>(ndcHeld, here.w, 1.0);
    let clipCur = curVp * (world / world.w);
    if (clipCur.w <= 0.0) { discard; }
    let ndcCur = clipCur.xy / clipCur.w;
    st = vec2<f32>((ndcCur.x + 1.0) * 0.5, (1.0 - ndcCur.y) * 0.5);
    // The held point's depth under the CURRENT camera — occlusion tracks
    // camera motion instead of lagging a frame behind it.
    outDepth = clamp(clipCur.z / clipCur.w, 0.0, 0.9999);
  }
  let c = clamp(vec2<i32>(floor(st * dims)), vec2<i32>(0, 0), vec2<i32>(dims) - vec2<i32>(1, 1));
  // TEMPORAL ACCUMULATION (2026-09-10): when on, the flesh being composited is
  // the reconstructed OUTPUT-RESOLUTION history rather than this frame's raw
  // low-res march. The polygonal passes below are untouched — the level and the
  // viewmodel stay crisp, which is the whole reason this happens before the
  // composite instead of after it. accumOn 0 is bit-identical to the shipped
  // path (one extra texture binding, never fetched).
  var srcTexel = textureLoad(layerTex, c, 0);
  if (accumOn > 0.5) {
    let adims = vec2<f32>(textureDimensions(accumTex, 0));
    let ac = clamp(vec2<i32>(floor(st * adims)), vec2<i32>(0, 0), vec2<i32>(adims) - vec2<i32>(1, 1));
    srcTexel = textureLoad(accumTex, ac, 0);
  }
  let texel = srcTexel;
  // The target is cleared with alpha 1.0, which is the far plane and means
  // "the march discarded here". Without this the clear colour would paint over
  // the polygonal scene everywhere the bodies are not.
  if (texel.w >= 1.0) { discard; }
  if (outDepth >= 0.0) { return vec4<f32>(texel.xyz, outDepth); }
  return texel;
}`;
