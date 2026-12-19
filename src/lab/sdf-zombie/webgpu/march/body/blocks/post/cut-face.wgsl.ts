// src/lab/sdf-zombie/webgpu/march/body/blocks/post/cut-face.wgsl.ts
//
// THE CUT FACE'S LOOK (the head split; head-split.ts SPLIT_SHADE holds its numbers). One block, spliced into
// MARCH_TRACE_POST right after the tissue ramp, where the albedo exists and nothing has yet read the masks' side
// outputs. What it has in hand from split-hit.wgsl.ts: cutFace (the gate: 0 on skin and on every closed body, 1 on a
// cut face), cutDepth (how deep inside the closed head the face lies there) and pS (the un-warped point, where the
// closed head's bones and wounds are).
//
// Three terms of a cut face are NOT here, each where it must be, and each points back:
//   * wound-masks.wgsl.ts raises the one wound mask to the gate, on the vector before it is taken apart (the three
//     masks stay single-assignment, and the cavity share keeps its one sink: entrails-gates.test.ts);
//   * tissue.wgsl.ts reads the ramp at cutDepth, so the face is a cross-section (skin, fat, red, clot) and the albedo
//     this block starts from is already the wound interior's;
//   * face.wgsl.ts takes the face sheet, the glow and the gore protection off it (that layer is also the mesh head's,
//     by renames: baked-chunks.ts).
//
// WHAT RUNS AFTER THIS BLOCK, on the albedo it leaves: the organ block (bone and organ prims only), the mottle
// (ungated: it blotches every albedo), the face layer (off a cut face), the body grain (masked by the wound mask), the
// gore (a doomed or detached body), the soldier's meat (soldiers), the paint and char mix, the burn's soot, the melt;
// and in the surface prep the wetness. A term written here that is NOT flesh (a ring of cut bone) would be mottled,
// gored and wet as flesh. So the block also gives cutKeep, the share of this texel that is such a term (0 today:
// nothing writes one): the mottle, the gore and the wound wetness leave that share alone. The soot, the char and the
// melt still take it, as they take bone.
import { SAW_WALLS } from '../../../saw-walls';
import { SPLIT_SHADE } from '../../../../../head-split';

const f = (v: number) => (Number.isInteger(v) ? `${v}.0` : `${v}`);

export const CUT_FACE_BLOCK = /* wgsl */ `  // THE CUT FACE'S LOOK (head-split.ts SPLIT_SHADE). Everything is behind the gate: a closed body runs none of it.
  // cutWet is the face's wetness at every depth (the wet block lifts its lip term to it; 0 off a cut face).
  var cutWet = 0.0;
  // cutKeep is the share of the albedo written here that is not flesh (see the header): 0 until something is.
  var cutKeep = 0.0;
  if (cutFace > 0.0) {
    // What the masks found at pS is not on this surface: the footprints the closed body's wounds and burns throw
    // THROUGH the solid (char, a tear's red, a wet-only band, a hole, a cloth mark or stain) are dropped.
    cm = cm * (1.0 - cutFace);
    gWoundTear = gWoundTear * (1.0 - cutFace);
    gWoundWetOnly = gWoundWetOnly * (1.0 - cutFace);
    gWoundHole = gWoundHole * (1.0 - cutFace);
    gClothMark = gClothMark * (1.0 - cutFace);
    gClothStain = gClothStain * (1.0 - cutFace);
    // Wet all over: a flat face laid open, not a crater whose floor lies under its lip.
    cutWet = cutFace * ${f(SPLIT_SHADE.wet)};
  }`;


// Use the chunk's rest coordinates. The grain tumbles with the piece and is paid only
// on a newly exposed cross section. Fade fine detail as it approaches one march pixel.
export const SAW_SECTION = SAW_WALLS ? /* wgsl */ `
  if (cutFace > 0.0 && gInstSplitR.z > 0.5) {
    let sawPix = 2.0 * t * aaCfg.x;
    let fineScale = 1.0 - smoothstep(0.002, 0.008, sawPix);
    let lobes = fbm(anchor * 7.5);
    let fibres = noise3(anchor * vec3<f32>(44.0, 149.0, 151.0) + vec3<f32>(lobes * 1.9));
    let grain = fibres * fineScale;
    let seam = 1.0 - smoothstep(0.012, 0.082, abs(lobes + grain * 0.15 + 0.09));
    let muscle = smoothstep(0.004, 0.022, cutDepth + lobes * 0.009);
    let dark = mix(0.43, 1.08, smoothstep(-0.41, 0.51, lobes + grain * 0.37));
    let fascia = mix(vec3<f32>(0.28, 0.07, 0.042), fatColor, 1.0 - muscle);
    let raw = mix(albedo * dark, fascia, seam * (0.16 + 0.28 * fineScale));
    if (gInstSplitR.w > 0.5) {
      // Long cuts pull apart along the grain. Work in the moving wound frame so
      // the fascia, bruised grooves and torn pink fibre ends stay on their piece.
      let along = gInstSplitA.xyz;
      let across = cross(gInstSplitN.xyz, along);
      let rel = p - gInstSplitH.xyz;
      let h = dot(rel, along);
      let w = dot(rel, across);
      let bundle = noise3(vec3<f32>(w * 52.0 + lobes * 1.8, h * 14.0, 8.3));
      let thread = noise3(vec3<f32>(w * 195.0 + bundle * 2.3, h * 39.0, 2.5)) * fineScale;
      let groove = 1.0 - smoothstep(0.02, 0.25, abs(bundle + 0.16 * thread));
      let tendon = smoothstep(0.27, 0.73, bundle + 0.41 * thread + 0.2 * lobes);
      let bruise = vec3<f32>(0.036, 0.0018, 0.0035);
      let torn = mix(raw, vec3<f32>(0.36, 0.025, 0.018), 0.26 + thread * 0.14);
      let ridges = mix(mix(torn, bruise, 0.79 * groove), vec3<f32>(0.69, 0.18, 0.098), 0.57 * tendon);
      albedo = mix(albedo, mix(raw, ridges, muscle), cutFace);
      n = normalize(n + cutFace * (across * (0.46 * bundle + 0.31 * thread) + along * (0.33 * grain + 0.22 * lobes)));
    } else {
      albedo = mix(albedo, raw, cutFace);
      n = normalize(n + cutFace * (vec3<f32>(grain, lobes, grain * lobes) * 0.24));
    }
  }` : '';
